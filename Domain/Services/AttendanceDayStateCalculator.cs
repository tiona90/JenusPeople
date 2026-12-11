namespace Domain.Services;

/// <summary>
/// Where an employee stands on a single day, derived from that day's events.
/// </summary>
public enum AttendanceDayStatus
{
    /// <summary>No check-in on this day.</summary>
    Out = 0,

    /// <summary>Checked in and still working.</summary>
    In = 1,

    /// <summary>Checked in, currently on an unfinished break.</summary>
    Break = 2,

    /// <summary>Checked in and checked out.</summary>
    Done = 3,
}

/// <summary>
/// The outcome of replaying one day's attendance events.
/// </summary>
/// <param name="CheckInAt">First check-in of the day, or null if there was none.</param>
/// <param name="CheckOutAt">
/// Last check-out of the day, or null while the employee is checked in again
/// after one. Can be set while <see cref="Status"/> is
/// <see cref="AttendanceDayStatus.Out"/>: a shift that began the previous evening
/// puts its check-out in this day's events with no matching check-in.
/// </param>
/// <param name="OnBreakSince">
/// Start of a break that has not ended, or null. Only set when
/// <see cref="Status"/> is <see cref="AttendanceDayStatus.Break"/>.
/// </param>
/// <param name="TotalBreakMinutes">
/// Completed break time. A break still running is excluded here — it is already
/// reflected in <see cref="WorkedMinutes"/>, and its length is not final.
/// </param>
/// <param name="GapMinutes">
/// Minutes between a check-out and the next check-in, summed over the day. Not
/// work and not a break; it is carried so a live clock that counts from the first
/// check-in can take it off.
/// </param>
/// <param name="WorkedMinutes">
/// Time worked across every check-in/check-out session of the day (the last one
/// running to now while still checked in), less break time including a break
/// still running. The gap between a check-out and the next check-in is not work
/// and not a break. Never negative.
/// </param>
public sealed record AttendanceDayState(
    AttendanceDayStatus Status,
    DateTime? CheckInAt,
    DateTime? CheckOutAt,
    DateTime? OnBreakSince,
    int TotalBreakMinutes,
    int WorkedMinutes,
    bool IsAutoBreak,
    int GapMinutes = 0);

