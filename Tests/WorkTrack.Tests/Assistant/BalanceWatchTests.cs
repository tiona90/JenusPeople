using Application.Assistant.Support;
using Application.EmployeeProfiles.DTOs;
using Xunit;

namespace WorkTrack.Tests.Assistant;

public class BalanceWatchTests
{
    private static readonly DateOnly Sep = new(2026, 9, 15);

    private static EmployeeProfileDto P(string name, decimal entitlement, decimal balance, int? dept = 1) => new()
    {
        Id = name, UserId = name, DisplayName = name, DepartmentId = dept,
        CurrentYearEntitlement = entitlement, LeaveBalance = balance,
    };

    [Fact]
    public void Two_days_or_fewer_is_low_and_two_and_a_half_is_not()
    {
        var rows = BalanceWatch.Build([P("a", 20, 2), P("b", 20, 2.5m)], new DateOnly(2026, 5, 1), 1);
        var row = Assert.Single(rows);
        Assert.Equal("a", row.Profile.Id);
        Assert.Equal("low", row.Flag);
    }

    [Fact]
    public void Barely_used_is_flagged_only_once_half_the_leave_year_has_gone()
    {
        var late = Assert.Single(BalanceWatch.Build([P("a", 20, 17)], Sep, 1));
        Assert.Equal("unused", late.Flag);
        Assert.Empty(BalanceWatch.Build([P("a", 20, 17)], new DateOnly(2026, 5, 1), 1));
    }

    [Fact]
    public void People_outside_a_department_or_with_no_entitlement_are_skipped()
    {
        Assert.Empty(BalanceWatch.Build([P("a", 20, 1, dept: null), P("b", 0, 0)], Sep, 1));
    }

    [Fact]
    public void Low_comes_first_by_balance_ascending_then_unused_by_balance_descending()
    {
        var rows = BalanceWatch.Build(
            [P("u1", 20, 16), P("l2", 20, 2), P("u2", 20, 18), P("l1", 20, 1)], Sep, 1);
        Assert.Equal(["l1", "l2", "u2", "u1"], rows.Select(r => r.Profile.Id).ToList());
    }

    [Fact]
    public void Leave_year_follows_the_configured_start_month()
    {
        // Start month 4 on 31 March: the year began 2025-04-01, so it is all but over.
        Assert.Single(BalanceWatch.Build([P("a", 20, 17)], new DateOnly(2026, 3, 31), 4));
        // Start month 1: the same date is a quarter in.
        Assert.Empty(BalanceWatch.Build([P("a", 20, 17)], new DateOnly(2026, 3, 31), 1));
    }
}
