using Application.Attendance.Queries;
using Application.Attendance.Support;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// A past day left checked in must not be billed up to the present. The calculator
/// runs an open session to "now", which turned one forgotten check-out into days of
/// work on My Attendance; the history now stops such a day at its last recorded
/// event and says it has no check-out. Today's own open session is unaffected.
/// </summary>
public class AttendanceMissingCheckOutTests
{
    private static readonly DateTime Mon = new(2026, 9, 21, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Now = Mon.AddDays(10).AddHours(11);

    private static AppDbContext Seed()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings
        {
            TimeZoneId = "UTC", WorkingHoursStart = "08:00", WorkingHoursEnd = "17:00",
            BreakMode = "none", WorkingDays = "mon-fri",
        });
        db.Users.Add(new User { Id = "u-a", UserName = "a", DisplayName = "A" });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-a", UserId = "u-a" });
        // Monday: checked in 08:00, never checked out. Ten days on, still "now".
        db.AttendanceEvents.Add(AttendanceDay.NewEvent("p-a", Mon.AddHours(8), AttendanceEventType.CheckIn));
        // Today (day 10, a Thursday): checked in at 08:00, still working at 11:00.
        db.AttendanceEvents.Add(AttendanceDay.NewEvent("p-a", Mon.AddDays(10).AddHours(8), AttendanceEventType.CheckIn));
        db.SaveChanges();
        return db;
    }

    [Fact]
    public async Task A_past_day_never_checked_out_is_not_billed_up_to_now_and_says_so()
    {
        using var db = Seed();
        var result = await new GetMyAttendanceHistory.Handler(db).Handle(
            new GetMyAttendanceHistory.Query { RequestingUserId = "u-a", Days = 12, NowUtc = Now }, CancellationToken.None);
        Assert.True(result.IsSuccess, result.Error);
        var days = result.Value!.ToDictionary(d => d.Date);

        var monday = days["2026-09-21"];
        Assert.Equal("missing-checkout", monday.Status);
        Assert.Equal(0, monday.WorkedMinutes);
        Assert.NotNull(monday.CheckInAt);

        var today = days["2026-10-01"];
        Assert.Equal("in-progress", today.Status);
        Assert.Equal(3 * 60, today.WorkedMinutes);
    }
}
