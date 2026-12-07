using Application.AnnualLeaves.Commands;
using Domain;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// Carryover is enforced, not previewed: a leave year's budget is its allowance plus
/// the unused days of the year before (from 2026 on), capped by the balance type's
/// <c>MaxCarryoverDays</c>; and an approval in an earlier year may not take away a
/// carry-in that approved leave in a later year already spends.
/// </summary>
public class LeaveCarryoverEnforcementTests
{
    private const int AnnualLeaveTypeId = 1;
    private const string Emp = "u1";

    private static void Seed(AppDbContext db, int? cap)
    {
        db.LeaveTypes.Add(new LeaveType
        {
            Id = AnnualLeaveTypeId, Name = "Annual Leave", IsActive = true,
            AffectsBalance = true, DefaultAllowance = 20, MaxCarryoverDays = cap,
        });
    }

    private static EmployeeProfile Profile(DateOnly? start = null) => new()
    {
        Id = "p-u1", UserId = Emp, AnnualLeaveEntitlement = 20, LeaveBalance = 20, EmploymentStartDate = start,
    };

    private static AnnualLeave Leave(string start, string end, AnnualLeaveStatus status = AnnualLeaveStatus.Approved) => new()
    {
        Id = Guid.NewGuid().ToString(), EmployeeId = Emp, EmployeeProfileId = "p-u1",
        LeaveTypeId = AnnualLeaveTypeId, Status = status,
        StartDate = DateTime.Parse(start), EndDate = DateTime.Parse(end),
    };

    private static Task<string?> Check(AppDbContext db, EmployeeProfile profile, AnnualLeave request) =>
        AnnualLeaveBalanceCalculator.CheckSufficientBalanceAsync(db, profile, request, excludeLeaveId: request.Id, CancellationToken.None);

    // 2026: Mon 2 – Fri 13 Nov is 10 business days, leaving 10 of 20 unused.
    private static AnnualLeave TenDaysIn2026() => Leave("2026-11-02", "2026-11-13");

    [Fact]
    public async Task Next_year_is_measured_against_its_allowance_plus_the_capped_carry()
    {
        using var db = TestDb.Create();
        Seed(db, cap: 5);
        db.AnnualLeaves.Add(TenDaysIn2026());
        await db.SaveChangesAsync();

        // Mon 1 Feb – Fri 26 Feb 2027 (20) + Mon 1 – Fri 5 Mar (5) = 25 = 20 + 5 carried.
        Assert.Null(await Check(db, Profile(), Leave("2027-02-01", "2027-03-05")));
        // One more day is past it.
        var error = await Check(db, Profile(), Leave("2027-02-01", "2027-03-08"));
        Assert.NotNull(error);
        Assert.Contains("Remaining balance: 25", error);
    }

    [Fact]
    public async Task A_zero_cap_carries_nothing()
    {
        using var db = TestDb.Create();
        Seed(db, cap: 0);
        db.AnnualLeaves.Add(TenDaysIn2026());
        await db.SaveChangesAsync();

        var error = await Check(db, Profile(), Leave("2027-02-01", "2027-03-01"));
        Assert.Contains("Remaining balance: 20", error);
    }

    [Fact]
    public async Task Leave_from_before_2026_carries_nothing()
    {
        using var db = TestDb.Create();
        Seed(db, cap: null);
        await db.SaveChangesAsync();

        // Nothing taken in 2025 — but 2026 is the first year that carries, so its
        // budget is 20, not 40.
        var error = await Check(db, Profile(), Leave("2026-03-02", "2026-03-30"));
        Assert.Contains("Remaining balance: 20", error);
    }

    [Fact]
    public async Task Somebody_who_joined_after_the_year_carries_nothing_from_it()
    {
        using var db = TestDb.Create();
        Seed(db, cap: null);
        await db.SaveChangesAsync();

        var error = await Check(db, Profile(new DateOnly(2027, 1, 4)), Leave("2027-02-01", "2027-03-01"));
        Assert.Contains("Remaining balance: 20", error);
    }

    [Fact]
    public async Task An_approval_that_would_strand_later_approved_leave_is_refused()
    {
        using var db = TestDb.Create();
        Seed(db, cap: null);
        db.AnnualLeaves.Add(TenDaysIn2026());
        // 25 days in 2027 relies on 5 of the 10 carried.
        db.AnnualLeaves.Add(Leave("2027-02-01", "2027-03-05"));
        await db.SaveChangesAsync();

        // Taking 6 more 2026 days leaves only 4 to carry: 2027 would be overspent.
        var error = await Check(db, Profile(), Leave("2026-12-01", "2026-12-08"));
        Assert.NotNull(error);
        Assert.Contains("would no longer carry over", error);

        // Five more leaves exactly enough.
        Assert.Null(await Check(db, Profile(), Leave("2026-12-01", "2026-12-07")));
    }

    [Fact]
    public async Task The_stored_balance_includes_the_carry()
    {
        using var db = TestDb.Create();
        Seed(db, cap: null);
        var profile = Profile();
        db.EmployeeProfiles.Add(profile);
        await db.SaveChangesAsync();

        await AnnualLeaveBalanceCalculator.SyncCurrentYearBalanceAsync(db, profile, CancellationToken.None);

        // The current year is whatever year the suite runs in; with nothing taken,
        // every year from 2026 closed at full, so the carry is 20 per year since.
        var year = DateTime.UtcNow.Year;
        Assert.Equal(20m + 20m * Math.Max(0, year - 2026), profile.LeaveBalance);
    }
}