/// <summary>
/// Single source of truth for turning a day's raw <see cref="AttendanceEvent"/>
/// rows into a day state. Pure: no DbContext, no ambient clock — the caller
/// supplies both the events and "now", which is what makes every branch here
/// reachable from a test.
///
/// This lived as a private method on AttendanceController, where the only way to
/// reach it was through an HTTP endpoint and a database, so none of its edge
/// cases — an open break, a missing check-out, repeated check-ins, a shift
/// crossing midnight — were covered by anything.
///
/// Callers bucket events into UTC days before calling in. That boundary is what
/// makes overnight shifts asymmetric, and the rules below are written to degrade
/// predictably rather than to reconstruct the shift: this calculator only ever
/// sees one day at a time.
/// </summary>
public static class AttendanceDayStateCalculator
{
    /// <summary>
    /// Replays <paramref name="dayEvents"/> in chronological order and reports the
    /// resulting state. Events need not arrive sorted.
    ///
    /// The rules, each of which exists because the raw event stream is not
    /// guaranteed to be well-formed:
    ///
    /// <list type="bullet">
    ///   <item>The <b>first</b> check-in of the day is the day's check-in
    ///     (lateness is judged on it). A check-in while a session is already open
    ///     is ignored, so a double-tap cannot shorten the day.</item>
    ///   <item>A check-in <b>after</b> a check-out opens a new session: the day is
    ///     In again, worked time is the sum of the sessions, and the gap between
    ///     them is neither work nor break.</item>
    ///   <item>The <b>last</b> check-out wins, and a repeated check-out extends the
    ///     session it repeats.</item>
    ///   <item>A break only opens while checked in and not yet checked out, and
    ///     only one can be open at a time — a stray break-start is ignored.
    ///     Auto and manual breaks share this one slot: they open and close the
    ///     same way, differing only in which flavor is currently open.</item>
    ///   <item>A break-end with no open break is ignored.</item>
    ///   <item>Checking out closes an open break, so forgetting to end a break
    ///     does not silently bill it as work.</item>
    /// </list>
    /// </summary>
    /// <param name="dayEvents">One UTC day's events for one employee.</param>
    /// <param name="nowUtc">
    /// The current instant, used to measure work and break time that is still
    /// running. Only consulted while the day is open.
    /// </param>
    public static AttendanceDayState Calculate(IEnumerable<AttendanceEvent> dayEvents, DateTime nowUtc)
    {
        ArgumentNullException.ThrowIfNull(dayEvents);

        var ordered = dayEvents.OrderBy(e => e.At).ToList();

        DateTime? checkIn = null;      // first check-in of the day
        DateTime? checkOut = null;     // last check-out of the day
        DateTime? sessionStart = null; // start of the session still open, if any
        DateTime? lastSessionEnd = null;
        DateTime? breakStart = null;
        var isAutoBreak = false;
        var totalBreakSeconds = 0;
        var sessionBreakSeconds = 0;
        double workedSeconds = 0;
        double gapSeconds = 0;

        foreach (var e in ordered)
        {
            switch (e.Type)
            {
                case AttendanceEventType.CheckIn:
                    checkIn ??= e.At;
                    // A check-in while a session is open is a double-tap; one after
                    // a check-out starts a new session.
                    if (sessionStart is null)
                    {
                        if (lastSessionEnd is not null && e.At > lastSessionEnd.Value)
                            gapSeconds += (e.At - lastSessionEnd.Value).TotalSeconds;
                        sessionStart = e.At;
                        sessionBreakSeconds = 0;
                    }
                    break;

                case AttendanceEventType.CheckOut:
                    checkOut = e.At;
                    if (breakStart is not null)
                    {
                        var closed = (int)(e.At - breakStart.Value).TotalSeconds;
                        totalBreakSeconds += closed;
                        sessionBreakSeconds += closed;
                        breakStart = null;
                        isAutoBreak = false;
                    }
                    if (sessionStart is not null)
                    {
                        var span = (e.At - sessionStart.Value).TotalSeconds - sessionBreakSeconds;
                        workedSeconds += Math.Max(0, span);
                        lastSessionEnd = e.At;
                        sessionStart = null;
                        sessionBreakSeconds = 0;
                    }
                    else if (lastSessionEnd is not null && e.At > lastSessionEnd.Value)
                    {
                        // A repeated check-out extends the session it repeats, so the
                        // last check-out still governs the end of that stretch.
                        workedSeconds += (e.At - lastSessionEnd.Value).TotalSeconds;
                        lastSessionEnd = e.At;
                    }
                    break;

                case AttendanceEventType.BreakStart:
                case AttendanceEventType.AutoBreakStart:
                    if (sessionStart is not null && breakStart is null)
                    {
                        breakStart = e.At;
                        isAutoBreak = e.Type == AttendanceEventType.AutoBreakStart;
                    }
                    break;

                case AttendanceEventType.BreakEnd:
                case AttendanceEventType.AutoBreakEnd:
                    if (breakStart is not null)
                    {
                        var closed = (int)(e.At - breakStart.Value).TotalSeconds;
                        totalBreakSeconds += closed;
                        sessionBreakSeconds += closed;
                        breakStart = null;
                        isAutoBreak = false;
                    }
                    break;
            }
        }

        var sessionOpen = sessionStart is not null;

        var status = checkIn is null ? AttendanceDayStatus.Out
            : !sessionOpen ? AttendanceDayStatus.Done
            : breakStart is not null ? AttendanceDayStatus.Break
            : AttendanceDayStatus.In;

        if (sessionOpen)
        {
            // A break that never ended still has to come off the total, and its
            // length is only known relative to now.
            var openBreakSeconds = breakStart is not null ? (nowUtc - breakStart.Value).TotalSeconds : 0;
            var span = (nowUtc - sessionStart!.Value).TotalSeconds - sessionBreakSeconds - openBreakSeconds;
            workedSeconds += Math.Max(0, span);
            // Back at work: the earlier check-out no longer describes the day.
            checkOut = null;
        }

        var workedMinutes = Math.Max(0, (int)(workedSeconds / 60));

        return new AttendanceDayState(
            status,
            checkIn,
            checkOut,
            breakStart,
            totalBreakSeconds / 60,
            workedMinutes,
            status == AttendanceDayStatus.Break && isAutoBreak,
            (int)(gapSeconds / 60));
    }
}
