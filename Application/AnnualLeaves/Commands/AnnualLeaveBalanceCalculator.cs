using Domain;
using Domain.Services;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.AnnualLeaves.Commands;

/// <summary>
/// Database-aware orchestrator around <see cref="LeaveCalculationService"/>.
/// This class loads inputs from the DbContext (holidays, leave-year configuration,
/// prior approved leaves) and delegates every pure calculation to the domain service.
/// New business rules belong in the service, not here.
///
/// A leave year's budget is its allowance plus the unused days carried in from the
/// year before (<see cref="LeaveCalculationService.CarryIntoLeaveYear"/>), capped by
/// the balance type's <c>MaxCarryoverDays</c>. Nothing about the carry is stored: it
/// is recomputed from approved leave on every check and read.
/// </summary>
internal static class AnnualLeaveBalanceCalculator
{
    /// <summary>
    /// Returns a human-readable error message when the requested leave would exceed
    /// the employee's remaining balance, or <c>null</c> when the balance is sufficient
    /// (or the check does not apply). Never throws for the business rule.
    ///
    /// Days a request takes in one leave year are days that year no longer carries
    /// into the next, so a later year whose approved leave was relying on that
    /// carry-in is checked too: an approval that would leave it overspent is refused.
    /// </summary>
    /// <param name="alsoApproved">
    /// Leave approved earlier in the same unit of work and not yet saved — the
    /// database cannot see it, so it is counted here. The leave-type sweep passes
    /// what it has approved so far; without it, one employee's several pending
    /// requests each passed on their own and together overspent the balance.
    /// </param>
    public static async Task<string?> CheckSufficientBalanceAsync(
        AppDbContext context,
        EmployeeProfile employeeProfile,
        AnnualLeave annualLeave,
        string? excludeLeaveId,
        CancellationToken cancellationToken,
        IReadOnlyCollection<AnnualLeave>? alsoApproved = null)
    {
        if (!await AffectsBalanceAsync(context, annualLeave.LeaveTypeId, cancellationToken))
            return null;

        // Entitlement of 0 means it has not been configured yet — skip the check.
        if (employeeProfile.AnnualLeaveEntitlement <= 0)
            return null;

        var covered = LeaveCalculationService.GetCoveredLeaveYears(
            annualLeave.StartDate, annualLeave.EndDate,
            await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken)).ToList();

        var ledger = await PooledLedger.LoadAsync(
            context, [employeeProfile], fromYear: covered[0], toYear: covered[^1],
            excludeLeaveId, alsoApproved, cancellationToken);
        if (ledger is null)
            return null;

        var holidays = await LeaveYearQueries.GetHolidaySetAsync(
            context, annualLeave.StartDate, annualLeave.EndDate, cancellationToken);
        var requested = covered.ToDictionary(
            key => key,
            key => LeaveCalculationService.CalculateChargeableDaysInLeaveYear(
                annualLeave.StartDate, annualLeave.EndDate, annualLeave.Duration,
                key, ledger.StartMonth, holidays));

        var usedWithout = ledger.UsedFor(employeeProfile);
        decimal UsedWith(int year) => usedWithout(year) + requested.GetValueOrDefault(year);

        var lastYear = Math.Max(covered[^1], ledger.LastYearWithLeave(employeeProfile));
        for (var year = covered[0]; year <= lastYear; year++)
        {
            var budget = ledger.EntitlementFor(employeeProfile, year)
                + ledger.CarryInto(employeeProfile, year, UsedWith);

            var requestedDays = requested.GetValueOrDefault(year);
            if (requestedDays > 0)
            {
                var remainingBalance = LeaveCalculationService.CalculateRemainingBalance(budget, usedWithout(year));
                if (remainingBalance < requestedDays)
                    return InsufficientMessage(year, ledger.StartMonth, remainingBalance);
                continue;
            }

            // A year the request does not touch: only its carry-in can have moved.
            var after = budget - usedWithout(year);
            if (after >= 0)
                continue;
            var before = ledger.EntitlementFor(employeeProfile, year)
                + ledger.CarryInto(employeeProfile, year, usedWithout) - usedWithout(year);
            if (after < before)
            {
                var (lyStart, lyEnd) = LeaveCalculationService.GetLeaveYearBounds(year, ledger.StartMonth);
                return $"Insufficient leave balance: approved leave in the leave year {lyStart:dd MMM yyyy} – {lyEnd:dd MMM yyyy} " +
                    "relies on the unused days this request would take, and they would no longer carry over.";
            }
        }

