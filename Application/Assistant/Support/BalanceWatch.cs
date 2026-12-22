using System.Globalization;
using Application.EmployeeProfiles.DTOs;

namespace Application.Assistant.Support;

/// <param name="Flag"><c>"low"</c> (two days or fewer left) or <c>"unused"</c>.</param>
public sealed record BalanceWatchRow(EmployeeProfileDto Profile, decimal Entitlement, decimal Balance, string Flag);

/// <summary>
/// Server port of <c>buildBalanceWatch</c> in client/src/components/annual-leave/DashboardHome.tsx
/// (HR dashboard's "balances to watch"). Keep the two in step. Progress through the
/// leave year is measured in days.
/// </summary>
public static class BalanceWatch
{
    public static List<BalanceWatchRow> Build(IEnumerable<EmployeeProfileDto> profiles, DateOnly today, int leaveYearStartMonth)
    {
        var startMonth = Math.Clamp(leaveYearStartMonth, 1, 12);
        var yearStart = new DateOnly(today.Year, startMonth, 1);
        if (yearStart > today) yearStart = yearStart.AddYears(-1);
        var yearEnd = yearStart.AddYears(1);
        var progress = (double)(today.DayNumber - yearStart.DayNumber) / (yearEnd.DayNumber - yearStart.DayNumber);

        var rows = new List<BalanceWatchRow>();
        foreach (var p in profiles)
        {
            if (p.DepartmentId is null) continue;
            var entitlement = p.CurrentYearEntitlement;
            if (entitlement <= 0) continue;
            var balance = p.LeaveBalance;
            var used = entitlement - balance;
            if (balance <= 2) rows.Add(new BalanceWatchRow(p, entitlement, balance, "low"));
            else if (progress >= 0.5 && used / entitlement < 0.25m)
                rows.Add(new BalanceWatchRow(p, entitlement, balance, "unused"));
        }

        return rows
            .OrderBy(r => r.Flag == "low" ? 0 : 1)
            .ThenBy(r => r.Flag == "low" ? r.Balance : -r.Balance)
            .ToList();
    }

    /// <summary>Days as people say them: 12.5, 20 — never 12.50 or 20.00.</summary>
    public static string Days(decimal value) => value.ToString("0.##", CultureInfo.InvariantCulture);
}
