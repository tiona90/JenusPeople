using Application.Core;
using Application.EmployeeProfiles.DTOs;
using Application.EmployeeProfiles.Queries;
using MediatR;
using Persistence;

namespace Application.Assistant.Support;

/// <summary>
/// The people a "team" answer may name. HR: every profile the department-scoped list
/// returns that has a department. A Manager: only profiles in the departments they
/// manage, and never themselves — the team lists on their dashboard and Team pages
/// leave the caller's own row out, and a direct report in another department is not
/// "your departments".
/// </summary>
internal static class TeamReach
{
    public static async Task<List<EmployeeProfileDto>> ProfilesAsync(
        AppDbContext context, ISender sender, AssistantCaller caller, CancellationToken ct)
    {
        var profiles = await sender.Send(new GetEmployeeProfileList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            NowUtc = caller.NowUtc,
        }, ct);

        if (caller.IsHr) return profiles.Where(p => p.DepartmentId is not null).ToList();

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        return profiles
            .Where(p => p.UserId != caller.UserId
                        && p.DepartmentId is not null
                        && scope.ManagedDepartmentIds.Contains(p.DepartmentId.Value))
            .ToList();
    }
}
