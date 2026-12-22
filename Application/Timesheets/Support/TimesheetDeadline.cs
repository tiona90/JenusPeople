using Domain;

namespace Application.Timesheets.Support;

/// <summary>
/// When a timesheet week is due. Read by the late-submissions reminder, the daily
/// attendance report and the HR assistant, so they all chase the same week.
/// </summary>
public static class TimesheetDeadline
{
    private static readonly string[] WeekTokensMondayFirst = { "mon", "tue", "wed", "thu", "fri", "sat", "sun" };

    // Monday of the most recent timesheet week whose submission deadline
    // (TimesheetSubmissionDeadlineDay at TimesheetSubmissionDeadlineTime, UTC)
    // has already passed. Midweek that is last week; once Friday 18:00 is gone
    // it is this week — so the list is empty until a timesheet is actually due.
    public static DateOnly LatestWeekPastDeadline(AppSettings settings, DateTime nowUtc)
    {
        var weekStart = WeekStartOf(DateOnly.FromDateTime(nowUtc));
        while (DeadlineUtc(settings, weekStart) > nowUtc)
            weekStart = weekStart.AddDays(-7);

        return weekStart;
    }

    public static DateOnly WeekStartOf(DateOnly day) => day.AddDays(-(((int)day.DayOfWeek + 6) % 7)); // Monday

    // When the week starting 'weekStart' is due: TimesheetSubmissionDeadlineDay at
    // TimesheetSubmissionDeadlineTime, read as UTC (Friday 18:00 by default).
    public static DateTime DeadlineUtc(AppSettings settings, DateOnly weekStart)
    {
        var deadlineOffset = Array.IndexOf(WeekTokensMondayFirst, (settings.TimesheetSubmissionDeadlineDay ?? "fri").Trim().ToLowerInvariant());
        if (deadlineOffset < 0) deadlineOffset = 4; // Friday
        var deadlineTime = TimeOnly.TryParse(settings.TimesheetSubmissionDeadlineTime, out var t) ? t : new TimeOnly(18, 0);
        return weekStart.AddDays(deadlineOffset).ToDateTime(deadlineTime, DateTimeKind.Utc);
    }
}