        return null;
    }

    private static string InsufficientMessage(int leaveYearKey, int startMonth, decimal remainingBalance)
    {
        var (lyStart, lyEnd) = LeaveCalculationService.GetLeaveYearBounds(leaveYearKey, startMonth);
        return $"Insufficient leave balance for the leave year {lyStart:dd MMM yyyy} – {lyEnd:dd MMM yyyy}. " +
            $"Remaining balance: {remainingBalance} day(s).";
    }

    /// <summary>
    /// Marks the employee's ledger as changed by an approval being saved now, so a
    /// second approval for the same person that read the ledger before this one
    /// commits is refused at its own save (<see cref="EmployeeProfile.LedgerVersion"/>
    /// is a concurrency token). Call it once the approval's checks have passed, on
    /// the tracked profile, before the save that writes the approval.
    /// </summary>
    public static void ClaimLedger(EmployeeProfile employeeProfile) => employeeProfile.LedgerVersion++;

    public static async Task SyncCurrentYearBalanceAsync(
        AppDbContext context,
        EmployeeProfile employeeProfile,
        CancellationToken cancellationToken,
        DateTime? nowUtc = null)
    {
        var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken);
        var currentLeaveYearKey = LeaveCalculationService.GetLeaveYearKey(nowUtc ?? DateTime.UtcNow, startMonth);

        var ledger = await PooledLedger.LoadAsync(
            context, [employeeProfile], currentLeaveYearKey, currentLeaveYearKey,
            excludeLeaveId: null, alsoApproved: null, cancellationToken);
        if (ledger is null)
        {
            // No balance type at all: nothing is spent from the entitlement.
            employeeProfile.LeaveBalance = EntitlementForLeaveYear(
                employeeProfile, currentLeaveYearKey, startMonth,
                await ProRatesFirstYearAsync(context, cancellationToken));
            return;
        }

        employeeProfile.LeaveBalance = LeaveCalculationService.CalculateRemainingBalance(
            ledger.BudgetFor(employeeProfile, currentLeaveYearKey),
            ledger.UsedFor(employeeProfile)(currentLeaveYearKey));
    }

    /// <summary>
    /// What one employee may take in one leave year from its own allowance: the
    /// stored entitlement, or — when the balance type pro-rates the first year — that
    /// entitlement scaled to the months they were here for. The stored figure is never
    /// changed; a leave year the start date does not fall in gets it whole. Excludes
    /// any carry-in; <see cref="PooledLedger.BudgetFor"/> adds it.
    /// </summary>
    public static decimal EntitlementForLeaveYear(
        EmployeeProfile employeeProfile, int leaveYearKey, int startMonth, bool proRateFirstYear)
    {
        if (!proRateFirstYear)
            return employeeProfile.AnnualLeaveEntitlement;
        return LeaveCalculationService.ProRateFirstYearEntitlement(
            employeeProfile.AnnualLeaveEntitlement, employeeProfile.EmploymentStartDate, leaveYearKey, startMonth);
    }

    /// <summary>
    /// The switch on the type the pooled balance is a budget for. There is one such
    /// type in practice; any of them asking is enough, since a second one is not a
    /// configuration the validator lets an admin express deliberately.
    /// </summary>
    public static async Task<bool> ProRatesFirstYearAsync(AppDbContext context, CancellationToken cancellationToken)
        => await context.LeaveTypes
            .AsNoTracking()
            .AnyAsync(lt => lt.AffectsBalance && lt.ProRateFirstYear, cancellationToken);

    // ── DB helpers ─────────────────────────────────────────────────────────────

    private static async Task<bool> AffectsBalanceAsync(
        AppDbContext context, int? leaveTypeId, CancellationToken cancellationToken)
    {
        if (!leaveTypeId.HasValue)
            return false;
        return await context.LeaveTypes
            .AsNoTracking()
            .AnyAsync(lt => lt.Id == leaveTypeId.Value && lt.AffectsBalance, cancellationToken);
    }
}

/// <summary>
/// Approved pooled leave for a set of employees, charged per leave year, plus the
/// configuration a budget is worked out from — enough to answer "what may this
/// person take in year Y", carry-in included, for any year from
/// <see cref="LeaveCalculationService.FirstLeaveYearCarriedFrom"/> onwards.
/// </summary>
internal sealed class PooledLedger
{
    private readonly Dictionary<string, Dictionary<int, decimal>> _usedByEmployee;
    private readonly bool _proRateFirstYear;
    private readonly int? _carryoverCap;

    public int StartMonth { get; }

    private PooledLedger(
        int startMonth, bool proRateFirstYear, int? carryoverCap,
        Dictionary<string, Dictionary<int, decimal>> usedByEmployee)
    {
        StartMonth = startMonth;
        _proRateFirstYear = proRateFirstYear;
        _carryoverCap = carryoverCap;
        _usedByEmployee = usedByEmployee;
    }

    /// <summary>
    /// Loads every approved pooled leave the employees have from the earlier of
    /// <paramref name="fromYear"/> and the first carried year onwards — later years
    /// included, so a caller can see what a change would do to them. Null when no
    /// leave type affects the balance.
    /// </summary>
    public static async Task<PooledLedger?> LoadAsync(
        AppDbContext context,
        IReadOnlyCollection<EmployeeProfile> profiles,
        int fromYear,
        int toYear,
        string? excludeLeaveId,
        IReadOnlyCollection<AnnualLeave>? alsoApproved,
        CancellationToken cancellationToken)
    {
        var balanceTypes = await context.LeaveTypes
            .AsNoTracking()
            .Where(lt => lt.AffectsBalance)
            .Select(lt => new { lt.Id, lt.ProRateFirstYear, lt.MaxCarryoverDays })
            .ToListAsync(cancellationToken);
        if (balanceTypes.Count == 0)
            return null;

        var balanceTypeIds = balanceTypes.Select(t => t.Id).ToList();
        var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken);
        var firstYear = Math.Min(fromYear, LeaveCalculationService.FirstLeaveYearCarriedFrom);
        var (rangeStart, _) = LeaveCalculationService.GetLeaveYearBounds(firstYear, startMonth);

