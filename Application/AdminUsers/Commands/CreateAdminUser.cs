using Application.AdminUsers.DTOs;
using Application.AdminUsers.Support;
using Application.AnnualLeaves.Commands;
using Application.Core;
using Domain;
using Domain.Interfaces;
using Domain.Services;
using MediatR;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Persistence;

namespace Application.AdminUsers.Commands;

public class CreateAdminUser
{
    public class Command : IRequest<Result<AdminUserDto>>
    {
        public required AdminCreateUserDto User { get; set; }

        /// <summary>
        /// Who is creating the account, stamped onto the department rows written
        /// below — the same provenance <c>SetAdminUserDepartments</c> records, so an
        /// assignment made at hire is not left saying nobody granted it.
        /// </summary>
        public string RequestingUserId { get; set; } = string.Empty;
    }

    public class Handler(
        AppDbContext context,
        UserManager<User> userManager,
        IAccountEmailSender accountEmailSender,
        ILogger<Handler> logger) : IRequestHandler<Command, Result<AdminUserDto>>
    {
        public async Task<Result<AdminUserDto>> Handle(Command request, CancellationToken cancellationToken)
        {
            var email = request.User.Email.Trim();
            var displayName = request.User.DisplayName.Trim();

            // Shape and reference checks (department, manager, role names) are
            // CreateAdminUserValidator's job. What is left here is the one thing a
            // validator cannot settle without racing itself, plus whatever Identity
            // decides when it writes.
            if (await userManager.FindByEmailAsync(email) is not null)
            {
                return Result<AdminUserDto>.Conflict("Email is already registered.");
            }

            var selectedRoles = NormalizeRoles(request.User.Roles);
            if (selectedRoles.Count == 0)
            {
                selectedRoles.Add(AppRoles.Employee);
            }

            var user = new User
            {
                UserName = email,
                Email = email,
                DisplayName = displayName,
                PhoneNumber = string.IsNullOrWhiteSpace(request.User.PhoneNumber) ? null : request.User.PhoneNumber.Trim(),
                DateOfBirth = request.User.DateOfBirth,
                Gender = request.User.Gender,
                EmailConfirmed = true,
                CreatedAt = DateTime.UtcNow,
                CreatedById = string.IsNullOrWhiteSpace(request.RequestingUserId) ? null : request.RequestingUserId,
            };

            // No password on purpose. The account is activated by the welcome email
            // sent below, where the new user picks their own password — so an
            // administrator never chooses, sees, or has to relay one.
            var createResult = await userManager.CreateAsync(user);
            if (!createResult.Succeeded)
            {
                return IdentityFailure("Failed to create user.", createResult);
            }

            // "Leave it blank" means the annual-leave allowance on Leave Types — the same
            // figure every screen quotes, rather than a second one an admin could set
            // out of step with it. AffectsBalance picks the type an entitlement *is* the
            // budget for; the other types carry allowances of their own that are separate
            // budgets (sick leave's 10 days is not an annual-leave entitlement).
            // DefaultEntitlement covers a database with no such type configured yet: a
            // stored 0 would switch the approval-time balance check off outright
            // (see AnnualLeaveBalanceCalculator), so it must never be the stamped value.
            var leaveTypeAllowance = await context.LeaveTypes
                .AsNoTracking()
                .Where(lt => lt.AffectsBalance && lt.IsActive && lt.DefaultAllowance > 0)
                .Select(lt => (int?)lt.DefaultAllowance)
                .FirstOrDefaultAsync(cancellationToken);

            var entitlement = request.User.AnnualLeaveEntitlement
                ?? leaveTypeAllowance
                ?? DefaultEntitlement;
            var employeeProfile = new EmployeeProfile
            {
                UserId = user.Id,
                DepartmentId = request.User.DepartmentId,
                ManagerId = string.IsNullOrWhiteSpace(request.User.ManagerId) ? null : request.User.ManagerId,
                JobTitle = string.IsNullOrWhiteSpace(request.User.JobTitle) ? null : request.User.JobTitle.Trim(),
                // The entitlement below is stamped from the leave type's allowance in
                // full and is never pro-rated — every year after this one is a full
                // year. Only the *balance* for the year they join in is, and only when
                // the balance type asks for it (LeaveType.ProRateFirstYear).
                EmploymentStartDate = request.User.EmploymentStartDate,
                AnnualLeaveEntitlement = entitlement,
            };
            var startMonth = await LeaveYearQueries.GetLeaveYearStartMonthAsync(context, cancellationToken);
            employeeProfile.LeaveBalance = AnnualLeaveBalanceCalculator.EntitlementForLeaveYear(
                employeeProfile,
                LeaveCalculationService.GetLeaveYearKey(DateTime.UtcNow, startMonth),
                startMonth,
                await AnnualLeaveBalanceCalculator.ProRatesFirstYearAsync(context, cancellationToken));

            context.EmployeeProfiles.Add(employeeProfile);
            await context.SaveChangesAsync(cancellationToken);

            var addRolesResult = await userManager.AddToRolesAsync(user, selectedRoles);
            if (!addRolesResult.Succeeded)
            {
                // Unwind rather than leave a user with no role: they would be able
                // to sign in and see nothing, which is harder to diagnose than a
                // failed create.
                await userManager.DeleteAsync(user);
                context.EmployeeProfiles.Remove(employeeProfile);
                await context.SaveChangesAsync(cancellationToken);

                return IdentityFailure("Failed to assign user roles.", addRolesResult);
            }

            // An HR Administrator's reach is the departments assigned here. Validated
            // non-empty and active by CreateAdminUserValidator; stored normalised.
            var departmentIds = HrDepartmentScopeRules.Normalize(request.User.DepartmentIds);
            if (departmentIds.Count > 0)
            {
                context.UserDepartments.AddRange(departmentIds.Select(departmentId => new UserDepartment
                {
                    UserId = user.Id,
                    DepartmentId = departmentId,
                    AssignedAt = DateTime.UtcNow,
                    AssignedByUserId = string.IsNullOrWhiteSpace(request.RequestingUserId) ? null : request.RequestingUserId,
                }));
                await context.SaveChangesAsync(cancellationToken);
            }

            var inviteEmailSent = await accountEmailSender.SendWelcomeInviteAsync(user, cancellationToken);
            if (!inviteEmailSent)
            {
                // Not worth failing the request over: the account exists and its
                // owner can still get in via "Forgot password?". Report it instead,
                // so the admin knows to tell them rather than waiting for an email
                // that never arrives.
                logger.LogWarning(
                    "Welcome invite email could not be sent to {Email} for new user {UserId}.",
                    user.Email,
                    user.Id);
            }

            var created = AdminUserMapper.ToDto(user, selectedRoles, departmentIds, await AdminUserMapper.LoadNamesAsync(userManager, [user], cancellationToken));
            created.InviteEmailSent = inviteEmailSent;

            return Result<AdminUserDto>.Success(created);
        }

        /// <summary>
        /// Last-resort entitlement, used only when the field is blank *and* no
        /// AppSettings row exists to supply the configured fallback.
        /// </summary>
        public const int DefaultEntitlement = 20;

        /// <summary>
        /// Trimmed, de-duplicated, case-insensitively. Whether the names are real
        /// roles is checked by the validator; this only settles what was asked for.
        /// </summary>
        private static List<string> NormalizeRoles(IEnumerable<string>? roles) =>
            (roles ?? [])
                .Where(role => !string.IsNullOrWhiteSpace(role))
                .Select(role => role.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

        /// <summary>
        /// Identity reports its own reasons (password policy, duplicate user name),
        /// which the admin needs to see. Carried under "errors" as before, the shape
        /// the client already reads for these.
        /// </summary>
        private static Result<AdminUserDto> IdentityFailure(string message, IdentityResult result) =>
            Result<AdminUserDto>.ValidationFailure(
                new Dictionary<string, string[]>
                {
                    ["Identity"] = result.Errors.Select(e => e.Description).ToArray(),
                },
                message);
    }
}
