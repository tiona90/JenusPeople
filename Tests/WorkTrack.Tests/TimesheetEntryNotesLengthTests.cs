using Application.Timesheets.Support;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// <c>TimesheetEntry.Notes</c> is bounded by <c>TimesheetEntry.NotesMaxLength</c> (10,000). A longer note used to reach SQL Server
/// ("String or binary data would be truncated"), which EF surfaced as a DbUpdateException
/// and the caller saw as a 500. The validator refuses it with a message instead.
/// </summary>
public class TimesheetEntryNotesLengthTests
{
    private static readonly DateTime Day = new(2026, 10, 19);
    private static readonly DateTime Today = new(2026, 10, 20);

    private static TimesheetEntry Row(string notes) => new()
    {
        Id = "a", TimesheetId = "ts", ProjectId = 10, Date = Day, HoursWorked = 1m, Notes = notes,
    };

    [Fact]
    public void Accepts_a_note_of_exactly_the_column_length()
    {
        var result = TimesheetEntryValidator.Validate(Row(new string('x', TimesheetEntryValidator.NotesMaxLength)), [], Today);
        Assert.True(result.IsValid, result.Error);
    }

    [Fact]
    public void Refuses_a_note_one_character_over_the_column_length()
    {
        var result = TimesheetEntryValidator.Validate(Row(new string('x', TimesheetEntryValidator.NotesMaxLength + 1)), [], Today);
        Assert.False(result.IsValid);
        Assert.Equal(TimesheetEntryValidator.NotesTooLongMessage, result.Error);
    }

    [Fact]
    public void The_limit_matches_the_column()
    {
        // Pinned so widening the column and the rule cannot drift apart silently.
        Assert.Equal(TimesheetEntry.NotesMaxLength, TimesheetEntryValidator.NotesMaxLength);
        Assert.Equal(10_000, TimesheetEntryValidator.NotesMaxLength);
    }
}
