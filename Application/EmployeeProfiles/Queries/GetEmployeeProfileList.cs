using Application.AnnualLeaves.Commands;
using Application.EmployeeProfiles.DTOs;
using Application.Core;
using Domain.Services;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.EmployeeProfiles.Queries;

public class GetEmployeeProfileList
{
    public class Query : IRequest<List<EmployeeProfileDto>>
    {
        public string RequestingUserId { get; set; } = string.Empty;
        public bool IsAdmin { get; set; }
        public bool IsManager { get; set; }

        /// <summary>Test seam, left null by the controller: the instant "this leave year" is read at.</summary>
        public DateTime? NowUtc { get; set; }
    }

    public class Handler(AppDbContext context) : IRequestHandler<Query, List<EmployeeProfileDto>>
    {
        public async Task<List<EmployeeProfileDto>> Handle(Query request, CancellationToken cancellationToken)
        {
            IQueryable<Domain.EmployeeProfile> query = context.EmployeeProfiles
                .AsNoTracking()
                .Include(ep => ep.User);

            if (request.IsAdmin)
            {
                // System Administrator sees all profiles.
            }
            else if (request.IsManager)
            {
                var managerScope = await ManagerAccessScopeResolver.ResolveAsync(
                    context,
                    request.RequestingUserId,
                    cancellationToken);

                // Restrict to only employees in the manager's own department(s), plus
                // the caller's own row — always, whatever role they hold. The
                // administrator exclusion keeps administrators off other people's team
                // lists; ANDing it with the self clause instead would take an HR
                // Administrator's own profile away from them, and Dashboard, My Leave
                // and Apply Leave read this list for the signed-in person's
                // entitlement, so a missing row reads as an entitlement of zero.
                query = query.Where(ep =>
                    ep.UserId == request.RequestingUserId
                    || (((ep.DepartmentId != null && managerScope.ManagedDepartmentIds.Contains(ep.DepartmentId.Value))
                         || (ep.ManagerId != null && managerScope.ManagerProfileIds.Contains(ep.ManagerId)))
                        && (ep.User == null || !ep.User.UserRoles.Any(ur => ur.Role != null && AppRoles.Administrators.Contains(ur.Role.Name!)))));
            }
            else
            {
                // Employee sees only their own profile.
                query = query.Where(ep => ep.UserId == request.RequestingUserId);
            }

            var profiles = await query
                .OrderBy(ep => ep.UserId)
                .Select(ep => new
                {
                    Profile = ep,
                    DisplayName = ep.User != null
                        ? (ep.User.DisplayName ?? ep.User.UserName ?? ep.UserId)
                        : ep.UserId,
                })
                .ToListAsync(cancellationToken);

            // This year's figure is a projection over the start date, the balance
            // type's switch and last year's unused days, worked out here rather than
            // stored — see the DTO.
            var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken);
            var currentLeaveYearKey = LeaveCalculationService.GetLeaveYearKey(request.NowUtc ?? DateTime.UtcNow, startMonth);
            var proRateFirstYear = await AnnualLeaveBalanceCalculator.ProRatesFirstYearAsync(context, cancellationToken);
            var ledger = await PooledLedger.LoadAsync(
                context, profiles.Select(row => row.Profile).ToList(),
                currentLeaveYearKey, currentLeaveYearKey + 1,
                excludeLeaveId: null, alsoApproved: null, cancellationToken);

            return profiles
                .Select(row =>
                {
                    var own = AnnualLeaveBalanceCalculator.EntitlementForLeaveYear(
                        row.Profile, currentLeaveYearKey, startMonth, proRateFirstYear);
                    var carried = ledger?.CarryInto(row.Profile, currentLeaveYearKey) ?? 0m;
                    return new EmployeeProfileDto
                    {
                        Id = row.Profile.Id,
                        UserId = row.Profile.UserId,
                        DisplayName = row.DisplayName,
                        DepartmentId = row.Profile.DepartmentId,
                        ManagerId = row.Profile.ManagerId,
                        AnnualLeaveEntitlement = row.Profile.AnnualLeaveEntitlement,
                        CurrentYearEntitlement = own + carried,
                        CarriedOverDays = carried,
                        NextYearEntitlement = ledger?.BudgetFor(row.Profile, currentLeaveYearKey + 1)
                            ?? AnnualLeaveBalanceCalculator.EntitlementForLeaveYear(
                                row.Profile, currentLeaveYearKey + 1, startMonth, proRateFirstYear),
                        LeaveBalance = row.Profile.LeaveBalance,
                        JobTitle = row.Profile.JobTitle,
                        EmploymentStartDate = row.Profile.EmploymentStartDate,
                        CreatedAt = row.Profile.CreatedAt
                    };
                })
                .ToList();
        }
    }
}
