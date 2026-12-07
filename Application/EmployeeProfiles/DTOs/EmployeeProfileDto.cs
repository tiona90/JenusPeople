namespace Application.EmployeeProfiles.DTOs;

public class EmployeeProfileDto
{
    public string Id { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public int? DepartmentId { get; set; }
    public string? ManagerId { get; set; }
    public int AnnualLeaveEntitlement { get; set; }

    /// <summary>
    /// What this employee may take in the current leave year: the year's own
    /// allowance — <see cref="AnnualLeaveEntitlement"/>, or the scaled figure for
    /// somebody who joined during this leave year while the balance type pro-rates
    /// the first year — plus <see cref="CarriedOverDays"/>. Computed on every read,
    /// never stored. The employee-facing pages quote this; the year-end carryover
    /// preview keeps the stored one, next year being full.
    /// </summary>
    public decimal CurrentYearEntitlement { get; set; }

    /// <summary>
    /// Unused days carried in from last leave year, already inside
    /// <see cref="CurrentYearEntitlement"/>; capped by the balance type's
    /// <c>MaxCarryoverDays</c>. 0 before the first year that carries.
    /// </summary>
    public decimal CarriedOverDays { get; set; }

    /// <summary>
    /// Next leave year's allowance plus what this year's approved leave leaves to
    /// carry into it — what a request for next year is measured against today.
    /// </summary>
    public decimal NextYearEntitlement { get; set; }

    /// <summary>Decimal because a half day costs 0.5 of it. 22.5 of 23 is a balance.</summary>
    public decimal LeaveBalance { get; set; }
    public string? JobTitle { get; set; }

    /// <summary>
    /// Null for a System Administrator, and for any profile predating the column. Distinct from
    /// <see cref="CreatedAt"/>, which is when the row was written rather than when
    /// the person started.
    /// </summary>
    public DateOnly? EmploymentStartDate { get; set; }

    public DateTime CreatedAt { get; set; }
}
