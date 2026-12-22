using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Domain;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// Active employees and managers per department in the caller's reach, with a total.
/// Administrators are not counted, as on the team lists. Claude-mode only.
/// </summary>
public sealed class HeadcountByDepartmentTool(AppDbContext context) : IAssistantTool
{
    public const string ToolName = "headcount_by_department";

    private const string NoArgumentsSchema = """{"type":"object","properties":{}}""";

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "How many active employees and managers there are in each of the caller's departments, and the total. Administrators and deactivated accounts are not counted.",
        NoArgumentsSchema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        if (departments.Count == 0)
            return ToolSupport.Answer(ToolName, "You have no departments assigned, so there is no headcount to show.");

        var names = await context.Departments.AsNoTracking()
            .Where(d => departments.Contains(d.Id))
            .Select(d => new { d.Id, d.Name })
            .ToListAsync(ct);

        var perProfile = await context.EmployeeProfiles
            .AsNoTracking()
            .Where(ep => ep.DepartmentId != null && departments.Contains(ep.DepartmentId.Value))
            .Where(ep => ep.User != null && ep.User.IsActive
                         && !ep.User.UserRoles.Any(ur => ur.Role != null && AppRoles.Administrators.Contains(ur.Role.Name!)))
            .Select(ep => ep.DepartmentId!.Value)
            .ToListAsync(ct);

        var counts = perProfile.GroupBy(d => d).ToDictionary(g => g.Key, g => g.Count());
        var rows = names
            .Select(d => new { d.Name, Count = counts.GetValueOrDefault(d.Id) })
            .OrderByDescending(r => r.Count).ThenBy(r => r.Name, StringComparer.CurrentCulture)
            .ToList();
        var total = rows.Sum(r => r.Count);

        return new AssistantAnswer(ToolName,
            $"{total} active {(total == 1 ? "person" : "people")} across {rows.Count} department{(rows.Count == 1 ? "" : "s")}{ToolSupport.More(rows.Count)}",
            rows.Take(ToolSupport.MaxItems).Select(r => new AssistantItem(r.Name, $"{r.Count}", null)).ToList(),
            []);
    }
}
