using Application.Assistant;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class BalanceIntentTests
{
    private const string Hr = "u-hr";
    private static readonly DateTime Now = new(2026, 12, 22, 10, 0, 0, DateTimeKind.Utc);

    private static async Task<AppDbContext> WorldAsync(bool hrHasDepartments = true)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, TimeZoneId = "UTC", LeaveYearStartMonth = 1 });
        db.Departments.AddRange(
            new Department { Id = 1, Name = "Engineering", Code = "ENG" },
            new Department { Id = 2, Name = "Sales", Code = "SAL" });
        db.Roles.Add(new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() });
        db.UserRoles.Add(new UserRole { UserId = Hr, RoleId = "r-hr" });

        void Person(string id, string name, int? dept, int entitlement, decimal balance)
        {
            db.Users.Add(new User { Id = id, UserName = id, Email = id + "@t.local", DisplayName = name });
            db.EmployeeProfiles.Add(new EmployeeProfile
            {
                Id = "p-" + id, UserId = id, DepartmentId = dept,
                AnnualLeaveEntitlement = entitlement, LeaveBalance = balance,
            });
        }

        Person(Hr, "Helen HR", null, 20, 1);                       // HR's own: never listed
        Person("u-1", "María Ioannou", 1, 20, 12.5m);
        Person("u-2", "Nikos Alpha", 1, 20, 1);
        Person("u-3", "Nikos Beta", 1, 20, 20);
        Person("u-4", "Dora Sales", 2, 20, 1);                      // not HR's department
        if (hrHasDepartments) db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = 1 });
        await db.SaveChangesAsync();
        return db;
    }

    private static Task<AssistantAnswer> Ask(AppDbContext db, string message) =>
        AssistantTestHost.AskAsync(AssistantTestHost.Create(db), Hr, message, Now);

    private static void AddPerson(AppDbContext db, string id, string name)
    {
        db.Users.Add(new User { Id = id, UserName = id, Email = id + "@t.local", DisplayName = name });
        db.EmployeeProfiles.Add(new EmployeeProfile
        {
            Id = "p-" + id, UserId = id, DepartmentId = 1, AnnualLeaveEntitlement = 20, LeaveBalance = 10,
        });
    }

    [Fact]
    public async Task Exact_name_match_wins_over_the_plural_fallback()
    {
        using var db = await WorldAsync();
        AddPerson(db, "u-5", "Andreas X");
        AddPerson(db, "u-6", "Andrea Y");
        await db.SaveChangesAsync();

        var answer = await Ask(db, "Andreas balance");

        Assert.Equal(["Andreas X"], answer.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Plural_fallback_finds_a_name_typed_without_its_apostrophe()
    {
        using var db = await WorldAsync();
        AddPerson(db, "u-7", "Elena Z");
        await db.SaveChangesAsync();

        var answer = await Ask(db, "elenas balance");

        Assert.Equal(["Elena Z"], answer.Items.Select(i => i.Title).ToList());
    }

    [Fact]
    public async Task Low_balances_lists_the_callers_departments_and_never_hrs_own_profile()
    {
        using var db = await WorldAsync();
        // December: past half the year, so Nikos Beta (0 of 20 used) is "unused" as well.
        var answer = await Ask(db, "whose leave balance is low");

        Assert.Equal("low-balances", answer.Intent);
        Assert.Equal(["Nikos Alpha", "Nikos Beta"], answer.Items.Select(i => i.Title).ToList());
        Assert.Equal("1 of 20 days left", answer.Items[0].Subtitle);
        Assert.Equal("only 0 of 20 days used", answer.Items[1].Subtitle);
        Assert.All(answer.Items, i => Assert.Null(i.Link));
    }

    [Fact]
    public async Task Low_balances_says_so_when_nobody_is_flagged()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var answer = await Ask(db, "whose leave balance is low");
        Assert.Empty(answer.Items);
        Assert.Equal("Nobody's leave balance needs a word right now.", answer.Text);
    }

    [Fact]
    public async Task Person_balance_finds_an_accented_name_and_formats_decimals_plainly()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "how many days does maria have left");

        Assert.Equal("person-balance", answer.Intent);
        Assert.Equal("María Ioannou has 12.5 days left.", answer.Text);
        var item = Assert.Single(answer.Items);
        Assert.Equal("María Ioannou", item.Title);
        Assert.Equal("12.5 of 20 days left", item.Subtitle);
    }

    [Fact]
    public async Task Person_balance_lists_every_match()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "how many days does nikos have left");
        Assert.Equal("I found 2 people called nikos:", answer.Text);
        Assert.Equal(2, answer.Items.Count);
    }

    [Fact]
    public async Task Person_balance_accepts_a_name_the_matcher_stripped_an_s_from()
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, "nikos balance");
        Assert.Equal(2, answer.Items.Count);
        Assert.StartsWith("I found 2 people called", answer.Text);
    }

    [Theory]
    [InlineData("how many days does zoe have left")]
    [InlineData("how many days does dora have left")]
    public async Task Person_balance_not_found_outside_the_callers_departments(string message)
    {
        using var db = await WorldAsync();
        var answer = await Ask(db, message);
        Assert.Empty(answer.Items);
        Assert.StartsWith("I couldn't find anyone called ", answer.Text);
        Assert.EndsWith(" in your departments.", answer.Text);
    }

    [Fact]
    public async Task Person_balance_with_no_departments_finds_nobody()
    {
        using var db = await WorldAsync(hrHasDepartments: false);
        var answer = await Ask(db, "how many days does maria have left");
        Assert.Empty(answer.Items);
        Assert.StartsWith("I couldn't find anyone", answer.Text);
    }
}
