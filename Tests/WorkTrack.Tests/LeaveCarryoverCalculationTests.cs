using Domain.Services;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// <c>LeaveCalculationService.CarryIntoLeaveYear</c>: unused pooled days pass into
/// the next leave year, capped by the balance type's <c>MaxCarryoverDays</c>
/// (null = no cap, 0 = nothing), chained year on year, from 2026 onwards only.
/// </summary>
public class LeaveCarryoverCalculationTests
{
    private static decimal Carry(int year, int? cap, Dictionary<int, decimal> used, decimal allowance = 23m) =>
        LeaveCalculationService.CarryIntoLeaveYear(
            year, cap, _ => allowance, y => used.GetValueOrDefault(y));

    [Fact]
    public void Unused_days_carry_up_to_the_cap()
    {
        Assert.Equal(5m, Carry(2027, cap: 5, new() { [2026] = 10m }));
    }

    [Fact]
    public void Fewer_unused_days_than_the_cap_carry_whole()
    {
        Assert.Equal(3m, Carry(2027, cap: 5, new() { [2026] = 20m }));
    }

    [Fact]
    public void A_null_cap_carries_everything()
    {
        Assert.Equal(13m, Carry(2027, cap: null, new() { [2026] = 10m }));
    }

    [Fact]
    public void A_zero_cap_carries_nothing()
    {
        Assert.Equal(0m, Carry(2027, cap: 0, new() { [2026] = 0m }));
    }

    [Fact]
    public void Years_before_2026_carry_nothing()
    {
        Assert.Equal(0m, Carry(2026, cap: null, new() { [2025] = 0m }));
    }

    [Fact]
    public void Carry_chains_and_the_cap_bounds_the_whole_closing_balance()
    {
        // 2026: 23 unused → 23 carry (no cap). 2027: 23 + 23 − 6 = 40 → 40.
        Assert.Equal(40m, Carry(2028, cap: null, new() { [2027] = 6m }));
        // Capped at 10: 2027 closes at 10 + 23 − 6 = 27, of which 10 carry.
        Assert.Equal(10m, Carry(2028, cap: 10, new() { [2027] = 6m }));
    }

    [Fact]
    public void An_overspent_year_carries_nothing_rather_than_a_debt()
    {
        Assert.Equal(0m, Carry(2027, cap: null, new() { [2026] = 30m }));
    }

    [Fact]
    public void A_half_day_carries_as_a_half()
    {
        Assert.Equal(2.5m, Carry(2027, cap: null, new() { [2026] = 20.5m }));
    }
}
