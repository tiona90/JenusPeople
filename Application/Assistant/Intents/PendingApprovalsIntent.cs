using System.Globalization;
using Application.AnnualLeaves.Commands;
using Application.AnnualLeaves.Queries;
using Application.Timesheets.Queries;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Assistant.Intents;

/// <summary>
/// What is waiting for the HR Administrator, as the HR dashboard's queue reads it:
/// leave at the HR stage (a manager-stage request is the manager's) and timesheets
/// no manager is available for, never the caller's own. For a Manager it is the
/// manager stage only: Pending leave on a type that asks the manager and the open
/// timesheets of their departments, never the HR stage and never their own.
/// </summary>
public sealed class PendingApprovalsIntent(AppDbContext context, ISender sender) : IAssistantIntent
{
    public IntentDefinition Definition => HrIntentDefinitions.PendingApprovals;

    public IReadOnlyList<AssistantRole> Roles => AssistantRoleSets.HrAndManager;

    public async Task<AssistantAnswer> RunAsync(AssistantCaller caller, string? argument, CancellationToken ct)
    {
        var leaves = await sender.Send(new GetAnnualLeaveList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            IsHrAdministrator = caller.IsHr,
            OpenOnly = true,
        }, ct);
        var timesheets = await sender.Send(new GetTimesheetList.Query
        {
            RequestingUserId = caller.UserId,
            IsManager = true,
            IsHrAdministrator = caller.IsHr,
            OpenOnly = true,
            NowUtc = caller.NowUtc,
        }, ct);

        var typeIds = leaves.Items.Where(l => l.LeaveTypeId.HasValue).Select(l => l.LeaveTypeId!.Value).Distinct().ToList();
        var types = typeIds.Count == 0
            ? new Dictionary<int, LeaveType>()
            : await context.LeaveTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);

        var rows = new List<(DateTime Since, AssistantItem Item)>();

        foreach (var l in leaves.Items)
        {
            if (l.EmployeeId == caller.UserId) continue;
            var status = Enum.Parse<AnnualLeaveStatus>(l.Status);
            LeaveType? type = null;
            if (l.LeaveTypeId.HasValue) types.TryGetValue(l.LeaveTypeId.Value, out type);
            // HR decides what is not the manager's; a Manager decides only the manager's stage
            // (Pending on a type that asks for the manager), never the HR stage.
            var withManager = ApprovalStageRule.IsWithManager(type, status);
            if (caller.IsHr ? withManager : !withManager) continue;

            rows.Add((l.CreatedAt, new AssistantItem(
                l.EmployeeName,
                string.Create(CultureInfo.InvariantCulture,
                    $"Leave · {l.StartDate:ddd d MMM}–{l.EndDate:ddd d MMM} · {l.TotalDays} {(l.TotalDays == 1 ? "day" : "days")}"),
                "/leave-management")));
        }

        foreach (var t in timesheets.Items)
        {
            // HR's queue leaves out what a manager is available to review. A Manager reviews every
            // open sheet in their departments (TimesheetReviewRule: the manager stage is theirs).
            if (caller.IsHr && t.AwaitingManager) continue;
            if (caller.ProfileId is not null && t.EmployeeId == caller.ProfileId) continue;

            rows.Add((t.SubmittedAt ?? t.CreatedAt, new AssistantItem(
                t.EmployeeName,
                string.Create(CultureInfo.InvariantCulture, $"Timesheet · week of {t.PeriodStart:d MMM}"),
                "/timesheets-management")));
        }

        var items = rows.OrderBy(r => r.Since).Select(r => r.Item).ToList();
        var text = items.Count == 0 ? "Nothing is waiting for you." : $"{items.Count} waiting for you";
        return new AssistantAnswer(Definition.Id, text, items, []);
    }
}
