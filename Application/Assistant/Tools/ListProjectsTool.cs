using System.Text.Json;
using Application.Assistant.Claude;
using Application.Core;
using Domain.Interfaces;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Tools;

/// <summary>
/// Active projects assigned to the caller's departments. Claude-mode only; names,
/// codes and department names — nothing else.
/// </summary>
public sealed class ListProjectsTool(AppDbContext context) : IAssistantTool
{
    public const string ToolName = "list_projects";

    private const string Schema = """
        {"type":"object","properties":{
        "search":{"type":"string","description":"Only projects whose name or code contains this text (optional)"}
        }}
        """;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public ModelTool Definition { get; } = new(
        ToolName,
        "List the active projects assigned to the caller's departments, with their code and which of the caller's departments they are in. Optionally filtered by text in the name or code.",
        Schema);

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, JsonElement arguments, CancellationToken ct)
    {
        if (!ToolSupport.TryReadString(arguments, "search", out var search)) return ToolSupport.MustBeText(ToolName, "search");

        var scope = await ManagerAccessScopeResolver.ResolveAsync(context, caller.UserId, ct);
        var departments = scope.ManagedDepartmentIds;
        if (departments.Count == 0)
            return ToolSupport.Answer(ToolName, "No projects are assigned to your departments.");

        var rows = await context.ProjectDepartments
            .AsNoTracking()
            .Where(pd => departments.Contains(pd.DepartmentId) && pd.Project!.IsActive)
            .Select(pd => new { pd.Project!.Id, pd.Project.Name, pd.Project.Code, Department = pd.Department!.Name })
            .ToListAsync(ct);

        var wanted = search is null ? null : IntentMatcher.Normalise(search);
        var projects = rows
            .GroupBy(r => r.Id)
            .Select(g => new
            {
                g.First().Name,
                g.First().Code,
                Departments = g.Select(r => r.Department).OrderBy(d => d, StringComparer.CurrentCulture).ToList(),
            })
            .Where(p => wanted is null
                        || IntentMatcher.Normalise(p.Name).Contains(wanted)
                        || IntentMatcher.Normalise(p.Code).Contains(wanted))
            .OrderBy(p => p.Name, StringComparer.CurrentCulture)
            .ToList();

        if (projects.Count == 0)
            return ToolSupport.Answer(ToolName, search is null
                ? "No projects are assigned to your departments."
                : $"No projects matching {search} in your departments.");

        return new AssistantAnswer(ToolName,
            $"{projects.Count} active project{(projects.Count == 1 ? "" : "s")} in your departments{ToolSupport.More(projects.Count)}",
            projects.Take(ToolSupport.MaxItems)
                .Select(p => new AssistantItem(p.Name, $"{p.Code} · {string.Join(", ", p.Departments)}", null)).ToList(),
            []);
    }
}
