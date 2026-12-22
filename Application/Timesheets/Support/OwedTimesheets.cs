using Application.Attendance.Support;
using Domain;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Timesheets.Support;

/// <summary>One person who has not submitted the week's timesheet. No <see cref="Statuses"/> = not started.</summary>
public sealed record OwedTimesheet(
    string ProfileId,
    string UserId,
    string DisplayName,
    string? Email,
    string? DepartmentName,
    IReadOnlyList<TimesheetStatus> Statuses);

/// <summary>
/// Who still owes the timesheet for a week: active Employees and Managers (never
/// an administrator) who had joined by the end of it and have no Submitted,
/// Approved or Resubmitted sheet for it. Shared by the late-submissions reminder
/// and the HR assistant.
/// </summary>
public static class OwedTimesheets
{
    // departmentIds == null means everyone; otherwise only profiles in the set
    // (an empty set is nobody, never everyone).
    public static async Task<List<OwedTimesheet>> LoadAsync(
        AppDbContext context, DateOnly weekStart, IReadOnlyCollection<int>? departmentIds, CancellationToken ct)
    {
        var weekEnd = weekStart.AddDays(6);
        var weekStartUtc = weekStart.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        var query = AttendanceDay.ExcludeAdmins(context.EmployeeProfiles)
            .Where(p => p.User != null && p.User.IsActive)
            .Where(p => p.EmploymentStartDate == null || p.EmploymentStartDate <= weekEnd);

        if (departmentIds is not null)
        {
            var ids = departmentIds.ToList();
            query = query.Where(p => p.DepartmentId != null && ids.Contains(p.DepartmentId.Value));
        }

        var people = await query
            .Select(p => new
            {
                ProfileId = p.Id,
                p.UserId,
                Name = p.User!.DisplayName,
                p.User.Email,
                DepartmentName = p.Department != null ? p.Department.Name : null,
            })
            .ToListAsync(ct);

        if (people.Count == 0) return [];

        var profileIds = people.Select(p => p.ProfileId).ToList();
        var statusByProfileId = (await context.Timesheets
            .Where(t => profileIds.Contains(t.EmployeeProfileId)
                        && t.PeriodStart >= weekStartUtc && t.PeriodStart < weekStartUtc.AddDays(1))
            .Select(t => new { t.EmployeeProfileId, t.Status })
            .ToListAsync(ct))
            .GroupBy(t => t.EmployeeProfileId)
            .ToDictionary(g => g.Key, g => g.Select(t => t.Status).ToList());

        return people
            .Select(p => new
            {
                Person = p,
                Statuses = statusByProfileId.TryGetValue(p.ProfileId, out var s) ? s : new List<TimesheetStatus>(),
            })
            .Where(x => !x.Statuses.Any(s => s is TimesheetStatus.Submitted or TimesheetStatus.Approved or TimesheetStatus.Resubmitted))
            .Select(x => new OwedTimesheet(x.Person.ProfileId, x.Person.UserId, x.Person.Name ?? string.Empty,
                x.Person.Email, x.Person.DepartmentName, x.Statuses))
            .ToList();
    }
}