        List<string> employeeIds = profiles.Select(p => p.UserId).Distinct().ToList();
        var leaves = await context.AnnualLeaves
            .AsNoTracking()
            .Where(l =>
                employeeIds.Contains(l.EmployeeId)
                && l.Status == AnnualLeaveStatus.Approved
                && l.EndDate >= rangeStart
                && l.LeaveTypeId.HasValue
                && balanceTypeIds.Contains(l.LeaveTypeId.Value)
                && (excludeLeaveId == null || l.Id != excludeLeaveId))
            .ToListAsync(cancellationToken);

        if (alsoApproved is not null)
        {
            leaves.AddRange(alsoApproved.Where(l =>
                employeeIds.Contains(l.EmployeeId)
                && l.EndDate >= rangeStart
                && l.LeaveTypeId.HasValue
                && balanceTypeIds.Contains(l.LeaveTypeId.Value)
                && l.Id != excludeLeaveId
                && leaves.All(saved => saved.Id != l.Id)));
        }

        var lastDay = leaves.Count == 0
            ? LeaveCalculationService.GetLeaveYearBounds(toYear, startMonth).End
            : leaves.Max(l => l.EndDate);
        var holidays = await LeaveYearQueries.GetHolidaySetAsync(context, rangeStart, lastDay, cancellationToken);

        var used = new Dictionary<string, Dictionary<int, decimal>>();
        foreach (var leave in leaves)
        {
            var perYear = used.TryGetValue(leave.EmployeeId, out var existing)
                ? existing
                : used[leave.EmployeeId] = new Dictionary<int, decimal>();
            foreach (var key in LeaveCalculationService.GetCoveredLeaveYears(leave.StartDate, leave.EndDate, startMonth))
            {
                perYear[key] = perYear.GetValueOrDefault(key)
                    + LeaveCalculationService.CalculateChargeableDaysInLeaveYear(
                        leave.StartDate, leave.EndDate, leave.Duration, key, startMonth, holidays);
            }
        }

        return new PooledLedger(
            startMonth,
            balanceTypes.Any(t => t.ProRateFirstYear),
            // One balance type in practice (see ProRatesFirstYearAsync); the first one's cap.
            balanceTypes.OrderBy(t => t.Id).First().MaxCarryoverDays,
            used);
    }

    public Func<int, decimal> UsedFor(EmployeeProfile profile)
    {
        var perYear = _usedByEmployee.GetValueOrDefault(profile.UserId);
        return year => perYear?.GetValueOrDefault(year) ?? 0m;
    }

    /// <summary>The latest leave year any loaded leave of theirs is charged to.</summary>
    public int LastYearWithLeave(EmployeeProfile profile)
        => _usedByEmployee.TryGetValue(profile.UserId, out var perYear) && perYear.Count > 0
            ? perYear.Keys.Max()
            : int.MinValue;

    /// <summary>The year's own allowance, pro-rated for a first year; no carry-in.</summary>
    public decimal EntitlementFor(EmployeeProfile profile, int year)
        => AnnualLeaveBalanceCalculator.EntitlementForLeaveYear(profile, year, StartMonth, _proRateFirstYear);

    /// <summary>Days carried into <paramref name="year"/>, given what each year used.</summary>
    public decimal CarryInto(EmployeeProfile profile, int year, Func<int, decimal> usedIn)
        => LeaveCalculationService.CarryIntoLeaveYear(
            year, _carryoverCap, y => AllowanceBeforeCarry(profile, y), usedIn);

    public decimal CarryInto(EmployeeProfile profile, int year) => CarryInto(profile, year, UsedFor(profile));

    /// <summary>Allowance plus carry-in: what the year lets them take in all.</summary>
    public decimal BudgetFor(EmployeeProfile profile, int year) => EntitlementFor(profile, year) + CarryInto(profile, year);

    /// <summary>
    /// A year's allowance as it feeds the carry chain: nothing for a year that ended
    /// before they joined, so a hire never carries days from a year they were not
    /// here for. (With the first year pro-rated that is already 0; without it the
    /// joining year itself is full, as it always has been.)
    /// </summary>
    private decimal AllowanceBeforeCarry(EmployeeProfile profile, int year)
    {
        if (profile.EmploymentStartDate is { } start)
        {
            var (_, lyEnd) = LeaveCalculationService.GetLeaveYearBounds(year, StartMonth);
            if (start.ToDateTime(TimeOnly.MinValue) > lyEnd)
                return 0m;
        }
        return EntitlementFor(profile, year);
    }
}
