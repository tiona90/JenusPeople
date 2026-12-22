using Application.Timesheets.Support;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class OwedTimesheetsTests
{
    private static readonly DateOnly Week = new(2026, 12, 7);

    private static void Person(AppDbContext db, string key, int? dept, bool active = true, DateOnly? startedOn = null)
    {
        db.Users.Add(new User { Id = $"{key}-u", UserName = key, DisplayName = key.ToUpperInvariant(), Email = $"{key}@example.com", IsActive = active });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"{key}-p", UserId = $"{key}-u", DepartmentId = dept, EmploymentStartDate = startedOn });
    }

    private static void Sheet(AppDbContext db, string key, TimesheetStatus status) =>
        db.Timesheets.Add(new Timesheet
        {
            EmployeeProfileId = $"{key}-p",
            PeriodStart = Week.ToDateTime(TimeOnly.MinValue),
            PeriodEnd = Week.AddDays(6).ToDateTime(TimeOnly.MinValue),
            Status = status,
        });

    private static AppDbContext World()
    {
        var db = TestDb.Create();
        db.Departments.AddRange(
            new Department { Id = 1, Name = "One", Code = "D1" },
            new Department { Id = 2, Name = "Two", Code = "D2" });
        return db;
    }

    [Fact]
    public async Task Lists_people_with_no_submitted_sheet_for_the_week()
    {
        var db = World();
        Person(db, "a", 1);
        Person(db, "b", 1); Sheet(db, "b", TimesheetStatus.Draft);
        Person(db, "c", 1); Sheet(db, "c", TimesheetStatus.Submitted);
        Person(db, "d", 1); Sheet(db, "d", TimesheetStatus.Rejected);
        db.SaveChanges();

        var owed = await OwedTimesheets.LoadAsync(db, Week, null, default);

        Assert.Equal(new[] { "a-p", "b-p", "d-p" }, owed.Select(o => o.ProfileId).OrderBy(x => x));
        Assert.Equal(new[] { TimesheetStatus.Draft }, owed.Single(o => o.ProfileId == "b-p").Statuses);
        Assert.Empty(owed.Single(o => o.ProfileId == "a-p").Statuses);
        Assert.Equal("One", owed[0].DepartmentName);
    }

    [Fact]
    public async Task Scopes_to_the_given_departments()
    {
        var db = World();
        Person(db, "a", 1);
        Person(db, "b", 2);
        db.SaveChanges();

        var owed = await OwedTimesheets.LoadAsync(db, Week, new[] { 1 }, default);

        Assert.Equal("a-p", Assert.Single(owed).ProfileId);
    }

    [Fact]
    public async Task An_empty_department_set_returns_nobody()
    {
        var db = World();
        Person(db, "a", 1);
        db.SaveChanges();

        Assert.Empty(await OwedTimesheets.LoadAsync(db, Week, Array.Empty<int>(), default));
    }

    [Fact]
    public async Task Leaves_out_administrators_inactive_users_and_later_joiners()
    {
        var db = World();
        var hr = new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() };
        db.Roles.Add(hr);
        Person(db, "hr", null);
        db.UserRoles.Add(new UserRole { UserId = "hr-u", RoleId = hr.Id });
        Person(db, "gone", 1, active: false);
        Person(db, "new", 1, startedOn: Week.AddDays(7));
        db.SaveChanges();

        Assert.Empty(await OwedTimesheets.LoadAsync(db, Week, null, default));
    }

    [Fact]
    public void Latest_week_past_deadline_is_last_week_midweek_and_this_week_after_friday_18()
    {
        var settings = new AppSettings();

        Assert.Equal(new DateOnly(2026, 12, 7),
            TimesheetDeadline.LatestWeekPastDeadline(settings, new DateTime(2026, 12, 16, 10, 0, 0, DateTimeKind.Utc)));
        Assert.Equal(new DateOnly(2026, 12, 14),
            TimesheetDeadline.LatestWeekPastDeadline(settings, new DateTime(2026, 12, 18, 18, 1, 0, DateTimeKind.Utc)));
    }
}
