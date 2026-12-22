using Application.Attendance.DTOs;
using Application.Attendance.Queries;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class CompanyAttendanceIssuePeopleTests
{
    private static readonly DateTime Monday = new(2026, 12, 21, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime MondayLate = Monday.AddHours(11);
    private static readonly DateTime SaturdayLate = new(2026, 12, 19, 11, 0, 0, DateTimeKind.Utc);

    private static void Person(AppDbContext db, string key, string name, int dept)
    {
        db.Users.Add(new User { Id = $"u-{key}", UserName = key, DisplayName = name });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"p-{key}", UserId = $"u-{key}", DepartmentId = dept });
    }

    private static void Ev(AppDbContext db, string key, DateTime at, AttendanceEventType type) =>
        db.AttendanceEvents.Add(new AttendanceEvent
        {
            Id = Guid.NewGuid().ToString(),
            EmployeeProfileId = $"p-{key}",
            At = at,
            Type = type,
        });

    private static AppDbContext World()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings
        {
            TimeZoneId = "UTC",
            WorkingHoursStart = "09:00",
            WorkingHoursEnd = "17:00",
            WorkingDays = "mon-fri",
            BreakMode = "flexible",
            BreakMinutes = 60,
        });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Support", Code = "SUP" });

        Person(db, "late", "Lara Late", 1);
        Person(db, "absent", "Abe Absent", 1);
        Person(db, "over", "Owen Over", 1);
        Person(db, "leave", "Lee Leave", 1);

        Ev(db, "late", Monday.AddHours(9).AddMinutes(40), AttendanceEventType.CheckIn);
        Ev(db, "over", Monday.AddHours(8).AddMinutes(30), AttendanceEventType.CheckIn);
        Ev(db, "over", Monday.AddHours(9), AttendanceEventType.BreakStart);
        Ev(db, "over", Monday.AddHours(10).AddMinutes(30), AttendanceEventType.BreakEnd);
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "leave-1",
            EmployeeId = "u-leave",
            EmployeeProfileId = "p-leave",
            DepartmentId = 1,
            Status = AnnualLeaveStatus.Approved,
            StartDate = Monday,
            EndDate = Monday,
        });
        db.SaveChanges();
        return db;
    }

    private static async Task<CompanyAttendanceDto> Run(AppDbContext db, DateTime now, bool scope = false, string user = "")
    {
        var result = await new GetCompanyAttendance.Handler(db).Handle(
            new GetCompanyAttendance.Query { NowUtc = now, ScopeToCaller = scope, RequestingUserId = user },
            CancellationToken.None);
        Assert.True(result.IsSuccess, result.Error);
        return result.Value!;
    }

    [Fact]
    public async Task Lists_each_late_not_checked_in_and_over_break_person()
    {
        using var db = World();
        var company = await Run(db, MondayLate);

        Assert.Collection(company.IssuePeople,
            a =>
            {
                Assert.Equal("not-checked-in", a.Kind);
                Assert.Equal("Abe Absent", a.EmployeeName);
                Assert.Equal("Engineering", a.DepartmentName);
                Assert.Equal("p-absent", a.ProfileId);
                Assert.Equal("u-absent", a.UserId);
                Assert.Null(a.CheckInAt);
                Assert.Null(a.Minutes);
            },
            l =>
            {
                Assert.Equal("late", l.Kind);
                Assert.Equal("Lara Late", l.EmployeeName);
                Assert.Equal(40, l.Minutes);
                Assert.NotNull(l.CheckInAt);
            },
            o =>
            {
                Assert.Equal("over-break", o.Kind);
                Assert.Equal("Owen Over", o.EmployeeName);
                Assert.Equal(30, o.Minutes);
            });
        Assert.DoesNotContain(company.IssuePeople, p => p.EmployeeName == "Lee Leave");
    }

    [Fact]
    public async Task No_not_checked_in_rows_on_a_saturday()
    {
        using var db = World();
        var company = await Run(db, SaturdayLate);

        Assert.DoesNotContain(company.IssuePeople, p => p.Kind == "not-checked-in");
    }

    [Fact]
    public async Task Scoped_to_the_callers_departments()
    {
        using var db = World();
        Person(db, "far", "Fay Far", 2);
        db.Users.Add(new User { Id = "hr", UserName = "hr", DisplayName = "HR" });
        db.UserDepartments.Add(new UserDepartment { UserId = "hr", DepartmentId = 1 });
        db.SaveChanges();

        var company = await Run(db, MondayLate, scope: true, user: "hr");

        Assert.DoesNotContain(company.IssuePeople, p => p.EmployeeName == "Fay Far");
        Assert.Contains(company.IssuePeople, p => p.EmployeeName == "Abe Absent");
    }

    [Fact]
    public async Task Issues_sentences_are_unchanged()
    {
        using var db = World();
        var company = await Run(db, MondayLate);

        var late = Assert.Single(company.Issues, i => i.Title.Contains("late check-in"));
        Assert.Equal("1 late check-in", late.Title);
        Assert.Equal("Lara Late (Engineering) · 40 min late", late.Detail);
        var over = Assert.Single(company.Issues, i => i.Title.Contains("over break allowance"));
        Assert.Equal("Owen Over (Engineering) · 30 min over", over.Detail);
    }

    [Fact]
    public async Task Sentences_keep_profile_order_while_IssuePeople_is_sorted_by_name()
    {
        using var db = World();
        Person(db, "azed", "Zed Zulu", 1);
        Person(db, "bamy", "Amy Alpha", 1);
        Ev(db, "azed", Monday.AddHours(9).AddMinutes(20), AttendanceEventType.CheckIn);
        Ev(db, "bamy", Monday.AddHours(9).AddMinutes(10), AttendanceEventType.CheckIn);
        db.SaveChanges();

        var company = await Run(db, MondayLate);

        var late = Assert.Single(company.Issues, i => i.Title.Contains("late check-in"));
        Assert.Equal("Lara Late (Engineering) · 40 min late · Amy Alpha (Engineering) · 10 min late · Zed Zulu (Engineering) · 20 min late", late.Detail);
        Assert.Equal(
            ["Amy Alpha", "Lara Late", "Zed Zulu"],
            company.IssuePeople.Where(p => p.Kind == "late").Select(p => p.EmployeeName).ToArray());
    }
}
