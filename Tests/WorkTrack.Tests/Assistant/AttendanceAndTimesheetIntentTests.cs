using Application.Assistant;
using Domain;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class AttendanceAndTimesheetIntentTests
{
    private const string Hr = "u-hr";
    private static readonly DateTime MondayLate = new(2026, 12, 21, 11, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Monday = new(2026, 12, 21, 0, 0, 0, DateTimeKind.Utc);
    // Tuesday: the latest week past its Friday deadline is the week of 14 Dec.
    private static readonly DateTime Tuesday = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime WeekStart = new(2026, 12, 14, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<AppDbContext> WorldAsync(bool hrHasDepartments = true, string timeZone = "UTC")
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings
        {
            Id = 1, TimeZoneId = timeZone, WorkingHoursStart = "09:00", WorkingHoursEnd = "17:00",
            WorkingDays = "mon-fri", BreakMode = "flexible", BreakMinutes = 60,
        });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Support", Code = "SUP" });
        db.Roles.Add(new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() });
        db.UserRoles.Add(new UserRole { UserId = Hr, RoleId = "r-hr" });
        db.Users.Add(new User { Id = Hr, UserName = Hr, DisplayName = "Helen HR", IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null });

        Person(db, "late", "Lara Late", 1);
        Person(db, "absent", "Abe Absent", 1);
        Person(db, "over", "Owen Over", 1);
        Person(db, "far", "Fay Far", 2);

        db.AttendanceEvents.AddRange(
            Ev("late", Monday.AddHours(9).AddMinutes(40), AttendanceEventType.CheckIn),
            Ev("over", Monday.AddHours(8).AddMinutes(30), AttendanceEventType.CheckIn),
            Ev("over", Monday.AddHours(9), AttendanceEventType.BreakStart),
            Ev("over", Monday.AddHours(10).AddMinutes(30), AttendanceEventType.BreakEnd),
            Ev("far", Monday.AddHours(10), AttendanceEventType.CheckIn));

        // Timesheets for the week of 14 Dec.
        Sheet(db, "late", TimesheetStatus.Draft);
        Sheet(db, "over", TimesheetStatus.Rejected);
        Sheet(db, "far", null);
        // "absent" has no sheet: not started. "far" (Dept 2) is outside HR's reach.
        if (hrHasDepartments) db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = 1 });
        await db.SaveChangesAsync();
        return db;
    }

    private static void Person(AppDbContext db, string key, string name, int dept)
    {
        db.Users.Add(new User { Id = $"u-{key}", UserName = key, Email = key + "@t.local", DisplayName = name, IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"p-{key}", UserId = $"u-{key}", DepartmentId = dept });
    }

    private static AttendanceEvent Ev(string key, DateTime at, AttendanceEventType type) => new()
    {
        Id = Guid.NewGuid().ToString(), EmployeeProfileId = $"p-{key}", At = at, Type = type,
    };

    private static void Sheet(AppDbContext db, string key, TimesheetStatus? status)
    {
        if (status is null) return;
        db.Timesheets.Add(new Timesheet
        {
            Id = $"t-{key}", EmployeeProfileId = $"p-{key}",
            PeriodStart = WeekStart, PeriodEnd = WeekStart.AddDays(6), Status = status.Value,
        });
    }

    private static Task<AssistantAnswer> Ask(AppDbContext db, string message, DateTime now) =>
        AssistantTestHost.AskAsync(AssistantTestHost.Create(db), Hr, message, now);

    [Fact]
    public async Task Attendance_issues_maps_each_kind_with_its_minutes()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "who is late today", MondayLate);

        Assert.Equal("attendance-issues", answer.Intent);
        Assert.Equal("3 need a look today:", answer.Text);
        Assert.Equal(["Abe Absent", "Lara Late", "Owen Over"], answer.Items.Select(i => i.Title).ToList());
        Assert.Equal("Not checked in", answer.Items[0].Subtitle);
        Assert.Equal("Checked in 09:40, 40 min late", answer.Items[1].Subtitle);
        Assert.Equal("30 min over break", answer.Items[2].Subtitle);
        Assert.All(answer.Items, i => Assert.Equal("/attendance-management", i.Link));
    }

    [Fact]
    public async Task Attendance_check_in_time_is_shown_in_the_org_time_zone()
    {
        using var db = await WorldAsync(timeZone: "Europe/Athens"); // UTC+2 in December
        var answer = await Ask(db, "who is late today", MondayLate);

        var lara = Assert.Single(answer.Items, i => i.Title == "Lara Late");
        Assert.StartsWith("Checked in 11:40, ", lara.Subtitle);
    }

    [Fact]
    public async Task Attendance_issues_with_no_departments_lists_nobody()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var answer = await Ask(db, "who is late today", MondayLate);

        Assert.Empty(answer.Items);
        Assert.Equal("Nobody is late, missing or over their break today.", answer.Text);
    }

    [Fact]
    public async Task Timesheets_missing_lists_owers_in_reach_with_their_state()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "who has not submitted their timesheet", Tuesday);

        Assert.Equal("timesheets-missing", answer.Intent);
        Assert.Equal("3 haven't submitted the week of 14 Dec.", answer.Text);
        var byTitle = answer.Items.ToDictionary(i => i.Title, i => i.Subtitle);
        Assert.Equal(3, byTitle.Count);
        Assert.Equal("Not started · Engineering", byTitle["Abe Absent"]);
        Assert.Equal("Draft · Engineering", byTitle["Lara Late"]);
        Assert.Equal("Rejected, not resubmitted · Engineering", byTitle["Owen Over"]);
        Assert.DoesNotContain("Fay Far", byTitle.Keys);
        Assert.DoesNotContain("Helen HR", byTitle.Keys);
        Assert.All(answer.Items, i => Assert.Equal("/timesheets-management", i.Link));
    }

    [Fact]
    public async Task Timesheets_missing_with_no_departments_lists_nobody()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var answer = await Ask(db, "who has not submitted their timesheet", Tuesday);

        Assert.Empty(answer.Items);
        Assert.Equal("Everyone has submitted the week of 14 Dec.", answer.Text);
    }

    [Fact]
    public async Task Suggestions_come_back_in_the_chip_order()
    {
        using var db = await WorldAsync();
        var sp = AssistantTestHost.Create(db);
        var result = await sp.GetRequiredService<IMediator>().Send(new GetAssistantSuggestions.Query { Role = AssistantRole.Hr });

        Assert.Equal(
            ["pending-approvals", "away-today", "away-next-week", "low-balances",
             "attendance-issues", "timesheets-missing", "person-balance"],
            sp.GetServices<IAssistantIntent>().Select(i => i.Definition.Id).ToList());
        Assert.Equal(HrIntentDefinitions.All.Select(d => d.Suggestion).ToList(), result.Value);
    }
}
