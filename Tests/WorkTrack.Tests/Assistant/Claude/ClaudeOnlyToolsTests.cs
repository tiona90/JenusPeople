using System.Text.Json;
using Application.Assistant;
using Application.Assistant.Claude;
using Application.Assistant.Tools;
using Domain;
using Microsoft.Extensions.DependencyInjection;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant.Claude;

public class ClaudeOnlyToolsTests
{
    private const string Hr = "u-hr";
    private const string Secret = "TOPSECRETTEXT";
    private static readonly DateTime Now = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Dec14 = new(2026, 12, 14);

    // HR reaches departments 1 and 2; department 3 (Fay) is out of reach.
    private static async Task<AppDbContext> WorldAsync(bool hrHasDepartments = true)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, TimeZoneId = "UTC", WorkingHoursStart = "09:00", WorkingHoursEnd = "17:00", WorkingDays = "mon-fri", LeaveYearStartMonth = 1 });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Support", Code = "SUP" },
            new Department { Id = 3, Name = "Finance", Code = "FIN" });
        db.Roles.Add(new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() });
        db.UserRoles.Add(new UserRole { UserId = Hr, RoleId = "r-hr" });
        db.Users.Add(new User { Id = Hr, UserName = Hr, DisplayName = "Helen HR", IsActive = true, DateOfBirth = new DateOnly(1980, 12, 24) });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null, EmploymentStartDate = new DateOnly(2020, 12, 24) });
        if (hrHasDepartments)
        {
            db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = 1 });
            db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = 2 });
        }

        Person(db, "ana", "Ana Álvarez", 1, new DateOnly(1990, 12, 25), new DateOnly(2021, 12, 28));
        Person(db, "bob", "Bob Brown", 1, new DateOnly(1985, 6, 1), new DateOnly(2026, 6, 1));
        Person(db, "cy", "Cy Cole", 2, null, null);
        Person(db, "fay", "Fay Far", 3, new DateOnly(1992, 12, 23), new DateOnly(2019, 12, 23));

        db.LeaveTypes.AddRange(new LeaveType { Id = 1, Name = "Annual Leave" }, new LeaveType { Id = 2, Name = "Sick Leave" });
        db.Projects.AddRange(
            new Project { Id = 1, Name = "Payroll Automation", Code = "PAY" },
            new Project { Id = 2, Name = "Support Desk", Code = "DSK" },
            new Project { Id = 3, Name = "Finance Close", Code = "FIN" },
            new Project { Id = 4, Name = "Old Thing", Code = "OLD", IsActive = false });
        db.ProjectDepartments.AddRange(
            new ProjectDepartment { ProjectId = 1, DepartmentId = 1 },
            new ProjectDepartment { ProjectId = 1, DepartmentId = 2 },
            new ProjectDepartment { ProjectId = 2, DepartmentId = 2 },
            new ProjectDepartment { ProjectId = 3, DepartmentId = 3 },
            new ProjectDepartment { ProjectId = 4, DepartmentId = 1 });
        await db.SaveChangesAsync();
        return db;
    }

    private static void Person(AppDbContext db, string key, string name, int dept, DateOnly? dob, DateOnly? start)
    {
        db.Users.Add(new User { Id = $"u-{key}", UserName = key, Email = key + "@t.local", DisplayName = name, IsActive = true, DateOfBirth = dob });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"p-{key}", UserId = $"u-{key}", DepartmentId = dept, EmploymentStartDate = start });
    }

    private static async Task Leave(AppDbContext db, string id, string key, int? dept, int typeId, AnnualLeaveStatus status,
        DateTime start, DateTime end)
    {
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = id, EmployeeId = $"u-{key}", EmployeeProfileId = $"p-{key}", DepartmentId = dept, LeaveTypeId = typeId,
            Status = status, StartDate = start, EndDate = end, Reason = Secret, CoverageNote = Secret,
        });
        await db.SaveChangesAsync();
    }

    private static async Task Sheet(AppDbContext db, string id, string key, TimesheetStatus status, int? dept,
        DateTime weekStart, decimal hours)
    {
        db.Timesheets.Add(new Timesheet
        {
            Id = id, EmployeeProfileId = $"p-{key}", DepartmentId = dept, Status = status,
            PeriodStart = weekStart, PeriodEnd = weekStart.AddDays(6),
        });
        db.TimesheetEntries.Add(new TimesheetEntry
        {
            Id = id + "-e", TimesheetId = id, ProjectId = 1, Date = weekStart, HoursWorked = hours, Notes = Secret,
        });
        await db.SaveChangesAsync();
    }

    private static Task<AssistantAnswer> Run<T>(AppDbContext db, object args) where T : IAssistantTool =>
        Run<T>(db, JsonSerializer.SerializeToElement(args));

    private static Task<AssistantAnswer> Run<T>(AppDbContext db, JsonElement args) where T : IAssistantTool
    {
        var sp = AssistantTestHost.Create(db);
        var tool = sp.GetServices<IAssistantTool>().OfType<T>().Single();
        return tool.RunAsync(new AssistantCaller(Hr, "p-hr", Now, AssistantRole.Hr), args, CancellationToken.None);
    }

    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement;

    private static string Serialised(AssistantAnswer a) => JsonSerializer.Serialize(a);

    // ---------- list_projects ----------

    [Fact]
    public async Task ListProjects_lists_active_projects_in_reach_with_the_callers_departments()
    {
        using var db = await WorldAsync();

        var a = await Run<ListProjectsTool>(db, new { });

        Assert.Equal(["Payroll Automation", "Support Desk"], a.Items.Select(i => i.Title).ToList());
        Assert.Equal("PAY · Engineering, Support", a.Items[0].Subtitle);
        Assert.DoesNotContain("Finance Close", Serialised(a));
        Assert.DoesNotContain("Old Thing", Serialised(a));
    }

    [Fact]
    public async Task ListProjects_search_filters_by_name_or_code()
    {
        using var db = await WorldAsync();

        Assert.Equal(["Support Desk"], (await Run<ListProjectsTool>(db, new { search = "dsk" })).Items.Select(i => i.Title));
        Assert.Equal(["Payroll Automation"], (await Run<ListProjectsTool>(db, new { search = "payroll" })).Items.Select(i => i.Title));
        var none = await Run<ListProjectsTool>(db, new { search = "finance" });
        Assert.Empty(none.Items);
    }

    [Fact]
    public async Task ListProjects_with_no_departments_returns_nothing()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var a = await Run<ListProjectsTool>(db, new { });
        Assert.Empty(a.Items);
    }

    [Fact]
    public async Task ListProjects_refuses_a_search_that_is_not_text()
    {
        using var db = await WorldAsync();
        var a = await Run<ListProjectsTool>(db, new { search = 5 });
        Assert.Equal("`search` must be text.", a.Text);
        Assert.Empty(a.Items);
    }

    // ---------- person_leave_history ----------

    [Fact]
    public async Task LeaveHistory_lists_every_status_for_the_year_and_never_free_text()
    {
        using var db = await WorldAsync();
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 4));
        await Leave(db, "l2", "ana", 1, 2, AnnualLeaveStatus.Rejected, new DateTime(2026, 5, 4), new DateTime(2026, 5, 4));
        await Leave(db, "l3", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2025, 3, 2), new DateTime(2025, 3, 4));

        var a = await Run<PersonLeaveHistoryTool>(db, new { person = "ana" });

        Assert.Equal("Ana Álvarez: 2 leave requests in 2026", a.Text);
        Assert.Equal("2 Mar 2026 – 4 Mar 2026 · 3 days · Approved", a.Items[0].Subtitle);
        Assert.Equal("Annual Leave", a.Items[0].Title);
        Assert.Equal("Rejected", a.Items[1].Subtitle!.Split(" · ").Last());
        Assert.DoesNotContain(Secret, Serialised(a));

        var prev = await Run<PersonLeaveHistoryTool>(db, new { person = "ana", year = 2025 });
        Assert.Single(prev.Items);
    }

    [Fact]
    public async Task LeaveHistory_unknown_and_out_of_reach_people_read_identically()
    {
        using var db = await WorldAsync();
        await Leave(db, "l1", "fay", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 4));

        var outside = await Run<PersonLeaveHistoryTool>(db, new { person = "Fay" });
        var unknown = await Run<PersonLeaveHistoryTool>(db, new { person = "Zed" });

        Assert.Equal("I couldn't find anyone called Fay in your departments.", outside.Text);
        Assert.Equal("I couldn't find anyone called Zed in your departments.", unknown.Text);
        Assert.Empty(outside.Items);
    }

    [Fact]
    public async Task LeaveHistory_two_departments_are_visible_and_ambiguity_asks_which()
    {
        using var db = await WorldAsync();
        Person(db, "ann", "Ana Another", 2, null, null);
        await db.SaveChangesAsync();
        await Leave(db, "l1", "cy", 2, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 2));

        var cy = await Run<PersonLeaveHistoryTool>(db, new { person = "Cy" });
        Assert.Single(cy.Items);

        var amb = await Run<PersonLeaveHistoryTool>(db, new { person = "an" });
        Assert.StartsWith("More than one person matches an", amb.Text);
        Assert.Equal(["Ana Álvarez", "Ana Another"], amb.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task LeaveHistory_empty_department_set_reads_as_not_found()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var a = await Run<PersonLeaveHistoryTool>(db, new { person = "ana" });
        Assert.Equal("I couldn't find anyone called ana in your departments.", a.Text);
    }

    [Fact]
    public async Task LeaveHistory_refuses_wrong_typed_arguments()
    {
        using var db = await WorldAsync();
        Assert.Equal("`person` must be text.", (await Run<PersonLeaveHistoryTool>(db, new { person = 7 })).Text);
        Assert.Equal("`year` must be a whole number.", (await Run<PersonLeaveHistoryTool>(db, new { person = "ana", year = "abc" })).Text);
        Assert.Equal("`year` must be a whole number.", (await Run<PersonLeaveHistoryTool>(db, Json("""{"person":"ana","year":"2026"}"""))).Text);
        Assert.Equal("`year` must be a whole number.", (await Run<PersonLeaveHistoryTool>(db, Json("""{"person":"ana","year":2026.5}"""))).Text);
    }

    // ---------- person_timesheets ----------

    [Fact]
    public async Task Timesheets_show_weeks_with_status_and_hours_but_not_drafts_or_notes()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, Dec14, 38m);
        await Sheet(db, "t2", "ana", TimesheetStatus.Draft, 1, Dec14.AddDays(-7), 12m);
        await Sheet(db, "t3", "ana", TimesheetStatus.Submitted, 1, Dec14.AddDays(-14), 40m);
        await Sheet(db, "t4", "bob", TimesheetStatus.Approved, 1, Dec14, 99m);

        var a = await Run<PersonTimesheetsTool>(db, new { person = "ana" });

        Assert.Equal(["Week of 30 Nov 2026", "Week of 14 Dec 2026"], a.Items.Select(i => i.Title).ToList());
        Assert.Equal("Submitted · 40 hours", a.Items[0].Subtitle);
        Assert.Equal("Approved · 38 hours", a.Items[1].Subtitle);
        Assert.Contains("78 hours", a.Text);
        Assert.DoesNotContain(Secret, Serialised(a));
    }

    [Fact]
    public async Task Timesheets_default_to_the_last_eight_weeks_and_accept_a_range()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, new DateTime(2026, 9, 7), 10m);
        await Sheet(db, "t2", "ana", TimesheetStatus.Approved, 1, Dec14, 20m);

        Assert.Single((await Run<PersonTimesheetsTool>(db, new { person = "ana" })).Items);
        Assert.Equal(2, (await Run<PersonTimesheetsTool>(db, new { person = "ana", from = "2026-09-01" })).Items.Count);
        Assert.StartsWith("Please give a valid date range",
            (await Run<PersonTimesheetsTool>(db, new { person = "ana", from = "2026-12-20", to = "2026-12-01" })).Text);
    }

    [Fact]
    public async Task Timesheets_unknown_and_out_of_reach_people_read_identically_and_empty_set_shows_nothing()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "fay", TimesheetStatus.Approved, 3, Dec14, 40m);

        var outside = await Run<PersonTimesheetsTool>(db, new { person = "Fay" });
        Assert.Equal("I couldn't find anyone called Fay in your departments.", outside.Text);
        Assert.Empty(outside.Items);

        using var none = await WorldAsync(hrHasDepartments: false);
        Assert.Equal("I couldn't find anyone called Ana in your departments.", (await Run<PersonTimesheetsTool>(none, new { person = "Ana" })).Text);
    }

    [Fact]
    public async Task Timesheets_refuse_wrong_typed_arguments()
    {
        using var db = await WorldAsync();
        Assert.Equal("`person` must be text.", (await Run<PersonTimesheetsTool>(db, new { person = 1 })).Text);
        Assert.StartsWith("Please give a valid date range", (await Run<PersonTimesheetsTool>(db, Json("""{"person":"ana","from":20261101}"""))).Text);
        Assert.StartsWith("Please give a valid date range", (await Run<PersonTimesheetsTool>(db, new { person = "ana", to = "tomorrow" })).Text);
    }

    // ---------- upcoming_birthdays_anniversaries ----------

    [Fact]
    public async Task Birthdays_and_anniversaries_in_the_window_without_year_or_age_for_birthdays()
    {
        using var db = await WorldAsync();

        var a = await Run<UpcomingBirthdaysAnniversariesTool>(db, new { days = 30 });

        // Ana: birthday 25 Dec, 5th anniversary 28 Dec. Bob: joined this year (no anniversary), birthday June.
        // Fay is out of reach, HR is an administrator and not listed.
        Assert.Equal(["Ana Álvarez", "Ana Álvarez"], a.Items.Select(i => i.Title).ToList());
        Assert.Equal("Birthday · 25 December", a.Items[0].Subtitle);
        Assert.Equal("Work anniversary · 28 December 2026 · 5 years", a.Items[1].Subtitle);
        var json = Serialised(a);
        Assert.DoesNotContain("1990", json);
        Assert.DoesNotContain("Fay", json);
        Assert.DoesNotContain("Helen", json);
        Assert.DoesNotContain("Bob", json);
    }

    [Fact]
    public async Task Birthday_window_crosses_the_new_year_and_has_a_default_and_bounds()
    {
        using var db = await WorldAsync();
        db.Users.Single(u => u.Id == "u-bob").DateOfBirth = new DateOnly(1985, 1, 5);
        await db.SaveChangesAsync();

        Assert.Contains(("Bob Brown", "Birthday · 5 January"),
            (await Run<UpcomingBirthdaysAnniversariesTool>(db, new { })).Items.Select(i => (i.Title, i.Subtitle!)));
        Assert.DoesNotContain("Bob", Serialised(await Run<UpcomingBirthdaysAnniversariesTool>(db, new { days = 3 })));
        Assert.Equal("Please give a number of days between 1 and 90.", (await Run<UpcomingBirthdaysAnniversariesTool>(db, new { days = 91 })).Text);
    }

    [Fact]
    public async Task Birthdays_empty_department_set_shows_nothing_and_days_must_be_a_number()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        Assert.Empty((await Run<UpcomingBirthdaysAnniversariesTool>(db, new { })).Items);

        using var db2 = await WorldAsync();
        Assert.Equal("`days` must be a whole number.", (await Run<UpcomingBirthdaysAnniversariesTool>(db2, new { days = "x" })).Text);
    }

    // ---------- headcount_by_department ----------

    [Fact]
    public async Task Headcount_counts_active_non_administrators_in_reach()
    {
        using var db = await WorldAsync();
        db.Users.Single(u => u.Id == "u-cy").IsActive = false;
        await db.SaveChangesAsync();

        var a = await Run<HeadcountByDepartmentTool>(db, new { });

        Assert.Equal("2 active people across 2 departments", a.Text);
        Assert.Equal([("Engineering", "2"), ("Support", "0")], a.Items.Select(i => (i.Title, i.Subtitle!)).ToList());
        Assert.DoesNotContain("Finance", Serialised(a));
    }

    [Fact]
    public async Task Headcount_with_two_departments_shows_both_and_none_when_the_set_is_empty()
    {
        using var db = await WorldAsync();
        var a = await Run<HeadcountByDepartmentTool>(db, new { });
        Assert.Equal("3 active people across 2 departments", a.Text);

        using var none = await WorldAsync(hrHasDepartments: false);
        Assert.Empty((await Run<HeadcountByDepartmentTool>(none, new { })).Items);
    }

    // ---------- leave_taken_by_type ----------

    [Fact]
    public async Task LeaveTaken_sums_only_approved_leave_by_type_for_the_year()
    {
        using var db = await WorldAsync();
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 4));
        await Leave(db, "l2", "cy", 2, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 4, 6), new DateTime(2026, 4, 7));
        await Leave(db, "l3", "ana", 1, 2, AnnualLeaveStatus.Approved, new DateTime(2026, 5, 4), new DateTime(2026, 5, 4));
        await Leave(db, "l4", "bob", 1, 1, AnnualLeaveStatus.Cancelled, new DateTime(2026, 6, 1), new DateTime(2026, 6, 5));
        await Leave(db, "l5", "bob", 1, 1, AnnualLeaveStatus.Rejected, new DateTime(2026, 7, 6), new DateTime(2026, 7, 10));
        await Leave(db, "l6", "bob", 1, 1, AnnualLeaveStatus.Pending, new DateTime(2026, 8, 3), new DateTime(2026, 8, 7));
        await Leave(db, "l7", "fay", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 6));
        await Leave(db, "l8", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2025, 3, 3), new DateTime(2025, 3, 7));

        var a = await Run<LeaveTakenByTypeTool>(db, new { });

        Assert.Equal("Approved leave for your departments in 2026: 6 days", a.Text);
        Assert.Equal([("Annual Leave", "5 days · 2 requests"), ("Sick Leave", "1 day · 1 request")],
            a.Items.Select(i => (i.Title, i.Subtitle!)).ToList());
        Assert.DoesNotContain(Secret, Serialised(a));
    }

    [Fact]
    public async Task LeaveTaken_filters_by_department_and_person_and_hides_out_of_reach_ones_identically()
    {
        using var db = await WorldAsync();
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 4));
        await Leave(db, "l2", "cy", 2, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 4, 6), new DateTime(2026, 4, 7));
        await Leave(db, "l3", "fay", 3, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 6));

        Assert.Equal("Approved leave for Support in 2026: 2 days",
            (await Run<LeaveTakenByTypeTool>(db, new { department = "Support" })).Text);
        Assert.Equal("Approved leave for Ana Álvarez in 2026: 3 days",
            (await Run<LeaveTakenByTypeTool>(db, new { person = "ana" })).Text);

        var outsideDept = await Run<LeaveTakenByTypeTool>(db, new { department = "Finance" });
        var unknownDept = await Run<LeaveTakenByTypeTool>(db, new { department = "Nowhere" });
        Assert.Equal("I couldn't find a department called Finance in your departments.", outsideDept.Text);
        Assert.Equal("I couldn't find a department called Nowhere in your departments.", unknownDept.Text);

        var outsidePerson = await Run<LeaveTakenByTypeTool>(db, new { person = "Fay" });
        Assert.Equal("I couldn't find anyone called Fay in your departments.", outsidePerson.Text);
        Assert.Empty(outsidePerson.Items);
    }

    [Fact]
    public async Task LeaveTaken_empty_department_set_returns_nothing_and_arguments_are_checked()
    {
        using var none = await WorldAsync(hrHasDepartments: false);
        await Leave(none, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 4));
        var a = await Run<LeaveTakenByTypeTool>(none, new { });
        Assert.Empty(a.Items);
        Assert.Equal("I couldn't find anyone called Ana in your departments.", (await Run<LeaveTakenByTypeTool>(none, new { person = "Ana" })).Text);

        using var db = await WorldAsync();
        Assert.Equal("`year` must be a whole number.", (await Run<LeaveTakenByTypeTool>(db, new { year = "abc" })).Text);
        Assert.Equal("`department` must be text.", (await Run<LeaveTakenByTypeTool>(db, new { department = 3 })).Text);
        Assert.Equal("`person` must be text.", (await Run<LeaveTakenByTypeTool>(db, new { person = true })).Text);
    }

    [Fact]
    public async Task LeaveTaken_uses_the_configured_leave_year_start_month()
    {
        using var db = await WorldAsync();
        db.AppSettings.Single().LeaveYearStartMonth = 4;
        await db.SaveChangesAsync();
        // Dec 2026 falls in the leave year that started April 2026.
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 5, 4), new DateTime(2026, 5, 4));
        await Leave(db, "l2", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 2, 2), new DateTime(2026, 2, 2));

        var a = await Run<LeaveTakenByTypeTool>(db, new { });

        Assert.Contains("1 day", a.Text);
        Assert.DoesNotContain("1 days", a.Text);
        Assert.Contains("April 2026", a.Text);
    }

    // ---------- review fixes ----------

    private static async Task Holiday(AppDbContext db, DateTime date)
    {
        db.AppSettings.Single().HolidayCountryCode = "CY";
        db.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = date.Year, Date = date, LocalName = "H", EnglishName = "H" });
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task Leave_days_exclude_public_holidays_in_both_tools()
    {
        using var db = await WorldAsync();
        await Holiday(db, new DateTime(2026, 12, 25)); // Friday
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 24), new DateTime(2026, 12, 28));

        // Thu 24, Fri 25 (holiday), Mon 28 = 2 working days.
        var history = await Run<PersonLeaveHistoryTool>(db, new { person = "ana" });
        Assert.Contains("· 2 days ·", history.Items[0].Subtitle);
        var byType = await Run<LeaveTakenByTypeTool>(db, new { });
        Assert.Equal("Approved leave for your departments in 2026: 2 days", byType.Text);
    }

    [Fact]
    public async Task A_leave_across_the_year_end_is_split_in_both_tools()
    {
        using var db = await WorldAsync();
        // Mon 28 Dec 2026 - Fri 8 Jan 2027: 4 working days in 2026 (28-31), 6 in 2027 (1, 4-8).
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 12, 28), new DateTime(2027, 1, 8));

        Assert.Equal("Approved leave for your departments in 2026: 4 days", (await Run<LeaveTakenByTypeTool>(db, new { })).Text);
        Assert.Equal("Approved leave for your departments in 2027: 6 days", (await Run<LeaveTakenByTypeTool>(db, new { year = 2027 })).Text);
        Assert.Contains("· 4 days ·", (await Run<PersonLeaveHistoryTool>(db, new { person = "ana" })).Items[0].Subtitle);
        Assert.Contains("· 6 days ·", (await Run<PersonLeaveHistoryTool>(db, new { person = "ana", year = 2027 })).Items[0].Subtitle);
    }

    [Fact]
    public async Task An_administrators_own_department_less_leave_is_not_in_the_totals()
    {
        using var db = await WorldAsync();
        await Leave(db, "l1", "hr", null, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 6));
        await Leave(db, "l2", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 2));

        Assert.Equal("Approved leave for your departments in 2026: 1 day", (await Run<LeaveTakenByTypeTool>(db, new { })).Text);
    }

    [Fact]
    public async Task An_exact_full_name_wins_over_a_longer_match_and_the_which_one_list_is_capped()
    {
        using var db = await WorldAsync();
        Person(db, "anaa", "Ana Álvarez Jr", 2, null, null);
        await db.SaveChangesAsync();
        await Leave(db, "l1", "ana", 1, 1, AnnualLeaveStatus.Approved, new DateTime(2026, 3, 2), new DateTime(2026, 3, 2));

        var exact = await Run<PersonLeaveHistoryTool>(db, new { person = "ana alvarez" });
        Assert.Equal("Ana Álvarez: 1 leave request in 2026", exact.Text);

        for (var i = 0; i < 30; i++) Person(db, $"sam{i}", $"Sam {i:00}", 1, null, null);
        await db.SaveChangesAsync();
        var many = await Run<PersonLeaveHistoryTool>(db, new { person = "sam" });
        Assert.Equal(25, many.Items.Count);
        Assert.Contains("5 more", many.Text);
    }
}
