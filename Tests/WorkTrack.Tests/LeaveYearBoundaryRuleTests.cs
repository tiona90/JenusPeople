using Application.AnnualLeaves.Commands;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// <c>AppSettings.BlockLeaveSpanningIntoNextYear</c> was stored, shown on
/// Organization settings ("Employees cannot request leave ending after 31 Dec")
/// and read by nothing. These pin it as an enforced rule: with it on, a request
/// may not end after the current leave year's last day — which refuses one that
/// crosses the year end and one wholly in the next year alike.
/// </summary>
public class LeaveYearBoundaryRuleTests
{
    private static readonly DateTime Now = new(2026, 6, 10);

    private static async Task<Persistence.AppDbContext> DbWith(bool block, int startMonth = 1, int opensDays = 31)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings
        {
            BlockLeaveSpanningIntoNextYear = block,
            LeaveYearStartMonth = startMonth,
            NextYearBookingOpensDaysBeforeYearEnd = opensDays,
        });
        await db.SaveChangesAsync();
        return db;
    }

    [Fact]
    public async Task A_request_ending_on_the_last_day_of_the_year_is_allowed()
    {
        await using var db = await DbWith(block: true);
        Assert.Null(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2026, 12, 31), Now, CancellationToken.None));
    }

    [Fact]
    public async Task A_request_crossing_the_year_end_is_refused()
    {
        await using var db = await DbWith(block: true);
        var error = await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 1, 5), Now, CancellationToken.None);
        Assert.Equal(
            "Leave cannot end after 31 December 2026, the last day of the current leave year. "
            + "Requests for the next leave year open on 30 November 2026.",
            error);
    }

    [Fact]
    public async Task A_request_wholly_in_next_year_is_refused()
    {
        await using var db = await DbWith(block: true);
        Assert.NotNull(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 3, 12), Now, CancellationToken.None));
    }

    [Fact]
    public async Task With_the_switch_off_nothing_is_refused()
    {
        await using var db = await DbWith(block: false);
        Assert.Null(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 3, 12), Now, CancellationToken.None));
    }

    /// <summary>April→March: in June 2026 the year ends 31 March 2027.</summary>
    [Fact]
    public async Task The_boundary_follows_the_configured_start_month()
    {
        await using var db = await DbWith(block: true, startMonth: 4);
        Assert.Null(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 3, 31), Now, CancellationToken.None));
        Assert.NotNull(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 4, 1), Now, CancellationToken.None));
    }

    [Fact]
    public async Task From_the_booking_window_next_year_is_open_but_not_the_year_after()
    {
        await using var db = await DbWith(block: true);
        var lateNov = new DateTime(2026, 11, 30);

        Assert.Null(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 1, 5), lateNov, CancellationToken.None));
        Assert.Null(await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2027, 12, 31), lateNov, CancellationToken.None));
        Assert.Equal(
            "Leave cannot end after 31 December 2027, the last day of the next leave year.",
            await LeaveYearBoundaryRule.CheckAsync(db, new DateTime(2028, 1, 4), lateNov, CancellationToken.None));
    }

    [Fact]
    public async Task The_day_before_the_window_opens_is_still_closed()
    {
        await using var db = await DbWith(block: true);
        Assert.NotNull(await LeaveYearBoundaryRule.CheckAsync(
            db, new DateTime(2027, 1, 5), new DateTime(2026, 11, 29), CancellationToken.None));
    }

    [Fact]
    public async Task A_zero_window_keeps_next_year_closed_until_the_year_turns()
    {
        await using var db = await DbWith(block: true, opensDays: 0);
        Assert.Equal(
            "Leave cannot end after 31 December 2026, the last day of the current leave year. "
            + "Requests for the next leave year cannot be filed yet.",
            await LeaveYearBoundaryRule.CheckAsync(
                db, new DateTime(2027, 1, 5), new DateTime(2026, 12, 20), CancellationToken.None));
    }
}
