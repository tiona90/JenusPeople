using System.Text.Json;
using Application.Assistant;
using Application.Assistant.Claude;
using Application.Assistant.Tools;
using Domain;
using Microsoft.Extensions.DependencyInjection;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant.Claude;

public class ProjectHoursToolTests
{
    private const string Hr = "u-hr";
    private static readonly DateTime Now = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Dec10 = new(2026, 12, 10, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<AppDbContext> WorldAsync(bool hrHasDepartments = true)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, TimeZoneId = "UTC", WorkingHoursStart = "09:00", WorkingHoursEnd = "17:00", WorkingDays = "mon-fri" });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Support", Code = "SUP" });
        db.Roles.Add(new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() });
        db.UserRoles.Add(new UserRole { UserId = Hr, RoleId = "r-hr" });
        db.Users.Add(new User { Id = Hr, UserName = Hr, DisplayName = "Helen HR", IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null });
        if (hrHasDepartments) db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = 1 });

        Person(db, "ana", "Ana Álvarez", 1);
        Person(db, "bob", "Bob Brown", 1);
        Person(db, "far", "Fay Far", 2);

        db.Projects.AddRange(
            new Project { Id = 1, Name = "Payroll Automation", Code = "PAY" },
            new Project { Id = 2, Name = "Secret Support", Code = "SEC" },
            new Project { Id = 3, Name = "Payroll Audit", Code = "AUD" },
            new Project { Id = 4, Name = "Café Redesign", Code = "CAF" });
        db.ProjectDepartments.AddRange(
            new ProjectDepartment { ProjectId = 1, DepartmentId = 1 },
            new ProjectDepartment { ProjectId = 2, DepartmentId = 2 },
            new ProjectDepartment { ProjectId = 3, DepartmentId = 1 },
            new ProjectDepartment { ProjectId = 4, DepartmentId = 1 });
        await db.SaveChangesAsync();
        return db;
    }

    private static void Person(AppDbContext db, string key, string name, int dept)
    {
        db.Users.Add(new User { Id = $"u-{key}", UserName = key, Email = key + "@t.local", DisplayName = name, IsActive = true });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = $"p-{key}", UserId = $"u-{key}", DepartmentId = dept });
    }

    private static async Task Sheet(AppDbContext db, string id, string key, TimesheetStatus status, int? dept,
        int projectId, decimal hours, DateTime? date = null, string? notes = null)
    {
        db.Timesheets.Add(new Timesheet
        {
            Id = id, EmployeeProfileId = $"p-{key}", DepartmentId = dept, Status = status,
            PeriodStart = Dec10, PeriodEnd = Dec10.AddDays(6),
        });
        db.TimesheetEntries.Add(new TimesheetEntry
        {
            Id = id + "-e", TimesheetId = id, ProjectId = projectId, Date = date ?? Dec10, HoursWorked = hours, Notes = notes,
        });
        await db.SaveChangesAsync();
    }

    private static Task<AssistantAnswer> Run(AppDbContext db, object args, DateTime? now = null)
    {
        var sp = AssistantTestHost.Create(db);
        var tool = sp.GetServices<IAssistantTool>().OfType<ProjectHoursTool>().Single();
        var json = JsonSerializer.SerializeToElement(args);
        return tool.RunAsync(new AssistantCaller(Hr, "p-hr", now ?? Now, AssistantRole.Hr), json, CancellationToken.None);
    }

    [Fact]
    public async Task Totals_hours_for_the_project_in_the_callers_departments_by_person()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 20m);
        await Sheet(db, "t2", "bob", TimesheetStatus.Submitted, 1, 1, 17.5m);

        var a = await Run(db, new { project = "Payroll Automation" });

        Assert.Equal("Payroll Automation: 37.5 hours in December 2026", a.Text);
        Assert.Equal(["Ana Álvarez", "Bob Brown"], a.Items.Select(i => i.Title).ToList());
        Assert.Equal("20 hours", a.Items[0].Subtitle);
        Assert.All(a.Items, i => Assert.Equal("/timesheets-management", i.Link));
    }

    [Theory]
    [InlineData("pay")]
    [InlineData("PAYROLL AUTOMATION")]
    [InlineData("cafe redesign")]
    [InlineData("CAFÉ")]
    public async Task Project_matches_by_code_and_by_name_case_and_accent_insensitive(string query)
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, query.StartsWith("ca", StringComparison.OrdinalIgnoreCase) ? 4 : 1, 8m);

        var a = await Run(db, new { project = query });

        Assert.Contains("8 hours", a.Text);
    }

    [Fact]
    public async Task Draft_sheets_are_not_counted()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Draft, 1, 1, 9m);
        await Sheet(db, "t2", "bob", TimesheetStatus.Approved, 1, 1, 4m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("Payroll Automation: 4 hours in December 2026", a.Text);
    }

    [Theory]
    [InlineData(TimesheetStatus.Submitted)]
    [InlineData(TimesheetStatus.Approved)]
    [InlineData(TimesheetStatus.Rejected)]
    [InlineData(TimesheetStatus.Resubmitted)]
    public async Task Submitted_Approved_Rejected_Resubmitted_are_counted(TimesheetStatus status)
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", status, 1, 1, 6m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("Payroll Automation: 6 hours in December 2026", a.Text);
    }

    [Fact]
    public async Task Sheets_outside_the_callers_departments_are_not_counted_but_department_less_sheets_are()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);
        await Sheet(db, "t2", "far", TimesheetStatus.Approved, 2, 1, 100m);
        await Sheet(db, "t3", "bob", TimesheetStatus.Approved, null, 1, 3m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("Payroll Automation: 8 hours in December 2026", a.Text);
        Assert.DoesNotContain(a.Items, i => i.Title == "Fay Far");
    }

    [Fact]
    public async Task A_project_assigned_to_none_of_the_callers_departments_reads_as_not_found()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "far", TimesheetStatus.Approved, 2, 2, 100m);

        var a = await Run(db, new { project = "Secret Support" });

        Assert.Equal("I couldn't find a project called Secret Support in your departments.", a.Text);
        Assert.Empty(a.Items);
    }

    [Fact]
    public async Task An_unknown_project_reads_as_not_found()
    {
        using var db = await WorldAsync();

        var a = await Run(db, new { project = "Nope" });

        Assert.Equal("I couldn't find a project called Nope in your departments.", a.Text);
    }

    [Fact]
    public async Task Ambiguous_project_name_asks_which_one()
    {
        using var db = await WorldAsync();

        var a = await Run(db, new { project = "Payroll" });

        Assert.StartsWith("More than one project matches Payroll", a.Text);
        Assert.Equal(["Payroll Audit", "Payroll Automation"], a.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Person_filter_limits_to_that_person_and_a_person_outside_scope_reads_as_not_found()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);
        await Sheet(db, "t2", "bob", TimesheetStatus.Approved, 1, 1, 3m);

        var one = await Run(db, new { project = "PAY", person = "ana" });
        Assert.Equal("Payroll Automation: 5 hours in December 2026", one.Text);
        Assert.Single(one.Items);

        var outside = await Run(db, new { project = "PAY", person = "Fay" });
        Assert.Equal("I couldn't find anyone called Fay in your departments.", outside.Text);
    }

    [Fact]
    public async Task HR_with_no_departments_gets_not_found_for_a_departmental_project()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, null, 1, 5m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("I couldn't find a project called PAY in your departments.", a.Text);
    }

    [Fact]
    public async Task Date_range_rules()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m, date: new DateTime(2026, 11, 20));
        await Sheet(db, "t2", "bob", TimesheetStatus.Approved, 1, 1, 2m);

        foreach (var bad in new object[]
        {
            new { project = "PAY", from = "2026-12-20", to = "2026-12-01" },
            new { project = "PAY", from = "yesterday" },
            new { project = "PAY", from = "2025-01-01", to = "2026-12-31" },
        })
        {
            var r = await Run(db, bad);
            Assert.StartsWith("Please give a valid date range", r.Text);
            Assert.Empty(r.Items);
        }

        // Default: December only (from NowUtc), so the November hours are excluded.
        Assert.Equal("Payroll Automation: 2 hours in December 2026", (await Run(db, new { project = "PAY" })).Text);

        var nov = await Run(db, new { project = "PAY", from = "2026-11-01", to = "2026-11-30" });
        Assert.Equal("Payroll Automation: 5 hours in November 2026", nov.Text);

        // Only `from`: the other end is that month's last day.
        var oneSided = await Run(db, new { project = "PAY", from = "2026-11-15" });
        Assert.Equal("Payroll Automation: 5 hours between 15 Nov 2026 and 30 Nov 2026", oneSided.Text);
    }

    [Fact]
    public async Task No_hours_in_a_reachable_project_says_so()
    {
        using var db = await WorldAsync();

        var a = await Run(db, new { project = "PAY", from = "2026-12-01", to = "2026-12-15" });

        Assert.Equal("No hours logged on Payroll Automation between 1 Dec 2026 and 15 Dec 2026.", a.Text);
    }

    [Fact]
    public async Task Output_never_carries_entry_notes()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m, notes: "TOPSECRETNOTE");

        var a = await Run(db, new { project = "PAY" });

        Assert.DoesNotContain("TOPSECRETNOTE", JsonSerializer.Serialize(a));
    }

    [Fact]
    public async Task Two_people_with_the_same_display_name_are_two_rows()
    {
        using var db = await WorldAsync();
        Person(db, "ana2", "Ana Álvarez", 1);
        await db.SaveChangesAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);
        await Sheet(db, "t2", "ana2", TimesheetStatus.Approved, 1, 1, 7m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("Payroll Automation: 12 hours in December 2026", a.Text);
        Assert.Equal(2, a.Items.Count);
        Assert.Equal(["7 hours", "5 hours"], a.Items.Select(i => i.Subtitle).ToList());
    }

    [Fact]
    public async Task A_person_argument_that_is_not_text_is_refused_not_ignored()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);
        await Sheet(db, "t2", "bob", TimesheetStatus.Approved, 1, 1, 3m);

        var a = await Run(db, new { project = "PAY", person = 123 });

        Assert.Equal("`person` must be text.", a.Text);
        Assert.Empty(a.Items);
    }

    [Fact]
    public async Task A_null_person_or_dates_still_mean_absent()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);

        var a = await Run(db, JsonDocument.Parse("""{"project":"PAY","person":null,"from":null,"to":null}""").RootElement);

        Assert.Equal("Payroll Automation: 5 hours in December 2026", a.Text);
    }

    [Theory]
    [InlineData("from")]
    [InlineData("to")]
    public async Task A_date_argument_that_is_not_text_is_refused(string name)
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m);

        var args = JsonDocument.Parse("{\"project\":\"PAY\",\"" + name + "\":20261101}").RootElement;
        var a = await Run(db, args);

        Assert.StartsWith("Please give a valid date range", a.Text);
    }

    [Fact]
    public async Task The_to_date_is_inclusive_and_the_day_after_is_not()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m, date: new DateTime(2026, 12, 15));
        await Sheet(db, "t2", "bob", TimesheetStatus.Approved, 1, 1, 9m, date: new DateTime(2026, 12, 16));

        var a = await Run(db, new { project = "PAY", from = "2026-12-01", to = "2026-12-15" });

        Assert.Equal("Payroll Automation: 5 hours between 1 Dec 2026 and 15 Dec 2026", a.Text);
    }

    [Fact]
    public async Task The_default_month_is_read_in_the_orgs_zone_not_utc()
    {
        using var db = await WorldAsync();
        db.AppSettings.Single().TimeZoneId = "Asia/Nicosia";
        await db.SaveChangesAsync();
        await Sheet(db, "t1", "ana", TimesheetStatus.Approved, 1, 1, 5m, date: new DateTime(2027, 1, 4));

        var a = await Run(db, new { project = "PAY" }, new DateTime(2026, 12, 31, 23, 30, 0, DateTimeKind.Utc));

        Assert.Equal("Payroll Automation: 5 hours in January 2027", a.Text);
    }

    [Fact]
    public async Task The_callers_own_sheet_filed_under_another_department_is_not_counted()
    {
        using var db = await WorldAsync();
        await Sheet(db, "t1", "hr", TimesheetStatus.Approved, 2, 1, 40m);
        await Sheet(db, "t2", "ana", TimesheetStatus.Approved, 1, 1, 5m);

        var a = await Run(db, new { project = "PAY" });

        Assert.Equal("Payroll Automation: 5 hours in December 2026", a.Text);
    }
}
