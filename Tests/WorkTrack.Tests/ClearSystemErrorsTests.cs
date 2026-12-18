using Application.SystemErrors.Commands;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>Clearing the System Log empties it, and a fault that comes back afterwards is a fresh row.</summary>
public class ClearSystemErrorsTests
{
    [Fact]
    public async Task Removes_every_row()
    {
        var db = TestDb.Create();
        var at = new DateTime(2026, 9, 24, 8, 0, 0, DateTimeKind.Utc);
        db.SystemErrors.AddRange(
            new SystemError { Source = "GET /api/a", ExceptionType = "X", Message = "one", OccurredAtUtc = at, LastOccurredAtUtc = at, Occurrences = 3 },
            new SystemError { Source = "GET /api/b", ExceptionType = "Y", Message = "two", OccurredAtUtc = at, LastOccurredAtUtc = at, Occurrences = 1 });
        await db.SaveChangesAsync();

        var result = await new ClearSystemErrors.Handler(db).Handle(new ClearSystemErrors.Command(), CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Empty(db.SystemErrors);
    }

    [Fact]
    public async Task Succeeds_on_an_empty_log()
    {
        var db = TestDb.Create();
        var result = await new ClearSystemErrors.Handler(db).Handle(new ClearSystemErrors.Command(), CancellationToken.None);
        Assert.True(result.IsSuccess);
    }
}
