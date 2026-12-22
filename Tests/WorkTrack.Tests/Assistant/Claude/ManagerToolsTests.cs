using System.Text.Json;
using Application.Assistant;
using Application.Assistant.Claude;
using Application.Assistant.Tools;
using Domain;
using Microsoft.Extensions.DependencyInjection;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant.Claude;

/// <summary>The Claude-only tools for a Manager: their departments, never department-less rows, never themselves as "a person".</summary>
public class ManagerToolsTests
{
    private const string Mgr = "u-mia";
    private const string Secret = "TOPSECRETTEXT";
    private static readonly DateTime Now = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Dec14 = new(2026, 12, 14);

    private static async Task<AppDbContext> WorldAsync()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, TimeZoneId = "UTC", WorkingHoursStart = "09:00", WorkingHoursEnd = "17:00", WorkingDays = "mon-fri", LeaveYearStartMonth = 1 });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Support", Code = "SUP" });
        db.Roles.AddRange(
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() },
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() });
        Person(db, "hr", "Helen HR", null, "r-hr");
        Person(db, "mia", "Mia Manager", 1, "r-mgr");
        Person(db, "ann", "Ann Eng", 1);
        Person(db, "ben", "Ben Eng", 1);
        Person(db, "far", "Fay Far", 2);
        Person(db, "nina", "Nina Nodept", null, "r-mgr");

        db.LeaveTypes.Add(new LeaveType { Id = 1, Name = "Annual Leave" });
        db.Projects.AddRange(
            new Project { Id = 1, Name = "Payroll Automation", Code = "PAY" },
            new Project { Id = 2, Name = "Support Desk", Code = "DSK" });
        db.ProjectDepartments.AddRange(
            new ProjectDepartment { ProjectId = 1, DepartmentId = 1 },
            new ProjectDepartment { ProjectId = 2, DepartmentId = 2 });
        await db.SaveChangesAsync();
        return db;
    }

    private static void Person(AppDbContext db, string key, string name, int? dept, string? role = null)
    {
        db.Users.Add(new User { Id = $"u-{key}", UserName = key, Email = key + "@t.local", DisplayName = name, IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"p-{key}", UserId = $"u-{key}", DepartmentId = dept });
        if (role is not null) db.UserRoles.Add(new UserRole { UserId = $"u-{key}", RoleId = role });
    }

    private static async Task Leave(AppDbContext db, string id, string key, int? dept, DateTime start, DateTime end,
        AnnualLeaveStatus status = AnnualLeaveStatus.Approved)
    {
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = id, EmployeeId = $"u-{key}", EmployeeProfileId = $"p-{key}", DepartmentId = dept, LeaveTypeId = 1,
            Status = status, StartDate = start, EndDate = end, Reason = Secret,
        });
        await db.SaveChangesAsync();
    }

    private static async Task Sheet(AppDbContext db, string id, string key, int? dept, decimal hours, int project = 1,
        TimesheetStatus status = TimesheetStatus.Approved)
    {
        db.Timesheets.Add(new Timesheet
        {
            Id = id, EmployeeProfileId = $"p-{key}", DepartmentId = dept, Status = status,
            PeriodStart = Dec14, PeriodEnd = Dec14.AddDays(6),
        });
        db.TimesheetEntries.Add(new TimesheetEntry
        {
            Id = id + "-e", TimesheetId = id, ProjectId = project, Date = Dec14, HoursWorked = hours, Notes = Secret,
        });
        await db.SaveChangesAsync();
    }

    private static Task<AssistantAnswer> Run<T>(AppDbContext db, object args, string user = Mgr) where T : IAssistantTool
    {
        var tool = AssistantTestHost.Create(db).GetServices<IAssistantTool>().OfType<T>().Single();
        return tool.RunAsync(new AssistantCaller(user, "p-" + user[2..], Now, AssistantRole.Manager),
            JsonSerializer.SerializeToElement(args), CancellationToken.None);
    }

    private static string Serialised(AssistantAnswer a) => JsonSerializer.Serialize(a);

    // ---- person_timesheets ----

    [Fact]
    public async Task PersonTimesheets_shows_my_team_member_only_inside_my_departments()
    {
        using var db = await WorldAsync();
        await Sheet(db, "T-ann", "ann", 1, 8);
        db.Timesheets.Add(new Timesheet { Id = "T-ann-less", EmployeeProfileId = "p-ann", DepartmentId = null,
            Status = TimesheetStatus.Approved, PeriodStart = Dec14.AddDays(-7), PeriodEnd = Dec14.AddDays(-1) });
        await db.SaveChangesAsync();

        var ann = await Run<PersonTimesheetsTool>(db, new { person = "Ann" });
        Assert.Single(ann.Items); // the department-less legacy sheet is HR's
        Assert.Contains("8 hours", ann.Text);
        Assert.DoesNotContain(Secret, Serialised(ann));

        foreach (var who in new[] { "Fay", "Helen", "Mia" })
        {
            var a = await Run<PersonTimesheetsTool>(db, new { person = who });
            Assert.Empty(a.Items);
            Assert.Contains("couldn't find", a.Text);
        }
        var none = await Run<PersonTimesheetsTool>(db, new { person = "Ann" }, "u-nina");
        Assert.Empty(none.Items);
    }

    [Fact]
    public async Task PersonTimesheets_for_hr_still_reaches_a_department_less_sheet()
    {
        using var db = await WorldAsync();
        db.UserDepartments.Add(new UserDepartment { UserId = "u-hr", DepartmentId = 1 });
        db.Timesheets.Add(new Timesheet { Id = "T-less", EmployeeProfileId = "p-ann", DepartmentId = null,
            Status = TimesheetStatus.Approved, PeriodStart = Dec14, PeriodEnd = Dec14.AddDays(6) });
        await db.SaveChangesAsync();

        var tool = AssistantTestHost.Create(db).GetServices<IAssistantTool>().OfType<PersonTimesheetsTool>().Single();
        var answer = await tool.RunAsync(new AssistantCaller("u-hr", "p-hr", Now, AssistantRole.Hr),
            JsonSerializer.SerializeToElement(new { person = "Ann" }), CancellationToken.None);
        Assert.Single(answer.Items);
    }

    // ---- project_hours ----

    [Fact]
    public async Task ProjectHours_counts_my_departments_only()
    {
        using var db = await WorldAsync();
        await Sheet(db, "T-ann", "ann", 1, 5);
        await Sheet(db, "T-far", "far", 2, 7);
        await Sheet(db, "T-hr", "hr", null, 3);
        await Sheet(db, "T-ann2", "ann", null, 11, status: TimesheetStatus.Approved); // legacy department-less sheet

        var answer = await Run<ProjectHoursTool>(db, new { project = "Payroll", from = "2026-12-01", to = "2026-12-31" });

        Assert.Equal(["Ann Eng"], answer.Items.Select(i => i.Title).ToList());
        Assert.Contains("5 hours", answer.Items[0].Subtitle);
        Assert.DoesNotContain(Secret, Serialised(answer));
    }

    [Fact]
    public async Task ProjectHours_by_person_refuses_out_of_reach_people()
    {
        using var db = await WorldAsync();
        await Sheet(db, "T-ann", "ann", 1, 5);
        foreach (var who in new[] { "Fay", "Helen" })
        {
            var a = await Run<ProjectHoursTool>(db, new { project = "Payroll", person = who, from = "2026-12-01", to = "2026-12-31" });
            Assert.Empty(a.Items);
            Assert.Contains("couldn't find", a.Text);
        }
    }

    [Fact]
    public async Task ProjectHours_with_no_departments_finds_no_project()
    {
        using var db = await WorldAsync();
        await Sheet(db, "T-ann", "ann", 1, 5);
        var a = await Run<ProjectHoursTool>(db, new { project = "Payroll" }, "u-nina");
        Assert.Empty(a.Items);
        Assert.Contains("couldn't find a project", a.Text);
    }

    // ---- person_leave_history ----

    [Fact]
    public async Task PersonLeaveHistory_shows_my_team_member_not_department_less_rows_or_others()
    {
        using var db = await WorldAsync();
        await Leave(db, "L1", "ann", 1, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));
        await Leave(db, "L2", "ann", null, new DateTime(2026, 11, 2), new DateTime(2026, 11, 3)); // legacy department-less
        await Leave(db, "L3", "far", 2, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));

        var ann = await Run<PersonLeaveHistoryTool>(db, new { person = "Ann" });
        Assert.Single(ann.Items);
        Assert.DoesNotContain(Secret, Serialised(ann));

        foreach (var who in new[] { "Fay", "Helen", "Mia" })
        {
            var a = await Run<PersonLeaveHistoryTool>(db, new { person = who });
            Assert.Empty(a.Items);
        }
        Assert.Empty((await Run<PersonLeaveHistoryTool>(db, new { person = "Ann" }, "u-nina")).Items);
    }

    // ---- leave_taken_by_type ----

    [Fact]
    public async Task LeaveTakenByType_counts_my_departments_only()
    {
        using var db = await WorldAsync();
        await Leave(db, "L1", "ann", 1, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));    // 2 days
        await Leave(db, "L2", "far", 2, new DateTime(2026, 12, 7), new DateTime(2026, 12, 11));   // other department
        await Leave(db, "L3", "hr", null, new DateTime(2026, 12, 7), new DateTime(2026, 12, 11)); // department-less

        var a = await Run<LeaveTakenByTypeTool>(db, new { year = 2026 });

        var row = Assert.Single(a.Items);
        Assert.StartsWith("2 days", row.Subtitle);
        Assert.Empty((await Run<LeaveTakenByTypeTool>(db, new { year = 2026 }, "u-nina")).Items);
        Assert.Empty((await Run<LeaveTakenByTypeTool>(db, new { year = 2026, person = "Fay" })).Items);
    }

    // ---- list_projects / headcount ----

    [Fact]
    public async Task ListProjects_and_Headcount_cover_my_departments_and_nothing_with_none()
    {
        using var db = await WorldAsync();

        var projects = await Run<ListProjectsTool>(db, new { });
        Assert.Equal(["Payroll Automation"], projects.Items.Select(i => i.Title).ToList());
        Assert.Empty((await Run<ListProjectsTool>(db, new { }, "u-nina")).Items);

        var headcount = await Run<HeadcountByDepartmentTool>(db, new { });
        var row = Assert.Single(headcount.Items);
        Assert.Equal("Engineering", row.Title);
        Assert.Equal("3", row.Subtitle); // Mia, Ann, Ben - not Fay, not Helen
        Assert.Empty((await Run<HeadcountByDepartmentTool>(db, new { }, "u-nina")).Items);
    }

    // ---- the leave's own department, and the caller as a person filter ----

    [Fact]
    public async Task LeaveTakenByType_counts_only_leave_filed_under_my_departments_for_a_manager_with_or_without_person()
    {
        using var db = await WorldAsync();
        await Leave(db, "L1", "ann", 1, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));      // 2 days, in reach
        await Leave(db, "L2", "ann", null, new DateTime(2026, 12, 14), new DateTime(2026, 12, 14)); // department-less
        await Leave(db, "L3", "ann", 2, new DateTime(2026, 12, 15), new DateTime(2026, 12, 15));    // filed under another department

        var everyone = await Run<LeaveTakenByTypeTool>(db, new { year = 2026 });
        Assert.StartsWith("2 days", Assert.Single(everyone.Items).Subtitle);

        var ann = await Run<LeaveTakenByTypeTool>(db, new { year = 2026, person = "Ann" });
        Assert.StartsWith("2 days", Assert.Single(ann.Items).Subtitle);
    }

    [Fact]
    public async Task LeaveTakenByType_for_hr_still_counts_every_leave_of_people_in_reach()
    {
        using var db = await WorldAsync();
        db.UserDepartments.Add(new UserDepartment { UserId = "u-hr", DepartmentId = 1 });
        await Leave(db, "L1", "ann", 1, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));
        await Leave(db, "L2", "ann", null, new DateTime(2026, 12, 14), new DateTime(2026, 12, 14));
        await Leave(db, "L3", "ann", 2, new DateTime(2026, 12, 15), new DateTime(2026, 12, 15));
        var tool = AssistantTestHost.Create(db).GetServices<IAssistantTool>().OfType<LeaveTakenByTypeTool>().Single();

        var all = await tool.RunAsync(new AssistantCaller("u-hr", "p-hr", Now, AssistantRole.Hr),
            JsonSerializer.SerializeToElement(new { year = 2026 }), CancellationToken.None);
        Assert.StartsWith("4 days", Assert.Single(all.Items).Subtitle);
        var ann = await tool.RunAsync(new AssistantCaller("u-hr", "p-hr", Now, AssistantRole.Hr),
            JsonSerializer.SerializeToElement(new { year = 2026, person = "Ann" }), CancellationToken.None);
        Assert.StartsWith("4 days", Assert.Single(ann.Items).Subtitle);
    }

    [Fact]
    public async Task The_aggregate_tools_total_me_in_and_accept_me_as_the_person()
    {
        using var db = await WorldAsync();
        await Leave(db, "L-mia", "mia", 1, new DateTime(2026, 12, 7), new DateTime(2026, 12, 8));   // 2 days
        await Leave(db, "L-ann", "ann", 1, new DateTime(2026, 12, 9), new DateTime(2026, 12, 9));   // 1 day
        await Sheet(db, "T-mia", "mia", 1, 2);
        await Sheet(db, "T-ann", "ann", 1, 5);

        var leaveAll = await Run<LeaveTakenByTypeTool>(db, new { year = 2026 });
        Assert.StartsWith("3 days", Assert.Single(leaveAll.Items).Subtitle);
        var leaveMe = await Run<LeaveTakenByTypeTool>(db, new { year = 2026, person = "Mia" });
        Assert.StartsWith("2 days", Assert.Single(leaveMe.Items).Subtitle);

        var hoursAll = await Run<ProjectHoursTool>(db, new { project = "Payroll", from = "2026-12-01", to = "2026-12-31" });
        Assert.Equal(["Ann Eng", "Mia Manager"], hoursAll.Items.Select(i => i.Title).Order().ToList());
        var hoursMe = await Run<ProjectHoursTool>(db, new { project = "Payroll", person = "Mia", from = "2026-12-01", to = "2026-12-31" });
        var me = Assert.Single(hoursMe.Items);
        Assert.Equal("Mia Manager", me.Title);
        Assert.Contains("2 hours", me.Subtitle);

        // The per-person history and timesheet tools still leave the caller out.
        Assert.Empty((await Run<PersonLeaveHistoryTool>(db, new { person = "Mia" })).Items);
        Assert.Empty((await Run<PersonTimesheetsTool>(db, new { person = "Mia" })).Items);
    }
}
