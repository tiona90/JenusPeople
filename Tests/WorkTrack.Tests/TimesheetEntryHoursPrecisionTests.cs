using Application.Timesheets.Support;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// An entry may log any hours above 0 up to 24 with two decimals — 0.15, 0.3, 0.75 —
/// which is what <c>TimesheetEntry.HoursWorked</c> (decimal 4,2) stores. A third
/// decimal is refused rather than silently rounded on save.
/// </summary>
public class TimesheetEntryHoursPrecisionTests
{
    private static readonly DateTime Day = new(2026, 10, 19);
    private static readonly DateTime Today = new(2026, 10, 20);

    private static TimesheetEntry Row(decimal hours) => new()
    {
        Id = "a", TimesheetId = "ts", ProjectId = 10, Date = Day, HoursWorked = hours, Notes = "Work done",
    };

    [Theory]
    [InlineData(0.15)]
    [InlineData(0.3)]
    [InlineData(0.25)]
    [InlineData(0.75)]
    [InlineData(0.01)]
    [InlineData(23.99)]
    public void Accepts_hours_with_up_to_two_decimals(double hours)
    {
        var result = TimesheetEntryValidator.Validate(Row((decimal)hours), [], Today);
        Assert.True(result.IsValid, result.Error);
    }

    [Theory]
    [InlineData(0.125)]
    [InlineData(1.333)]
    public void Refuses_a_third_decimal(double hours)
    {
        var result = TimesheetEntryValidator.Validate(Row((decimal)hours), [], Today);
        Assert.False(result.IsValid);
        Assert.Equal(TimesheetEntryValidator.TwoDecimalsMessage, result.Error);
    }
}
