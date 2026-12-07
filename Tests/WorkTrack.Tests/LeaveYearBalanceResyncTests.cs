using Application.AnnualLeaves.Support;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// <c>LeaveYearBalanceResync</c>: when the leave year turns, every stored
/// <c>LeaveBalance</c> is rewritten for the new year — carry-in included — so the
/// low-balance reminder and HR's "balances to watch" stop reading last year's
/// remainder. Within a year it does nothing.
/// </summary>
public class LeaveYearBalanceResyncTests
{
    private static readonly DateTime NewYearsDay2027 = new(2027, 1, 1, 0, 30, 0, DateTimeKind.Utc);

    private static async Task<EmployeeProfile> SeedAsync(AppDbContext db, int? cap)
    {
        db.LeaveTypes.Add(new LeaveType
        {
            Id = 1, Name = "Annual Leave", IsActive = true,
            AffectsBalance = true, DefaultAllowance = 20, MaxCarryoverDays = cap,
        });
        // 18 of 20 taken in 2026: the stored balance says 2 on 31 December.
        var profile = new EmployeeProfile { Id = "p-u1", UserId = "u1", AnnualLeaveEntitlement = 20, LeaveBalance = 2 };
        db.EmployeeProfiles.Add(profile);
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "l1", EmployeeId = "u1", EmployeeProfileId = "p-u1", LeaveTypeId = 1,
            Status = AnnualLeaveStatus.Approved,
            // Mon 5 Oct – Wed 28 Oct 2026: 18 business days.
            StartDate = new DateTime(2026, 10, 5), EndDate = new DateTime(2026, 10, 28),
        });
        await db.SaveChangesAsync();
        return profile;
    }

    [Fact]
    public async Task The_new_year_rewrites_the_stored_balance_with_the_carry()
    {
        using var db = TestDb.Create();
        var profile = await SeedAsync(db, cap: 5);

        var year = await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(db, lastSyncedLeaveYear: 2026, NewYearsDay2027, CancellationToken.None);

        Assert.Equal(2027, year);
        Assert.Equal(22m, profile.LeaveBalance); // 20 + the 2 unused, under the 5-day cap
    }

    [Fact]
    public async Task Startup_with_nothing_recorded_syncs()
    {
        using var db = TestDb.Create();
        var profile = await SeedAsync(db, cap: 0);

        await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(db, lastSyncedLeaveYear: null, NewYearsDay2027, CancellationToken.None);

        Assert.Equal(20m, profile.LeaveBalance);
    }

    [Fact]
    public async Task Within_the_same_leave_year_it_writes_nothing()
    {
        using var db = TestDb.Create();
        var profile = await SeedAsync(db, cap: 5);
        profile.LeaveBalance = 99; // a figure only a sync would correct
        await db.SaveChangesAsync();

        var year = await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(db, lastSyncedLeaveYear: 2027, NewYearsDay2027, CancellationToken.None);

        Assert.Equal(2027, year);
        Assert.Equal(99m, profile.LeaveBalance);
    }

    [Fact]
    public async Task The_leave_year_start_month_decides_when_the_year_turns()
    {
        using var db = TestDb.Create();
        var profile = await SeedAsync(db, cap: 5);
        db.AppSettings.Add(new AppSettings { LeaveYearStartMonth = 4 });
        await db.SaveChangesAsync();

        // 1 January 2027 is still leave year 2026 when leave years start in April.
        var year = await LeaveYearBalanceResync.RunIfNewLeaveYearAsync(db, lastSyncedLeaveYear: 2026, NewYearsDay2027, CancellationToken.None);

        Assert.Equal(2026, year);
        Assert.Equal(2m, profile.LeaveBalance);
    }
}
