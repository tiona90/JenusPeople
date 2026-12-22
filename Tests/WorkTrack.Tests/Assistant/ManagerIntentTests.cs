using Application.Assistant;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

/// <summary>
/// The seven intents answered for a Manager: their departments only, never a
/// department-less row, never their own approval, and nothing at all with no departments.
/// </summary>
public class ManagerIntentTests
{
    private const string Mgr = "u-mia";
    private static readonly DateTime Monday = new(2026, 12, 21, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime MondayLate = new(2026, 12, 21, 11, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Tuesday = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime WeekStart = new(2026, 12, 14, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>
    /// Dept 1 (Mia's): Mia (Manager), Ann, Ben. Dept 2: Far. Helen HR is department-less.
    /// Nina is a Manager with no department and no assigned ones (empty reach).
    /// </summary>
    private static async Task<AppDbContext> WorldAsync()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings
        {
            Id = 1, TimeZoneId = "UTC", LeaveYearStartMonth = 1, WorkingHoursStart = "09:00", WorkingHoursEnd = "17:00",
            WorkingDays = "mon-fri", BreakMode = "flexible", BreakMinutes = 60,
        });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Sales", Code = "SAL" });
        db.Roles.AddRange(
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() },
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() });
        db.LeaveTypes.AddRange(
            new LeaveType { Id = 1, Name = "Annual Leave", IsActive = true, RequiresManagerApproval = true, RequiresHrApproval = true },
            new LeaveType { Id = 2, Name = "Sabbatical", IsActive = true, RequiresManagerApproval = false, RequiresHrApproval = true });

