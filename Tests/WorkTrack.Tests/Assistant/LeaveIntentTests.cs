using Application.Assistant;
using Domain;
using Microsoft.Extensions.DependencyInjection;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class LeaveIntentTests
{
    private const string Hr = "u-hr";
    private static readonly DateTime Now = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc); // Tuesday

    // Dept 1: HR assigned, no manager. Dept 2: not assigned. Dept 3: HR assigned, has a manager.
    private static async Task<AppDbContext> WorldAsync(bool hrHasDepartments = true)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, TimeZoneId = "UTC", LeaveYearStartMonth = 1 });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Sales", Code = "SAL" },
            new Department { Id = 3, Name = "Support", Code = "SUP" });
        db.Roles.AddRange(
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() },
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() });
        db.Users.AddRange(
            new User { Id = Hr, UserName = Hr, Email = "hr@t.local", DisplayName = "Helen HR" },
            new User { Id = "u-a", UserName = "u-a", Email = "a@t.local", DisplayName = "Anna Eng" },
            new User { Id = "u-b", UserName = "u-b", Email = "b@t.local", DisplayName = "Bob Sales" },
            new User { Id = "u-c", UserName = "u-c", Email = "c@t.local", DisplayName = "Cleo Support" },
            new User { Id = "u-m", UserName = "u-m", Email = "m@t.local", DisplayName = "Mike Manager" });
        db.UserRoles.AddRange(
            new UserRole { UserId = Hr, RoleId = "r-hr" },
            new UserRole { UserId = "u-m", RoleId = "r-mgr" });
        db.EmployeeProfiles.AddRange(
            new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null },
            new EmployeeProfile { Id = "p-a", UserId = "u-a", DepartmentId = 1, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-b", UserId = "u-b", DepartmentId = 2, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-c", UserId = "u-c", DepartmentId = 3, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-m", UserId = "u-m", DepartmentId = 3, AnnualLeaveEntitlement = 20, LeaveBalance = 20 });
        if (hrHasDepartments)
            db.UserDepartments.AddRange(
                new UserDepartment { UserId = Hr, DepartmentId = 1 },
                new UserDepartment { UserId = Hr, DepartmentId = 3 });
        db.LeaveTypes.AddRange(
            new LeaveType { Id = 1, Name = "Annual Leave", IsActive = true, RequiresManagerApproval = true, RequiresHrApproval = true },
            new LeaveType { Id = 2, Name = "Sabbatical", IsActive = true, RequiresManagerApproval = false, RequiresHrApproval = true });
        await db.SaveChangesAsync();
        return db;
    }

    private static void Leave(AppDbContext db, string id, string user, string profile, int? dept, int type,
        AnnualLeaveStatus status, DateTime start, DateTime end)
    {
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = id, EmployeeId = user, EmployeeProfileId = profile, DepartmentId = dept, LeaveTypeId = type,
            StartDate = start, EndDate = end, Reason = "r", Status = status,
            CreatedAt = new DateTime(2026, 12, 1).AddMinutes(id.Length),
        });
    }

    private static void Sheet(AppDbContext db, string id, string profile, int dept, DateTime weekStart) =>
        db.Timesheets.Add(new Timesheet
        {
            Id = id, EmployeeProfileId = profile, DepartmentId = dept, Status = TimesheetStatus.Submitted,
            PeriodStart = weekStart, PeriodEnd = weekStart.AddDays(6), SubmittedAt = Now.AddDays(-1),
        });

    private static Task<AssistantAnswer> Ask(AppDbContext db, string message) =>
        AssistantTestHost.AskAsync(AssistantTestHost.Create(db), Hr, message, Now);

    [Fact]
    public async Task Pending_lists_hr_stage_leave_and_hr_timesheets_only()
    {
        using var db = await WorldAsync();
        var d = new DateTime(2027, 1, 11);
        Leave(db, "L-hr", "u-a", "p-a", 1, 2, AnnualLeaveStatus.AwaitingHrApproval, d, d.AddDays(2));
        Leave(db, "L-mgr", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Pending, d, d.AddDays(2));       // manager stage
        Leave(db, "L-own", Hr, "p-hr", null, 2, AnnualLeaveStatus.AwaitingHrApproval, d, d.AddDays(2)); // own
        Leave(db, "L-d2", "u-b", "p-b", 2, 2, AnnualLeaveStatus.AwaitingHrApproval, d, d.AddDays(2));   // not assigned
        var week = new DateTime(2026, 12, 14);
        Sheet(db, "T-hr", "p-a", 1, week);   // Dept 1 has no manager -> HR's
        Sheet(db, "T-mgr", "p-c", 3, week);  // Dept 3 has an available manager -> manager's
        await db.SaveChangesAsync();

        var answer = await Ask(db, "what is waiting for my approval");

        Assert.Equal("pending-approvals", answer.Intent);
        Assert.Equal("2 waiting for you", answer.Text);
        Assert.Equal(2, answer.Items.Count);
        var leave = Assert.Single(answer.Items, i => i.Link == "/leave-management");
        Assert.Equal("Anna Eng", leave.Title);
        Assert.Equal("Leave · Mon 11 Jan–Wed 13 Jan · 3 days", leave.Subtitle);
        var sheet = Assert.Single(answer.Items, i => i.Link == "/timesheets-management");
        Assert.Equal("Anna Eng", sheet.Title);
        Assert.Equal("Timesheet · week of 14 Dec", sheet.Subtitle);
    }

    [Fact]
    public async Task Away_today_lists_approved_leave_covering_today()
    {
        using var db = await WorldAsync();
        Leave(db, "L1", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 21), new DateTime(2026, 12, 23));
        Leave(db, "L2", "u-c", "p-c", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 29));
        Leave(db, "L3", "u-m", "p-m", 3, 1, AnnualLeaveStatus.Pending, new DateTime(2026, 12, 22), new DateTime(2026, 12, 22));
        Leave(db, "L4", "u-b", "p-b", 2, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 22), new DateTime(2026, 12, 22));
        await db.SaveChangesAsync();

        var answer = await Ask(db, "who is away today");

        Assert.Equal("away-today", answer.Intent);
        Assert.Equal("1 away today", answer.Text);
        var item = Assert.Single(answer.Items);
        Assert.Equal("Anna Eng", item.Title);
        Assert.Equal("Engineering · Mon 21 Dec – Wed 23 Dec", item.Subtitle);
        Assert.Equal("/leave-management", item.Link);
    }

    [Fact]
    public async Task Away_next_week_covers_monday_to_sunday_after_this_week()
    {
        using var db = await WorldAsync();
        Leave(db, "L1", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 27), new DateTime(2026, 12, 27)); // Sun, this week
        Leave(db, "L2", "u-c", "p-c", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 28));
        Leave(db, "L3", "u-m", "p-m", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2027, 1, 3), new DateTime(2027, 1, 3));      // Sun, next week
        Leave(db, "L4", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2027, 1, 4), new DateTime(2027, 1, 4));
        await db.SaveChangesAsync();

        var answer = await Ask(db, "who is away next week");

        Assert.Equal("away-next-week", answer.Intent);
        Assert.Equal("2 away next week", answer.Text);
        Assert.Equal(["Cleo Support", "Mike Manager"], answer.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Away_count_is_people_not_leave_rows()
    {
        using var db = await WorldAsync();
        Leave(db, "L1", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 28));
        Leave(db, "L2", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 31), new DateTime(2026, 12, 31));
        await db.SaveChangesAsync();

        var answer = await Ask(db, "who is away next week");

        Assert.Equal("1 away next week", answer.Text);
    }

    [Fact]
    public async Task Away_lists_say_so_when_nobody_is_away()
    {
        using var db = await WorldAsync();
        Assert.Equal("Nobody is away today.", (await Ask(db, "who is away today")).Text);
        Assert.Equal("Nobody is away next week.", (await Ask(db, "who is away next week")).Text);
        Assert.Equal("Nothing is waiting for you.", (await Ask(db, "what is waiting for my approval")).Text);
    }

    [Fact]
    public async Task Hr_with_no_departments_sees_nothing()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var d = new DateTime(2027, 1, 11);
        Leave(db, "L1", "u-a", "p-a", 1, 2, AnnualLeaveStatus.AwaitingHrApproval, d, d);
        Leave(db, "L2", "u-a", "p-a", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 22), new DateTime(2026, 12, 22));
        Leave(db, "L3", "u-c", "p-c", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 28));
        Sheet(db, "T1", "p-a", 1, new DateTime(2026, 12, 14));
        await db.SaveChangesAsync();

        Assert.Empty((await Ask(db, "what is waiting for my approval")).Items);
        Assert.Empty((await Ask(db, "who is away today")).Items);
        Assert.Empty((await Ask(db, "who is away next week")).Items);
    }
}
