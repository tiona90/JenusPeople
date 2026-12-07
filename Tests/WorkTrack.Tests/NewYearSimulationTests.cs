using Application.AnnualLeaves.Support;
using Application.EmployeeProfiles.DTOs;
using Application.EmployeeProfiles.Queries;
using Domain;
using Persistence;
using Xunit;
using Xunit.Abstractions;

namespace WorkTrack.Tests;

/// <summary>
/// 31 December 2026 to 1 January 2027, end to end through the real profile query and
/// the real re-sync, with the clock passed in. Allowance 22, carryover cap 5, 13 days
/// approved in October 2026 (9 unused), and 5 days approved for February 2027.
/// </summary>
public class NewYearSimulationTests(ITestOutputHelper output)
{
    private static readonly DateTime NewYearsEve = new(2026, 12, 31, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime JustAfterMidnight = new(2027, 1, 1, 0, 5, 0, DateTimeKind.Utc);
    private static readonly DateTime AfterTheHourlyCheck = new(2027, 1, 1, 1, 5, 0, DateTimeKind.Utc);

    private static async Task<EmployeeProfileDto> ReadAsync(AppDbContext db, DateTime now) =>
        Assert.Single(await new GetEmployeeProfileList.Handler(db).Handle(
            new GetEmployeeProfileList.Query { IsAdmin = true, NowUtc = now }, CancellationToken.None));

    private void Show(string moment, EmployeeProfileDto p) =>
        output.WriteLine($"{moment,-34} this year {p.CurrentYearEntitlement,5}  (carried in {p.CarriedOverDays,3})  " +
                         $"next year {p.NextYearEntitlement,5}  stored balance {p.LeaveBalance,5}");

    [Fact]
    public async Task Simulate_new_years_day()
    {
        using var db = TestDb.Create();
        db.LeaveTypes.Add(new LeaveType
        {
            Id = 1, Name = "Annual Leave", IsActive = true,
            AffectsBalance = true, DefaultAllowance = 22, MaxCarryoverDays = 5,
        });
        db.Users.Add(new User { Id = "u1", UserName = "u1@example.com", Email = "u1@example.com", DisplayName = "Test Employee" });
        db.EmployeeProfiles.Add(new EmployeeProfile
        {
            Id = "p1", UserId = "u1", AnnualLeaveEntitlement = 22, LeaveBalance = 9,
            EmploymentStartDate = new DateOnly(2021, 2, 25),
        });
        void Approved(string id, string start, string end) => db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = id, EmployeeId = "u1", EmployeeProfileId = "p1", LeaveTypeId = 1, Status = AnnualLeaveStatus.Approved,
            StartDate = DateTime.Parse(start), EndDate = DateTime.Parse(end),
        });
        Approved("oct-2026", "2026-10-05", "2026-10-21"); // 13 working days
        Approved("feb-2027", "2027-02-01", "2027-02-05"); // 5 working days
        await db.SaveChangesAsync();

        var before = await ReadAsync(db, NewYearsEve);
        Show("31 Dec 2026, noon", before);
        Assert.Equal(22m, before.CurrentYearEntitlement);
        Assert.Equal(0m, before.CarriedOverDays);
        Assert.Equal(27m, before.NextYearEntitlement); // 22 + 5 of the 9 unused
        Assert.Equal(9m, before.LeaveBalance);         // 22 - 13

        var midnight = await ReadAsync(db, JustAfterMidnight);
        Show("1 Jan 2027, 00:05 (not re-synced)", midnight);
        Assert.Equal(27m, midnight.CurrentYearEntitlement); // what the pages quote, immediately
        Assert.Equal(5m, midnight.CarriedOverDays);
        Assert.Equal(9m, midnight.LeaveBalance);            // the stored figure is still last year's

        var synced = await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(db, 2026, AfterTheHourlyCheck, CancellationToken.None);
        Assert.Equal(2027, synced);
        var after = await ReadAsync(db, AfterTheHourlyCheck);
        Show("1 Jan 2027, 01:05 (re-synced)", after);
        Assert.Equal(22m, after.LeaveBalance);              // 27 - 5 (February)
        Assert.Equal(27m, after.CurrentYearEntitlement);
    }
}