        Person(db, "u-hr", "Helen HR", null, 1, "r-hr");
        Person(db, Mgr, "Mia Manager", 1, 1, "r-mgr");
        Person(db, "u-ann", "Ann Eng", 1, 20);
        Person(db, "u-ben", "Ben Eng", 1, 20);
        Person(db, "u-far", "Fay Far", 2, 1);
        Person(db, "u-nina", "Nina Nodept", null, 20, "r-mgr");
        await db.SaveChangesAsync();
        return db;
    }

    private static void Person(AppDbContext db, string id, string name, int? dept, decimal balance, string? role = null)
    {
        db.Users.Add(new User { Id = id, UserName = id, Email = id + "@t.local", DisplayName = name, IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile
        {
            Id = "p-" + id, UserId = id, DepartmentId = dept, AnnualLeaveEntitlement = 20, LeaveBalance = balance,
        });
        if (role is not null) db.UserRoles.Add(new UserRole { UserId = id, RoleId = role });
    }

    private static void Leave(AppDbContext db, string id, string user, int? dept, int type, AnnualLeaveStatus status,
        DateTime start, DateTime end) =>
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = id, EmployeeId = user, EmployeeProfileId = "p-" + user, DepartmentId = dept, LeaveTypeId = type,
            StartDate = start, EndDate = end, Reason = "r", Status = status,
            CreatedAt = new DateTime(2026, 12, 1).AddMinutes(id.Length),
        });

    private static void Sheet(AppDbContext db, string id, string user, int? dept, TimesheetStatus status, DateTime weekStart) =>
        db.Timesheets.Add(new Timesheet
        {
            Id = id, EmployeeProfileId = "p-" + user, DepartmentId = dept, Status = status,
            PeriodStart = weekStart, PeriodEnd = weekStart.AddDays(6), SubmittedAt = Tuesday.AddDays(-1),
        });

    private static AttendanceEvent Ev(string user, DateTime at, AttendanceEventType type) =>
        new() { Id = Guid.NewGuid().ToString(), EmployeeProfileId = "p-" + user, At = at, Type = type };

    private static Task<AssistantAnswer> Ask(AppDbContext db, string message, DateTime now, string user = Mgr) =>
        AssistantTestHost.AskAsync(AssistantTestHost.Create(db), user, message, now, AssistantRole.Manager);

    // ---- pending approvals ----

    [Fact]
    public async Task Pending_is_manager_stage_leave_and_submitted_timesheets_in_my_departments_only()
    {
        using var db = await WorldAsync();
        var d = new DateTime(2027, 1, 11);
        Leave(db, "L-ok", "u-ann", 1, 1, AnnualLeaveStatus.Pending, d, d.AddDays(2));            // manager stage: listed
        Leave(db, "L-hr", "u-ben", 1, 1, AnnualLeaveStatus.AwaitingHrApproval, d, d);             // HR stage
        Leave(db, "L-hronly", "u-ben", 1, 2, AnnualLeaveStatus.Pending, d, d);                    // type does not ask the manager
        Leave(db, "L-far", "u-far", 2, 1, AnnualLeaveStatus.Pending, d, d);                       // other department
        Leave(db, "L-less", "u-hr", null, 1, AnnualLeaveStatus.Pending, d, d);                    // department-less
        Leave(db, "L-own", Mgr, 1, 1, AnnualLeaveStatus.Pending, d, d);                           // my own
        Sheet(db, "T-ok", "u-ann", 1, TimesheetStatus.Submitted, WeekStart);
        Sheet(db, "T-re", "u-ben", 1, TimesheetStatus.Resubmitted, WeekStart);
        Sheet(db, "T-draft", "u-ben", 1, TimesheetStatus.Draft, WeekStart.AddDays(-7));
        Sheet(db, "T-far", "u-far", 2, TimesheetStatus.Submitted, WeekStart);
        Sheet(db, "T-less", "u-hr", null, TimesheetStatus.Submitted, WeekStart);
        Sheet(db, "T-own", Mgr, 1, TimesheetStatus.Submitted, WeekStart);
        await db.SaveChangesAsync();

        var answer = await Ask(db, "what is waiting for my approval", Tuesday);

        Assert.Equal("pending-approvals", answer.Intent);
        Assert.Equal("3 waiting for you", answer.Text);
        var leave = Assert.Single(answer.Items, i => i.Link == "/leave-management");
        Assert.Equal("Ann Eng", leave.Title);
        Assert.Equal(["Ann Eng", "Ben Eng"], answer.Items.Where(i => i.Link == "/timesheets-management").Select(i => i.Title).Order().ToList());
    }

    [Fact]
    public async Task Pending_with_no_departments_is_nothing()
    {
        using var db = await WorldAsync();
        var d = new DateTime(2027, 1, 11);
        Leave(db, "L1", "u-ann", 1, 1, AnnualLeaveStatus.Pending, d, d);
        Sheet(db, "T1", "u-ann", 1, TimesheetStatus.Submitted, WeekStart);
        Leave(db, "L2", "u-hr", null, 1, AnnualLeaveStatus.Pending, d, d);
        await db.SaveChangesAsync();

        var answer = await Ask(db, "what is waiting for my approval", Tuesday, "u-nina");
        Assert.Empty(answer.Items);
        Assert.Equal("Nothing is waiting for you.", answer.Text);
    }

    // ---- away ----

    [Fact]
    public async Task Away_lists_my_departments_approved_leave_not_other_departments_or_department_less()
    {
        using var db = await WorldAsync();
        var day = new DateTime(2026, 12, 22);
        Leave(db, "L1", "u-ann", 1, 1, AnnualLeaveStatus.Approved, day, day);
        Leave(db, "L2", "u-far", 2, 1, AnnualLeaveStatus.Approved, day, day);
        Leave(db, "L3", "u-hr", null, 1, AnnualLeaveStatus.Approved, day, day);
        Leave(db, "L4", "u-ben", 1, 1, AnnualLeaveStatus.Pending, day, day);
        Leave(db, "L5", "u-ben", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 28));
        Leave(db, "L6", "u-far", 2, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2026, 12, 28));
        Leave(db, "L7", "u-hr", null, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 29), new DateTime(2026, 12, 29));
        await db.SaveChangesAsync();

        var today = await Ask(db, "who is away today", Tuesday);
        Assert.Equal(["Ann Eng"], today.Items.Select(i => i.Title).ToList());
        var next = await Ask(db, "who is away next week", Tuesday);
        Assert.Equal(["Ben Eng"], next.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Away_with_no_departments_is_nobody()
    {
        using var db = await WorldAsync();
        var day = new DateTime(2026, 12, 22);
        Leave(db, "L1", "u-ann", 1, 1, AnnualLeaveStatus.Approved, day, day);
        Leave(db, "L3", "u-hr", null, 1, AnnualLeaveStatus.Approved, day, day);
        await db.SaveChangesAsync();

        Assert.Empty((await Ask(db, "who is away today", Tuesday, "u-nina")).Items);
        Assert.Empty((await Ask(db, "who is away next week", Tuesday, "u-nina")).Items);
    }

    // ---- balances ----

    [Fact]
    public async Task Low_balances_lists_my_team_without_me_other_departments_or_hr()
    {
        using var db = await WorldAsync();
        var mia = db.EmployeeProfiles.Single(p => p.UserId == Mgr);
        mia.LeaveBalance = 1; // my own low balance is not the team's
        db.EmployeeProfiles.Single(p => p.UserId == "u-ann").LeaveBalance = 1;
        db.EmployeeProfiles.Single(p => p.UserId == "u-hr").LeaveBalance = 1;
        db.EmployeeProfiles.Single(p => p.UserId == "u-ben").LeaveBalance = 10;
        await db.SaveChangesAsync();

        var answer = await Ask(db, "whose leave balance is low", Tuesday);

        Assert.Equal("low-balances", answer.Intent);
        Assert.Equal(["Ann Eng"], answer.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Low_balances_with_no_departments_is_nobody()
    {
        using var db = await WorldAsync();
        db.EmployeeProfiles.Single(p => p.UserId == "u-ann").LeaveBalance = 1;
        await db.SaveChangesAsync();
        Assert.Empty((await Ask(db, "whose leave balance is low", Tuesday, "u-nina")).Items);
    }

    [Fact]
    public async Task Person_balance_finds_my_team_but_not_me_other_departments_or_hr()
    {
        using var db = await WorldAsync();

        var ann = await Ask(db, "how many days does Ann have left", Tuesday);
        Assert.Equal("Ann Eng has 20 days left.", ann.Text);

        foreach (var who in new[] { "Fay", "Helen", "Mia" })
        {
            var answer = await Ask(db, $"how many days does {who} have left", Tuesday);
            Assert.Empty(answer.Items);
            Assert.Contains("couldn't find", answer.Text);
        }
        Assert.Empty((await Ask(db, "how many days does Ann have left", Tuesday, "u-nina")).Items);
    }

    // ---- attendance ----

    [Fact]
    public async Task Attendance_issues_covers_my_team_only_and_not_me()
    {
        using var db = await WorldAsync();
        db.AttendanceEvents.AddRange(
            Ev("u-ann", Monday.AddHours(9).AddMinutes(40), AttendanceEventType.CheckIn),                    // late
            Ev("u-far", Monday.AddHours(9).AddMinutes(50), AttendanceEventType.CheckIn),                    // other dept, late
            Ev("u-hr", Monday.AddHours(9).AddMinutes(50), AttendanceEventType.CheckIn));                    // department-less, late
        // Ben has no check-in: not checked in. Mia (me) has none either and must not be listed.
        await db.SaveChangesAsync();

        var answer = await Ask(db, "who is late today", MondayLate);

        Assert.Equal("attendance-issues", answer.Intent);
        Assert.Equal(["Ben Eng", "Ann Eng"], answer.Items.Select(i => i.Title).ToList());
        Assert.Equal("Not checked in", answer.Items[0].Subtitle);
        Assert.Equal("Checked in 09:40, 40 min late", answer.Items[1].Subtitle);
        Assert.All(answer.Items, i => Assert.Equal("/team-attendance", i.Link));
    }

    [Fact]
    public async Task Attendance_reports_over_break_and_skips_people_on_leave_and_an_early_morning()
    {
        using var db = await WorldAsync();
        db.AttendanceEvents.AddRange(
            Ev("u-ann", Monday.AddHours(8).AddMinutes(30), AttendanceEventType.CheckIn),
            Ev("u-ann", Monday.AddHours(9), AttendanceEventType.BreakStart),
            Ev("u-ann", Monday.AddHours(10).AddMinutes(30), AttendanceEventType.BreakEnd));
        Leave(db, "L1", "u-ben", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 21), new DateTime(2026, 12, 21));
        await db.SaveChangesAsync();

        var answer = await Ask(db, "who is late today", MondayLate);
        Assert.Equal(["Ann Eng"], answer.Items.Select(i => i.Title).ToList());
        Assert.Equal("30 min over break", answer.Items[0].Subtitle);

        // 09:30: inside the not-checked-in grace, nobody is reported as absent.
        var early = await Ask(db, "who is late today", Monday.AddHours(9).AddMinutes(30));
        Assert.DoesNotContain(early.Items, i => i.Subtitle == "Not checked in");
    }

    [Fact]
    public async Task Attendance_with_no_departments_is_nobody()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "who is late today", MondayLate, "u-nina");
        Assert.Empty(answer.Items);
        Assert.Equal("Nobody is late, missing or over their break today.", answer.Text);
    }

    // ---- timesheets missing ----

    [Fact]
    public async Task Timesheets_missing_covers_my_team_without_me_other_departments_or_hr()
    {
        using var db = await WorldAsync();
        Sheet(db, "T-ben", "u-ben", 1, TimesheetStatus.Draft, WeekStart);
        await db.SaveChangesAsync();
        // Ann: not started. Ben: draft. Mia (me): not started but never listed. Fay: other department.

        var answer = await Ask(db, "who has not submitted their timesheet", Tuesday);

        Assert.Equal("timesheets-missing", answer.Intent);
        var byTitle = answer.Items.ToDictionary(i => i.Title, i => i.Subtitle);
        Assert.Equal(2, byTitle.Count);
        Assert.Equal("Not started · Engineering", byTitle["Ann Eng"]);
        Assert.Equal("Draft · Engineering", byTitle["Ben Eng"]);
    }

    [Fact]
    public async Task Timesheets_missing_with_no_departments_is_nobody()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "who has not submitted their timesheet", Tuesday, "u-nina");
        Assert.Empty(answer.Items);
    }

    // ---- HR unchanged ----

    [Fact]
    public async Task The_same_question_as_hr_still_reaches_department_less_leave()
    {
        using var db = await WorldAsync();
        var day = new DateTime(2026, 12, 22);
        Leave(db, "L3", "u-hr", null, 1, AnnualLeaveStatus.Approved, day, day);
        db.UserDepartments.Add(new UserDepartment { UserId = "u-hr", DepartmentId = 1 });
        await db.SaveChangesAsync();

        var answer = await AssistantTestHost.AskAsync(AssistantTestHost.Create(db), "u-hr", "who is away today", Tuesday);
        Assert.Equal(["Helen HR"], answer.Items.Select(i => i.Title).ToList());
    }
}
