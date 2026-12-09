using Domain;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Persistence;

public class DbInitializer
{
    private const string DefaultSeedPassword = "Pa$$w0rd";

    /// The seeded System Administrator account. Migration RenameSeededAdminEmail moved
    /// the row that used to be admin@annualleave.com onto this address.
    public const string SystemAdministratorEmail = "systemadmin@annualleave.com";

    private static readonly Dictionary<string, string> LegacyRoleMappings = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Author"] = AppRoles.Manager,
        ["Viewer"] = AppRoles.Employee
    };

    // Accounts from earlier versions — always removed on startup.
    private static readonly string[] DeprecatedSeedEmails =
    {
        "manager@annualleave.com",
        "employee@annualleave.com",
        "author@annualleave.com",
        "viewer@annualleave.com"
    };

    // Demo manager/employee accounts. Seeded only when demo data is enabled
    // (development); on a real deployment they're removed so only System Administrator remains.
    private static readonly string[] DemoSeedEmails =
    {
        HrAdministratorDemoEmail,
        "manager1@annualleave.com",
        "manager2@annualleave.com",
        "employee1a@annualleave.com",
        "employee1b@annualleave.com",
        "employee1c@annualleave.com",
        "employee1d@annualleave.com",
        "employee2a@annualleave.com",
        "employee2b@annualleave.com",
        "employee2c@annualleave.com",
        "employee2d@annualleave.com"
    };

    /// <summary>
    /// A demo HR Administrator, so the second administrator role can be tried without
    /// an invite email reaching anyone. Demo data only — stripped on a real deployment
    /// like the demo managers and employees, since it carries the published seed password.
    /// </summary>
    public const string HrAdministratorDemoEmail = "hradmin@annualleave.com";

    private record SeedUser(string DisplayName, string Email, string Role);

    /// <param name="policy">
    /// What this host allows the seeder to do. See <see cref="SeedPolicy"/> — on
    /// Production it withholds account creation and password resets, so pass
    /// <see cref="SeedPolicy.For"/>'s result rather than an unrestricted policy
    /// unless the caller is a test or a development tool.
    /// </param>
    public static async Task SeedData(AppDbContext context, UserManager<User> userManager,
        RoleManager<Role> roleManager, SeedPolicy policy)
    {
        ArgumentNullException.ThrowIfNull(policy);

        // ── Reference, structural and maintenance data ──────────────────────────
        //
        // Everything a real tenant needs regardless of whether it wants worked
        // examples: the role and type catalogues the app cannot function without,
        // the single app-settings row, the department list that every employee
        // profile hangs off, the admin's own profile, and the backfills and
        // cleanups that repair rows predating a migration or a fix. This runs in
        // every environment.
        //
        // Order matters: each seeder bails out early when its dependencies are
        // missing, so the catalogues must land before the rows that reference them
        // — otherwise a fresh database needs several restarts to fill in.
        await SeedRoles(roleManager, userManager);
        await SeedUsers(context, userManager, policy);
        await SeedLeaveTypes(context);
        await BackfillLeaveTypeDesignFields(context);
        await SeedProjectActivityTypes(context);
        await SeedProjectComponents(context);
        await SeedProjectTypes(context);
        await SeedDepartments(context);
        await SeedUserDepartments(context);
        await RemoveUnscopedUserDepartments(context);
        await SeedEmployeeProfiles(context);
        // After SeedEmployeeProfiles, which bails out the moment any profile exists
        // — so on the databases that need this repair it is the only thing that runs.
        await RemoveAdminProfileDepartments(context);
        await EnsureAdministratorProfiles(context);
        // A no-op until projects exist, which is why it belongs here rather than
        // inside SeedProjects: the rows it repairs are real ones, and they need
        // repairing whether or not this host wants demo data.
        await BackfillProjectMetadata(context);
        await FixZeroEntitlementProfiles(context);
        await SeedAppSettings(context);

        // SeedUserDepartments and SeedEmployeeProfiles above each add demo rows too
        // — but only for demo users, and SeedUsers has already deleted those by this
        // point when the policy withholds them. So they self-limit without needing
        // the policy passed in: SeedEmployeeProfiles down to the admin's own
        // profile, and SeedUserDepartments down to nothing at all, since a
        // department assignment is meaningful only for a Manager or an HR
        // Administrator.

        if (!policy.SeedDemoData)
        {
            return;
        }

        // ── Illustrative content ────────────────────────────────────────────────
        //
        // Three sample projects, plus a leave request, a timesheet and its entries
        // filed against them. No tenant asked for any of this. On a demo or UAT
        // site it is the point; on a live database it is indistinguishable from a
        // member of staff having booked leave and logged a week of hours they never
        // logged — so it is gated rather than left to degrade on its own. Only
        // SeedAnnualLeaves and SeedTimesheets would have degraded anyway, and only
        // by dropping their demo-user half; both still filed rows against the real
        // admin account, and SeedProjects seeded all three projects regardless of
        // which users existed.
        await SeedProjects(context);
        await SeedAnnualLeaves(context);
        await SeedTimesheets(context);
        await SeedTimesheetEntries(context);
    }

    private static async Task SeedTimesheets(AppDbContext context)
    {
        if (context.Timesheets.Any()) return;

        // Get admin user and profile
        var adminUser = context.Users.FirstOrDefault(u => u.Email == SystemAdministratorEmail);
        if (adminUser is null) return;

        var adminProfile = context.EmployeeProfiles.FirstOrDefault(ep => ep.UserId == adminUser.Id);
        var engineering = context.Departments.FirstOrDefault(d => d.Code == "ENG");
        if (adminProfile is null || engineering is null) return;

        var timesheet = new Timesheet
        {
            EmployeeProfileId = adminProfile.Id,
            DepartmentId = engineering.Id,
            PeriodStart = DateTime.UtcNow.Date.AddDays(-7),
            PeriodEnd = DateTime.UtcNow.Date,
            TotalHours = 40,
            Status = TimesheetStatus.Draft,
            CreatedAt = DateTime.UtcNow
        };

        await context.Timesheets.AddAsync(timesheet);
        await context.SaveChangesAsync();
    }

    private static async Task SeedTimesheetEntries(AppDbContext context)
    {
        if (context.TimesheetEntries.Any()) return;

        var timesheet = context.Timesheets.FirstOrDefault();
        var project = context.Projects.FirstOrDefault();
        if (timesheet is null || project is null) return;


        var entries = new List<TimesheetEntry>
            {
                new TimesheetEntry
                {
                    TimesheetId = timesheet.Id,
                    ProjectId = project.Id,
                    Date = DateTime.UtcNow.Date.AddDays(-2),
                    HoursWorked = 8,
                    Notes = "Worked on feature X."
                },
                new TimesheetEntry
                {
                    TimesheetId = timesheet.Id,
                    ProjectId = project.Id,
                    Date = DateTime.UtcNow.Date.AddDays(-1),
                    HoursWorked = 7.5m,
                    Notes = "Bug fixes and code review."
                }
            };

        await context.TimesheetEntries.AddRangeAsync(entries);
        await context.SaveChangesAsync();
    }
    // Demo only. BackfillProjectMetadata used to hang off the early return here;
    // SeedData calls it directly now so that hosts which skip the demo projects
    // still get their real project rows repaired.
    private static async Task SeedProjects(AppDbContext context)
    {
        if (context.Projects.Any()) return;

        var engineering = context.Departments.FirstOrDefault(d => d.Code == "ENG");
        var hr = context.Departments.FirstOrDefault(d => d.Code == "HR");
        var finance = context.Departments.FirstOrDefault(d => d.Code == "FIN");
        if (engineering is null || hr is null || finance is null) return;

        var projects = new List<Project>
        {
            new Project
            {
                Name = "Intranet Redesign", Code = "INTRA-001",
                Description = "Modernise the corporate intranet experience.",
                DepartmentAssignments = { new ProjectDepartment { DepartmentId = engineering.Id } },
                Status = ProjectStatus.Active, IsActive = true,
                ColorKey = "p1"
            },
            new Project
            {
                Name = "Payroll Automation", Code = "PAY-002",
                Description = "Automate payroll generation and approval flow.",
                DepartmentAssignments = { new ProjectDepartment { DepartmentId = finance.Id } },
                Status = ProjectStatus.Active, IsActive = true,
                ColorKey = "p2"
            },
            new Project
            {
                Name = "Recruitment Portal", Code = "REC-003",
                Description = "Candidate-facing portal for job applications.",
                DepartmentAssignments = { new ProjectDepartment { DepartmentId = hr.Id } },
                Status = ProjectStatus.OnHold, IsActive = true,
                ColorKey = "p3"
            }
        };

        await context.Projects.AddRangeAsync(projects);
        await context.SaveChangesAsync();
    }

    private static async Task BackfillProjectMetadata(AppDbContext context)
    {
        // Enrich pre-existing project rows that pre-date the metadata migration.
        var rows = await context.Projects.ToListAsync();
        var colors = new[] { "p1", "p2", "p3", "p4", "p5" };
        var changed = false;
        var idx = 0;

        foreach (var p in rows)
        {
            var needsColor = string.IsNullOrEmpty(p.ColorKey) || p.ColorKey == "p1";
            var needsStatus = p.Status == ProjectStatus.Active && !p.IsActive; // mismatch fix

            if (!needsColor && !needsStatus)
            {
                idx++;
                continue;
            }

            if (needsColor) p.ColorKey = colors[idx % colors.Length];
            if (!p.IsActive) p.Status = ProjectStatus.Inactive;

            changed = true;
            idx++;
        }

        if (changed) await context.SaveChangesAsync();
    }

    private static async Task SeedRoles(RoleManager<Role> roleManager, UserManager<User> userManager)
    {
        foreach (var role in AppRoles.All)
        {
            if (!await roleManager.RoleExistsAsync(role))
            {
                await EnsureIdentitySucceeded(
                    () => $"Failed to create role '{role}'.",
                    await roleManager.CreateAsync(new Role { Name = role }));
            }
        }

        foreach (var (legacyRole, replacementRole) in LegacyRoleMappings)
        {
            if (!await roleManager.RoleExistsAsync(legacyRole))
            {
                continue;
            }

            var usersInLegacyRole = await userManager.GetUsersInRoleAsync(legacyRole);
            foreach (var user in usersInLegacyRole)
            {
                if (!await userManager.IsInRoleAsync(user, replacementRole))
                {
                    await EnsureIdentitySucceeded(
                        () => $"Failed to add '{user.Email}' to role '{replacementRole}'.",
                        await userManager.AddToRoleAsync(user, replacementRole));
                }

                await EnsureIdentitySucceeded(
                    () => $"Failed to remove '{user.Email}' from role '{legacyRole}'.",
                    await userManager.RemoveFromRoleAsync(user, legacyRole));
            }

            var role = await roleManager.FindByNameAsync(legacyRole);
            if (role is not null)
            {
                await EnsureIdentitySucceeded(
                    () => $"Failed to delete legacy role '{legacyRole}'.",
                    await roleManager.DeleteAsync(role));
            }
        }
    }

    private static async Task SeedUsers(AppDbContext context, UserManager<User> userManager, SeedPolicy policy)
    {
        // Legacy accounts from older versions — always removed.
        await RemoveSeedUsersAsync(context, userManager, DeprecatedSeedEmails);

        // On a real deployment, strip the demo manager/employee accounts (in case
        // a previous deploy created them) so only the System Administrator account remains.
        if (!policy.SeedDemoData)
        {
            await RemoveSeedUsersAsync(context, userManager, DemoSeedEmails);
        }

        // System Administrator is always seeded; the demo managers/employees only in demo mode.
        var users = new List<SeedUser>
        {
            new("Admin User", SystemAdministratorEmail, AppRoles.SystemAdministrator),
        };

        if (policy.SeedDemoData)
        {
            users.AddRange(new[]
            {
                new SeedUser("HR Admin", HrAdministratorDemoEmail, AppRoles.HrAdministrator),
                new SeedUser("Manager One", "manager1@annualleave.com", AppRoles.Manager),
                new SeedUser("Manager Two", "manager2@annualleave.com", AppRoles.Manager),
                new SeedUser("Employee 1A", "employee1a@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 1B", "employee1b@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 1C", "employee1c@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 1D", "employee1d@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 2A", "employee2a@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 2B", "employee2b@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 2C", "employee2c@annualleave.com", AppRoles.Employee),
                new SeedUser("Employee 2D", "employee2d@annualleave.com", AppRoles.Employee),
            });
        }

        foreach (var u in users)
        {
            var existingUser = await userManager.FindByEmailAsync(u.Email);

            if (existingUser is not null)
            {
                var shouldUpdateUser = false;

                if (!string.Equals(existingUser.DisplayName, u.DisplayName, StringComparison.Ordinal))
                {
                    existingUser.DisplayName = u.DisplayName;
                    shouldUpdateUser = true;
                }

                if (!existingUser.EmailConfirmed)
                {
                    existingUser.EmailConfirmed = true;
                    shouldUpdateUser = true;
                }

                if (!string.Equals(existingUser.Email, u.Email, StringComparison.OrdinalIgnoreCase))
                {
                    existingUser.Email = u.Email;
                    shouldUpdateUser = true;
                }

                if (!string.Equals(existingUser.UserName, u.Email, StringComparison.OrdinalIgnoreCase))
                {
                    existingUser.UserName = u.Email;
                    shouldUpdateUser = true;
                }

                if (shouldUpdateUser)
                {
                    await EnsureIdentitySucceeded(
                        () => $"Failed to update seed user '{u.Email}'.",
                        await userManager.UpdateAsync(existingUser));
                }

                if (!await userManager.IsInRoleAsync(existingUser, u.Role))
                {
                    await EnsureIdentitySucceeded(
                        () => $"Failed to add '{u.Email}' to role '{u.Role}'.",
                        await userManager.AddToRoleAsync(existingUser, u.Role));
                }

                // Keep seeded users deterministic across environments — except
                // where "deterministic" means "resets a live admin account to a
                // password published in this repository on every restart". The
                // reconciliation above is safe to repeat; this is not.
                if (policy.ManageSeedPasswords)
                {
                    await EnsurePassword(userManager, existingUser);
                }
            }
            else if (!policy.ManageSeedPasswords)
            {
                // Creating the account means giving it DefaultSeedPassword, which
                // this policy forbids. Leave it absent rather than plant a known
                // credential; an operator who wants the account bootstrapped sets
                // Seed:AllowInProduction. Every downstream seeder that references a
                // seed account already tolerates its absence.
                continue;
            }
            else
            {
                var user = new User
                {
                    DisplayName = u.DisplayName,
                    UserName = u.Email,
                    Email = u.Email,
                    EmailConfirmed = true
                };

                var createResult = await userManager.CreateAsync(user, DefaultSeedPassword);
                if (!createResult.Succeeded)
                {
                    throw new InvalidOperationException($"Failed to create seed user '{u.Email}': {string.Join(", ", createResult.Errors.Select(e => e.Description))}");
                }

                await EnsureIdentitySucceeded(
                    () => $"Failed to add '{u.Email}' to role '{u.Role}'.",
                    await userManager.AddToRoleAsync(user, u.Role));
            }
        }
    }

    // Deletes the given seed accounts (and their dependent rows) if they exist.
    private static async Task RemoveSeedUsersAsync(AppDbContext context, UserManager<User> userManager, IEnumerable<string> emails)
    {
        // Whoever inherits a file a surviving leave still points at — see
        // ReleaseUploadedFiles. Null on a first-ever startup, when nothing has been
        // uploaded yet either.
        var adminId = await context.Users
            .Where(u => u.Email == SystemAdministratorEmail)
            .Select(u => u.Id)
            .FirstOrDefaultAsync();

        foreach (var email in emails)
        {
            var user = await userManager.FindByEmailAsync(email);
            if (user is null) continue;

            await CleanupUserDependencies(context, user.Id, adminId, CancellationToken.None);

            var currentRoles = await userManager.GetRolesAsync(user);
            if (currentRoles.Count > 0)
            {
                await EnsureIdentitySucceeded(
                    () => $"Failed to remove roles for seed user '{email}'.",
                    await userManager.RemoveFromRolesAsync(user, currentRoles));
            }

            await EnsureIdentitySucceeded(
                () => $"Failed to delete seed user '{email}'.",
                await userManager.DeleteAsync(user));
        }
    }

    private static Task EnsureIdentitySucceeded(Func<string> errorMessage, IdentityResult result)
    {
        if (!result.Succeeded)
        {
            throw new InvalidOperationException($"{errorMessage()} {string.Join(", ", result.Errors.Select(e => e.Description))}");
        }

        return Task.CompletedTask;
    }

    private static async Task EnsurePassword(UserManager<User> userManager, User user)
    {
        if (await userManager.CheckPasswordAsync(user, DefaultSeedPassword))
            return;

        if (await userManager.HasPasswordAsync(user))
        {
            var removeResult = await userManager.RemovePasswordAsync(user);
            if (!removeResult.Succeeded)
            {
                throw new InvalidOperationException($"Failed to remove password for seed user '{user.Email}': {string.Join(", ", removeResult.Errors.Select(e => e.Description))}");
            }
        }

        var addResult = await userManager.AddPasswordAsync(user, DefaultSeedPassword);
        if (!addResult.Succeeded)
        {
            throw new InvalidOperationException($"Failed to set password for seed user '{user.Email}': {string.Join(", ", addResult.Errors.Select(e => e.Description))}");
        }
    }

    // Detaches everything pointing at a seed account so it can be deleted.
    //
    // Every FK handled here is DeleteBehavior.Restrict, which means the database
    // refuses the DELETE rather than tidying up after it: miss one and
    // RemoveSeedUsersAsync throws DbUpdateException("FOREIGN KEY constraint
    // failed"), Program.cs logs it, and the demo accounts survive with the
    // published password still on them — the exact opposite of what turning
    // Seed:DemoData off is supposed to achieve.
    //
    // This duplicates Application.AdminUsers.Commands.DeleteAdminUser, which is the
    // canonical version. The copies had drifted: this one was missing five of the
    // cases that one handles, so the DemoData true→false transition failed on the
    // demo projects owned by manager1/manager2. Keep them in step, and prefer
    // fixing DeleteAdminUser first — a case missing there is a user-facing 500.
    private static async Task CleanupUserDependencies(AppDbContext context, string userId, string? reassignFilesTo, CancellationToken cancellationToken)
    {
        var userProfileId = await context.EmployeeProfiles
            .Where(ep => ep.UserId == userId)
            .Select(ep => ep.Id)
            .FirstOrDefaultAsync(cancellationToken);

        if (!string.IsNullOrWhiteSpace(userProfileId))
        {
            var directReports = await context.EmployeeProfiles
                .Where(ep => ep.ManagerId == userProfileId)
                .ToListAsync(cancellationToken);

            foreach (var report in directReports)
            {
                report.ManagerId = null;
            }
        }

        var approvedLeaves = await context.AnnualLeaves
            .Where(al => al.ApprovedById == userId)
            .ToListAsync(cancellationToken);
        foreach (var leave in approvedLeaves)
        {
            leave.ApprovedById = null;
            leave.ApprovedAt = null;
        }

        // Leave this user was covering for someone else.
        var delegatedLeaves = await context.AnnualLeaves
            .Where(al => al.DelegateId == userId)
            .ToListAsync(cancellationToken);
        foreach (var leave in delegatedLeaves)
        {
            leave.DelegateId = null;
        }

        // A task they confirmed stays; only the record of who confirmed it goes.
        var confirmedTasks = await context.WorkTasks
            .Where(t => t.ConfirmedById == userId)
            .ToListAsync(cancellationToken);
        foreach (var task in confirmedTasks)
        {
            task.ConfirmedById = null;
        }

        // Tasks. All three foreign keys onto User are Restrict. The ones this user
        // created go with them (their assignee rows cascade); for the rest, see below.
        var createdTasks = await context.WorkTasks
            .Where(t => t.CreatedById == userId)
            .ToListAsync(cancellationToken);
        context.WorkTasks.RemoveRange(createdTasks);

        // Mirror of DeleteAdminUser: files colleagues attached to the leaver's tasks
        // go with the tasks (the leaver's own uploads go in ReleaseUploadedFiles).
        var createdTaskIds = createdTasks.Select(t => t.Id).ToList();
        var colleagueFileIds = await context.WorkTaskAttachments
            .Where(a => createdTaskIds.Contains(a.WorkTaskId) && a.StoredFile!.UploadedById != userId)
            .Select(a => a.StoredFileId)
            .ToListAsync(cancellationToken);
        foreach (var fileId in colleagueFileIds)
            context.StoredFiles.Remove(new StoredFile { Id = fileId });

        // The leaver comes off every task they were on. A task somebody else
        // created that would be left with nobody goes back to its creator; one
        // still shared with others just loses the leaver. The check reads the
        // database, where the leaver's rows are still present until SaveChanges.
        var assignedRows = await context.WorkTaskAssignees
            .Where(a => a.UserId == userId)
            .ToListAsync(cancellationToken);
        context.WorkTaskAssignees.RemoveRange(assignedRows);

        var assignedTaskIds = assignedRows.Select(a => a.WorkTaskId).ToList();
        var leftWithNobody = await context.WorkTasks
            .Where(t => assignedTaskIds.Contains(t.Id)
                && t.CreatedById != userId
                && !t.Assignees.Any(a => a.UserId != userId))
            .ToListAsync(cancellationToken);
        foreach (var task in leftWithNobody)
        {
            context.WorkTaskAssignees.Add(new WorkTaskAssignee { WorkTaskId = task.Id, UserId = task.CreatedById });
            task.UpdatedAtUtc = DateTime.UtcNow;
        }

        var assignedByRows = await context.UserDepartments
            .Where(ud => ud.AssignedByUserId == userId)
            .ToListAsync(cancellationToken);
        foreach (var row in assignedByRows)
        {
            row.AssignedByUserId = null;
        }

        var approvedTimesheets = await context.Timesheets
            .Where(t => t.ApproverId == userId)
            .ToListAsync(cancellationToken);
        foreach (var timesheet in approvedTimesheets)
        {
            timesheet.ApproverId = null;
            timesheet.ApprovedAt = null;
        }

        var timesheetStatusChangesByUser = await context.TimesheetStatusHistories
            .Where(h => h.ChangedByUserId == userId)
            .ToListAsync(cancellationToken);
        if (timesheetStatusChangesByUser.Count > 0)
        {
            context.TimesheetStatusHistories.RemoveRange(timesheetStatusChangesByUser);
        }

        // Timesheet.EmployeeProfileId points at the profile deleted below, and that FK is
        // Restrict as well, so the timesheets have to go first.
        if (!string.IsNullOrWhiteSpace(userProfileId))
        {
            var userTimesheets = await context.Timesheets
                .Where(t => t.EmployeeProfileId == userProfileId)
                .ToListAsync(cancellationToken);
            if (userTimesheets.Count > 0)
            {
                context.Timesheets.RemoveRange(userTimesheets);
            }
        }

        var statusChangesByUser = await context.LeaveStatusHistories
            .Where(h => h.ChangedByUserId == userId)
            .ToListAsync(cancellationToken);
        if (statusChangesByUser.Count > 0)
        {
            context.LeaveStatusHistories.RemoveRange(statusChangesByUser);
        }

        var ownedUserDepartments = await context.UserDepartments
            .Where(ud => ud.UserId == userId)
            .ToListAsync(cancellationToken);
        if (ownedUserDepartments.Count > 0)
        {
            context.UserDepartments.RemoveRange(ownedUserDepartments);
        }

        var employeeLeaves = await context.AnnualLeaves
            .Where(al => al.EmployeeId == userId)
            .ToListAsync(cancellationToken);
        if (employeeLeaves.Count > 0)
        {
            context.AnnualLeaves.RemoveRange(employeeLeaves);
        }

        var profile = await context.EmployeeProfiles
            .FirstOrDefaultAsync(ep => ep.UserId == userId, cancellationToken);
        if (profile is not null)
        {
            context.EmployeeProfiles.Remove(profile);
        }

        await ReleaseUploadedFiles(context, userId, reassignFilesTo, cancellationToken);

        await context.SaveChangesAsync(cancellationToken);
    }

    // Mirror of DeleteAdminUser.ReleaseUploadedFilesAsync, which explains the rule:
    // StoredFile.UploadedById is Restrict, a file only this user referred to goes
    // with them, and one a surviving leave still points at is handed on instead.
    // The path shape is Application.Files.StoredFilePath's, which Persistence
    // cannot reference; the prefix is repeated here for that reason alone.
    private static async Task ReleaseUploadedFiles(AppDbContext context, string userId, string? reassignTo, CancellationToken cancellationToken)
    {
        const string prefix = "/api/files/";

        var uploadedIds = await context.StoredFiles
            .Where(f => f.UploadedById == userId)
            .Select(f => f.Id)
            .ToListAsync(cancellationToken);
        if (uploadedIds.Count == 0) return;

        var paths = uploadedIds.Select(id => prefix + id).ToList();

        var stillReferenced = await context.AnnualLeaves
            .Where(al => al.EmployeeId != userId
                && ((al.EvidenceUrl != null && paths.Contains(al.EvidenceUrl))
                    || (al.CoverageAttachmentUrl != null && paths.Contains(al.CoverageAttachmentUrl))))
            .Select(al => new { al.EvidenceUrl, al.CoverageAttachmentUrl })
            .ToListAsync(cancellationToken);

        var keep = stillReferenced
            .SelectMany(al => new[] { al.EvidenceUrl, al.CoverageAttachmentUrl })
            .Where(p => p is not null && p.StartsWith(prefix, StringComparison.Ordinal))
            .Select(p => p![prefix.Length..])
            .ToHashSet();

        // A file the leaver attached to somebody else's task stays with the task.
        keep.UnionWith(await context.WorkTaskAttachments
            .Where(a => uploadedIds.Contains(a.StoredFileId) && a.WorkTask!.CreatedById != userId)
            .Select(a => a.StoredFileId)
            .ToListAsync(cancellationToken));

        var canReassign = !string.IsNullOrWhiteSpace(reassignTo)
            && !string.Equals(reassignTo, userId, StringComparison.Ordinal);

        foreach (var id in uploadedIds)
        {
            var stub = new StoredFile { Id = id, UploadedById = userId };
            if (canReassign && keep.Contains(id))
            {
                var entry = context.StoredFiles.Attach(stub);
                stub.UploadedById = reassignTo!;
                entry.Property(f => f.UploadedById).IsModified = true;
            }
            else
            {
                context.StoredFiles.Remove(stub);
            }
        }
    }

    private static async Task SeedAnnualLeaves(AppDbContext context)
    {
        if (context.AnnualLeaves.Any()) return;

        var adminUser = context.Users.FirstOrDefault(u => u.Email == SystemAdministratorEmail);
        if (adminUser is null) return;

        // EmployeeProfileId has to be set alongside EmployeeId. CreateAnnualLeave
        // refuses to create a request without it, so every row the application
        // writes has one, and the balance calculators and the attendance boards
        // read that column rather than EmployeeId. A seeded row that left it null
        // would be a shape the rest of the code never has to handle.
        var adminProfile = context.EmployeeProfiles.FirstOrDefault(ep => ep.UserId == adminUser.Id);

        var annualLeaves = new List<AnnualLeave>
        {
            new AnnualLeave
            {
                Id = Guid.NewGuid().ToString(),
                EmployeeId = adminUser.Id,
                EmployeeProfileId = adminProfile?.Id,
                StartDate = DateTime.Now.AddMonths(1),
                EndDate = DateTime.Now.AddMonths(1).AddDays(5)
            }
        };

        // Second request belongs to a demo manager, so it only appears in demo mode.
        var managerUser = context.Users.FirstOrDefault(u => u.Email == "manager1@annualleave.com");
        if (managerUser is not null)
        {
            var managerProfile = context.EmployeeProfiles.FirstOrDefault(ep => ep.UserId == managerUser.Id);

            annualLeaves.Add(new AnnualLeave
            {
                Id = Guid.NewGuid().ToString(),
                EmployeeId = managerUser.Id,
                EmployeeProfileId = managerProfile?.Id,
                StartDate = DateTime.Now.AddMonths(2),
                EndDate = DateTime.Now.AddMonths(2).AddDays(10)
            });
        }

        await context.AnnualLeaves.AddRangeAsync(annualLeaves);
        await context.SaveChangesAsync();
    }

    private static async Task SeedProjectActivityTypes(AppDbContext context)
    {
        if (context.ProjectActivityTypes.Any()) return;

        var activityTypes = new List<ProjectActivityType>
        {
            new() { Name = "Development", Icon = "💻", ColorKey = "blue", Description = "Coding, implementation, and feature building.", IsActive = true },
            new() { Name = "Testing & QA", Icon = "🧪", ColorKey = "green", Description = "Quality assurance, test automation, and bug fixing.", IsActive = true },
            new() { Name = "Design", Icon = "🎨", ColorKey = "pink", Description = "UI/UX design, mockups, and design systems.", IsActive = true },
            new() { Name = "Documentation", Icon = "📝", ColorKey = "amber", Description = "Writing specs, guides, and technical documentation.", IsActive = true },
            new() { Name = "Code Review", Icon = "👀", ColorKey = "purple", Description = "Reviewing pull requests and peer code reviews.", IsActive = true },
            new() { Name = "Meetings & Sync", Icon = "👥", ColorKey = "red", Description = "Project meetings, standups, and collaboration.", IsActive = true },
            new() { Name = "Support & Fixes", Icon = "🆘", ColorKey = "orange", Description = "Bug fixes, hotfixes, and production support.", IsActive = false },
            new() { Name = "Research", Icon = "🔬", ColorKey = "cyan", Description = "Spike investigations, research, and exploration.", IsActive = true },
        };

        await context.ProjectActivityTypes.AddRangeAsync(activityTypes);
        await context.SaveChangesAsync();
    }

    private static async Task SeedProjectComponents(AppDbContext context)
    {
        if (context.ProjectComponents.Any()) return;

        var components = new List<ProjectComponent>
        {
            new() { Name = "DM", Icon = "🗄️", ColorKey = "blue", Description = "Data management — imports, exports, and data quality.", IsActive = true },
            new() { Name = "Lasernet", Icon = "🖨️", ColorKey = "green", Description = "Document output, forms, and distribution.", IsActive = true },
            new() { Name = "jDocs", Icon = "📄", ColorKey = "purple", Description = "Document generation and archiving.", IsActive = true },
        };

        await context.ProjectComponents.AddRangeAsync(components);
        await context.SaveChangesAsync();
    }

    private static async Task SeedProjectTypes(AppDbContext context)
    {
        if (context.ProjectTypes.Any()) return;

        var projectTypes = new List<ProjectType>
        {
            new() { Name = "Task", Icon = "📋", ColorKey = "blue", Description = "A discrete piece of planned work with a clear deliverable.", IsActive = true },
            new() { Name = "Issue", Icon = "🐞", ColorKey = "red", Description = "Something broken in a delivered system — defects and incidents.", IsActive = true },
            new() { Name = "Inquiry", Icon = "❓", ColorKey = "cyan", Description = "A question or request for information, with no change to deliver.", IsActive = true },
            new() { Name = "Support", Icon = "🛠️", ColorKey = "amber", Description = "Ongoing maintenance, assistance, and small changes.", IsActive = true },
        };

        await context.ProjectTypes.AddRangeAsync(projectTypes);
        await context.SaveChangesAsync();
    }

    private static async Task SeedLeaveTypes(AppDbContext context)
    {
        if (context.LeaveTypes.Any()) return;

        var leaveTypes = new List<LeaveType>
        {
            new LeaveType
            {
                Name = "Annual Leave", Icon = "🌴", ColorKey = "annual",
                Description = "Vacation days, holidays, and personal time off.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = true, Paid = true,
                AttachmentPolicy = AttachmentPolicy.None,
                DefaultAllowance = 25, AllowanceUnit = "days/year",
                AccrualNotes = "Resets 1 Jan · No carryover",
                MinNoticeDays = 7, MaxConsecutiveDays = 15, HalfDayAllowed = true,
            },
            new LeaveType
            {
                Name = "Sick Leave", Icon = "🤒", ColorKey = "sick",
                Description = "Time off due to illness or medical appointments.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = true,
                AttachmentPolicy = AttachmentPolicy.Optional,
                DefaultAllowance = 10, AllowanceUnit = "days/year",
                AccrualNotes = "Resets 1 Jan · 5 days carryover allowed",
                MinNoticeDays = 0, MaxConsecutiveDays = 30, HalfDayAllowed = true,
            },
            new LeaveType
            {
                Name = "Personal Days", Icon = "🏠", ColorKey = "personal",
                Description = "Family matters, errands, or personal appointments.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = true,
                AttachmentPolicy = AttachmentPolicy.None,
                DefaultAllowance = 3, AllowanceUnit = "days/year",
                AccrualNotes = "Resets 1 Jan · No carryover",
                MinNoticeDays = 1, MaxConsecutiveDays = 3, HalfDayAllowed = true,
            },
            new LeaveType
            {
                Name = "Bereavement", Icon = "🕊️", ColorKey = "bereavement",
                Description = "Time off following the loss of a loved one.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = true,
                AttachmentPolicy = AttachmentPolicy.Optional,
                DefaultAllowance = 5, AllowanceUnit = "days/event",
                AccrualNotes = "Granted per event · No annual limit",
                MinNoticeDays = 0, MaxConsecutiveDays = 5, HalfDayAllowed = false,
            },
            new LeaveType
            {
                Name = "Maternity Leave", Icon = "👶", ColorKey = "maternity",
                Description = "Time off for new mothers around the birth of a child.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = true,
                AttachmentPolicy = AttachmentPolicy.Required,
                DefaultAllowance = 90, AllowanceUnit = "days/event",
                AccrualNotes = "Granted per event · Once per pregnancy",
                MinNoticeDays = 30, MaxConsecutiveDays = 90, HalfDayAllowed = false,
                AvailableTo = GenderAvailability.Female
            },
            new LeaveType
            {
                Name = "Paternity Leave", Icon = "👨‍👶", ColorKey = "paternity",
                Description = "Time off for a father around the birth of a child, and while that child is young.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = true,
                AttachmentPolicy = AttachmentPolicy.Required,
                // The flat allowance is dead: this type's budget is per child, not
                // per employee, so DefaultAllowance is 0 and the per-child figures
                // below are the ones every surface quotes.
                DefaultAllowance = 0, AllowanceUnit = "weeks/child",
                PerChildEntitlement = true,
                PerChildTotalWeeks = 18, PerChildWeeksPerYear = 5, ChildEligibleUntilAge = 15,
                AccrualNotes = "18 weeks per child · Max 5 weeks per child per year · Until the child turns 15",
                MinNoticeDays = 30, MaxConsecutiveDays = 25, HalfDayAllowed = false,
                AvailableTo = GenderAvailability.Male
            },
            new LeaveType
            {
                // Cyprus parental leave: 18 weeks per child (90 business days), at most
                // 5 weeks (25 business days) a year, until the child turns 15. Both
                // parents, so AvailableTo stays Both. Manager then HR, since HR tracks
                // the cumulative weeks across years.
                Name = SystemLeaveTypes.ParentalLeave, Icon = "👪", ColorKey = "parental",
                Description = "Time off for either parent to care for a child, after maternity or paternity leave, until the child turns 15.",
                RequiresManagerApproval = true, RequiresHrApproval = true, IsActive = true, AffectsBalance = false, Paid = false,
                AttachmentPolicy = AttachmentPolicy.Required,
                DefaultAllowance = 0, AllowanceUnit = "weeks/child",
                PerChildEntitlement = true,
                PerChildTotalWeeks = 18, PerChildWeeksPerYear = 5, ChildEligibleUntilAge = 15,
                AccrualNotes = "18 weeks per child · Max 5 weeks per year · Until age 15",
                MinNoticeDays = 21, MaxConsecutiveDays = 25, HalfDayAllowed = false,
                MinServiceMonths = 6,
                AvailableTo = GenderAvailability.Both
            },
            new LeaveType
            {
                Name = "Unpaid Leave", Icon = "💼", ColorKey = "unpaid",
                Description = "Extended time off without pay or balance deduction.",
                RequiresManagerApproval = true, IsActive = true, AffectsBalance = false, Paid = false,
                AttachmentPolicy = AttachmentPolicy.None,
                DefaultAllowance = 30, AllowanceUnit = "days/year",
                AccrualNotes = "No annual limit · Manager + HR approval",
                MinNoticeDays = 14, MaxConsecutiveDays = 30, HalfDayAllowed = false,
                // Promised in prose for as long as the type existed;
                // MinimumServiceRule is what makes it true.
                MinServiceMonths = 12,
            },
            new LeaveType
            {
                Name = "Sabbatical", Icon = "🎓", ColorKey = "default",
                Description = "Extended career break for study, travel, or research.",
                RequiresManagerApproval = true, IsActive = false, AffectsBalance = false, Paid = false,
                AttachmentPolicy = AttachmentPolicy.None,
                DefaultAllowance = 90, AllowanceUnit = "days/5 years",
                AccrualNotes = "After 5 years of service · Once per period",
                MinNoticeDays = 60, MaxConsecutiveDays = 90, HalfDayAllowed = false,
                MinServiceMonths = 60,
            },
            new LeaveType
            {
                // Deliberately not a SystemLeaveTypes entry. Nothing finds this type
                // by name — unlike Annual, Maternity and Paternity, which the
                // allowance helpers and ParentalLeaveEligibility look up by name — so
                // an organisation without national service can rename, disable or
                // delete it like any other type it owns.
                Name = "Military Leave", Icon = "🎖️", ColorKey = "military",
                Description = "Compulsory national service, reservist call-up, or military training.",
                RequiresManagerApproval = true, IsActive = true,
                // A call-up is not a holiday. Charging it to the enforced pool would
                // spend an annual allowance on time off the employee never asked for
                // and cannot decline.
                AffectsBalance = false, Paid = true,
                // The call-up papers, which are dated the day of service — so
                // AttachmentPolicyRule checks them at approval rather than filing:
                // the employee requests first, attaches the document from My Leave,
                // and only then can a manager approve.
                AttachmentPolicy = AttachmentPolicy.Required,
                DefaultAllowance = 30, AllowanceUnit = "days/year",
                AccrualNotes = "Granted per call-up · Evidence required",
                // 0 notice, and it has to be 0 now that NoticePeriodRule refuses a
                // late request rather than merely captioning one: call-up papers
                // arrive when they arrive, so any figure here would refuse exactly
                // the requests this type exists to record.
                MinNoticeDays = 0, MaxConsecutiveDays = 30, HalfDayAllowed = false,
            },
        };

        await context.LeaveTypes.AddRangeAsync(leaveTypes);
        await context.SaveChangesAsync();
    }

    private static async Task BackfillLeaveTypeDesignFields(AppDbContext context)
    {
        // Enrich existing rows that pre-date the design-fields migration with realistic defaults.
        var defaults = new Dictionary<string, LeaveType>(StringComparer.OrdinalIgnoreCase)
        {
            ["Annual Leave"] = new() { Icon = "🌴", ColorKey = "annual", Description = "Vacation days, holidays, and personal time off.", Paid = true, AttachmentPolicy = AttachmentPolicy.None, DefaultAllowance = 25, AllowanceUnit = "days/year", AccrualNotes = "Resets 1 Jan · No carryover", MinNoticeDays = 7, MaxConsecutiveDays = 15, HalfDayAllowed = true },
            ["Sick Leave"] = new() { Icon = "🤒", ColorKey = "sick", Description = "Time off due to illness or medical appointments.", Paid = true, AttachmentPolicy = AttachmentPolicy.Optional, DefaultAllowance = 10, AllowanceUnit = "days/year", AccrualNotes = "Resets 1 Jan · 5 days carryover allowed", MinNoticeDays = 0, MaxConsecutiveDays = 30, HalfDayAllowed = true },
            ["Personal Days"] = new() { Icon = "🏠", ColorKey = "personal", Description = "Family matters, errands, or personal appointments.", Paid = true, AttachmentPolicy = AttachmentPolicy.None, DefaultAllowance = 3, AllowanceUnit = "days/year", AccrualNotes = "Resets 1 Jan · No carryover", MinNoticeDays = 1, MaxConsecutiveDays = 3, HalfDayAllowed = true },
            ["Bereavement"] = new() { Icon = "🕊️", ColorKey = "bereavement", Description = "Time off following the loss of a loved one.", Paid = true, AttachmentPolicy = AttachmentPolicy.Optional, DefaultAllowance = 5, AllowanceUnit = "days/event", AccrualNotes = "Granted per event · No annual limit", MinNoticeDays = 0, MaxConsecutiveDays = 5, HalfDayAllowed = false },
            ["Compassionate Leave"] = new() { Icon = "🕊️", ColorKey = "bereavement", Description = "Time off following the loss of a loved one.", Paid = true, AttachmentPolicy = AttachmentPolicy.Optional, DefaultAllowance = 5, AllowanceUnit = "days/event", AccrualNotes = "Granted per event · No annual limit", MinNoticeDays = 0, MaxConsecutiveDays = 5, HalfDayAllowed = false },
            ["Maternity Leave"] = new() { Icon = "👶", ColorKey = "maternity", Description = "Time off for new mothers around the birth of a child.", Paid = true, AttachmentPolicy = AttachmentPolicy.Required, DefaultAllowance = 90, AllowanceUnit = "days/event", AccrualNotes = "Granted per event · Once per pregnancy", MinNoticeDays = 30, MaxConsecutiveDays = 90, HalfDayAllowed = false, AvailableTo = GenderAvailability.Female },
            ["Paternity Leave"] = new() { Icon = "👨‍👶", ColorKey = "paternity", Description = "Time off for a father around the birth of a child, and while that child is young.", Paid = true, AttachmentPolicy = AttachmentPolicy.Required, DefaultAllowance = 0, AllowanceUnit = "weeks/child", PerChildEntitlement = true, PerChildTotalWeeks = 18, PerChildWeeksPerYear = 5, ChildEligibleUntilAge = 15, AccrualNotes = "18 weeks per child · Max 5 weeks per child per year · Until the child turns 15", MinNoticeDays = 30, MaxConsecutiveDays = 25, HalfDayAllowed = false, AvailableTo = GenderAvailability.Male },
            ["Unpaid Leave"] = new() { Icon = "💼", ColorKey = "unpaid", Description = "Extended time off without pay or balance deduction.", Paid = false, AttachmentPolicy = AttachmentPolicy.None, DefaultAllowance = 30, AllowanceUnit = "days/year", AccrualNotes = "No annual limit · Manager + HR approval", MinNoticeDays = 14, MaxConsecutiveDays = 30, HalfDayAllowed = false, MinServiceMonths = 12 },
            ["Sabbatical"] = new() { Icon = "🎓", ColorKey = "default", Description = "Extended career break for study, travel, or research.", Paid = false, AttachmentPolicy = AttachmentPolicy.None, DefaultAllowance = 90, AllowanceUnit = "days/5 years", AccrualNotes = "After 5 years of service · Once per period", MinNoticeDays = 60, MaxConsecutiveDays = 90, HalfDayAllowed = false, MinServiceMonths = 60 },
        };

        var rows = await context.LeaveTypes.ToListAsync();
        var changed = false;

        foreach (var row in rows)
        {
            // Only fill rows that look uninitialised (still on schema defaults).
            var looksEmpty = string.IsNullOrEmpty(row.Description) && row.DefaultAllowance == 0;
            if (!looksEmpty) continue;

            if (!defaults.TryGetValue(row.Name, out var preset)) continue;

            row.Icon = preset.Icon;
            row.ColorKey = preset.ColorKey;
            row.Description = preset.Description;
            row.Paid = preset.Paid;
            row.AttachmentPolicy = preset.AttachmentPolicy;
            row.DefaultAllowance = preset.DefaultAllowance;
            row.AllowanceUnit = preset.AllowanceUnit;
            row.PerChildEntitlement = preset.PerChildEntitlement;
            row.PerChildTotalWeeks = preset.PerChildTotalWeeks;
            row.PerChildWeeksPerYear = preset.PerChildWeeksPerYear;
            row.ChildEligibleUntilAge = preset.ChildEligibleUntilAge;
            row.AccrualNotes = preset.AccrualNotes;
            row.MinNoticeDays = preset.MinNoticeDays;
            row.MaxConsecutiveDays = preset.MaxConsecutiveDays;
            row.HalfDayAllowed = preset.HalfDayAllowed;
            row.AvailableTo = preset.AvailableTo;
            row.MinServiceMonths = preset.MinServiceMonths;
            changed = true;
        }

        if (changed) await context.SaveChangesAsync();
    }

    private static async Task SeedDepartments(AppDbContext context)
    {
        if (context.Departments.Any()) return;

        var departments = new List<Department>
        {
            new Department { Name = "Engineering",       Code = "ENG",  IsActive = true },
            new Department { Name = "Human Resources",   Code = "HR",   IsActive = true },
            new Department { Name = "Finance",           Code = "FIN",  IsActive = true },
            new Department { Name = "Marketing",         Code = "MKT",  IsActive = true },
            new Department { Name = "Operations",        Code = "OPS",  IsActive = true },
        };

        await context.Departments.AddRangeAsync(departments);
        await context.SaveChangesAsync();
    }

    /// <summary>
    /// A <see cref="UserDepartment"/> row means one thing: a department this person
    /// covers beyond their own profile — an extra one for a <b>Manager</b>, the whole
    /// scope for an <b>HR Administrator</b> (whose profile has none). <c>ManagerAccessScopeResolver</c>
    /// reads it for both; nothing reads it for a System Administrator or an Employee.
    ///
    /// So a row for a System Administrator or an Employee changes nothing about what they can
    /// see, while <c>DeleteDepartment</c> still counts it as an "assigned manager"
    /// blocker and no endpoint exists to remove it. That is not a harmless
    /// inconsistency: this seeder used to give the admin account ENG
    /// unconditionally — in every environment, not just demo ones — which left
    /// Engineering permanently undeletable on the deployed site.
    /// Only department-scoped roles get rows now, and
    /// <see cref="RemoveUnscopedUserDepartments"/> clears the ones already
    /// written. See Tests/WorkTrack.Tests/NonManagerUserDepartmentTests.cs.
    /// </summary>
    private static async Task SeedUserDepartments(AppDbContext context)
    {
        // No "already has rows" guard: an existing development database has the demo
        // manager's row and would otherwise never get the demo HR account's, which is
        // that account's entire reach. Assign below is idempotent instead, so a second
        // run writes nothing rather than duplicating what is there.
        var adminUser = context.Users.FirstOrDefault(u => u.Email == SystemAdministratorEmail);
        if (adminUser is null) return;

        var engineering = context.Departments.FirstOrDefault(d => d.Code == "ENG");
        if (engineering is null) return;

        var userDepartments = new List<UserDepartment>();

        // Demo assignments — these users exist only when demo data is enabled, so
        // on a real deployment this seeder now writes nothing at all.
        var alreadyAssigned = context.UserDepartments
            .Select(ud => new { ud.UserId, ud.DepartmentId })
            .AsEnumerable()
            .Select(ud => (ud.UserId, ud.DepartmentId))
            .ToHashSet();

        void Assign(string email, int departmentId)
        {
            var user = context.Users.FirstOrDefault(u => u.Email == email);
            if (user is null) return;

            // Covers both a row already in the database and a repeat inside this run.
            if (!alreadyAssigned.Add((user.Id, departmentId))) return;

            userDepartments.Add(new UserDepartment
            {
                UserId         = user.Id,
                DepartmentId   = departmentId,
                AssignedByUserId = adminUser.Id,
                AssignedAt     = DateTime.UtcNow
            });
        }

        Assign("manager1@annualleave.com", engineering.Id);

        // The demo HR Administrator is scoped to every seeded department: at least
        // one is required to save the account, and "all of them" is what the demo
        // showed before scope existed.
        var hrAdmin = context.Users.FirstOrDefault(u => u.Email == HrAdministratorDemoEmail);
        if (hrAdmin is not null)
        {
            foreach (var department in context.Departments.ToList())
            {
                Assign(HrAdministratorDemoEmail, department.Id);
            }
        }

        if (userDepartments.Count == 0) return;

        await context.UserDepartments.AddRangeAsync(userDepartments);
        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Deletes <see cref="UserDepartment"/> rows whose user holds neither the
    /// Manager nor the HR Administrator role. Runs on every seed run, in every
    /// environment, because the rows are unreachable otherwise: the only
    /// <c>UserDepartments</c> route is a GET, no client code calls even that, and the
    /// sole delete path is a side effect of deleting the user outright. A department
    /// blocked by one of these could not be unblocked by any action an admin was
    /// able to take.
    ///
    /// This is the development half only. <c>Seed:Enabled</c> is false in
    /// <c>appsettings.Production.json</c>, so nothing here runs on the IIS host —
    /// the <c>RemoveNonManagerUserDepartments</c> migration is what repairs a
    /// deployed database, since <c>MigrateAsync</c> runs unconditionally.
    ///
    /// Deleting rather than merely ignoring them is the point. Leaving the row and
    /// narrowing <c>DeleteDepartment</c>'s count instead would just trade the
    /// explained 409 for the generic one, since the foreign key would still refuse
    /// the delete on SaveChanges.
    ///
    /// This also catches a manager demoted through <c>SetAdminUserRoles</c> before
    /// that command learned to clear their rows, and any row that survives a future
    /// path which forgets to.
    /// </summary>
    private static async Task RemoveUnscopedUserDepartments(AppDbContext context)
    {
        // SeedRoles has already run, so this is only empty on a database whose roles
        // failed to seed — in which case nobody is scoped and every row is stale.
        var scopedRoleIds = await context.Roles
            .Where(r => AppRoles.DepartmentScopedRoles.Contains(r.Name!))
            .Select(r => r.Id)
            .ToListAsync();

        var stale = scopedRoleIds.Count == 0
            ? await context.UserDepartments.ToListAsync()
            : await context.UserDepartments
                .Where(ud => !context.UserRoles
                    .Any(ur => ur.UserId == ud.UserId && scopedRoleIds.Contains(ur.RoleId)))
                .ToListAsync();

        if (stale.Count == 0) return;

        context.UserDepartments.RemoveRange(stale);
        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Clears <see cref="EmployeeProfile.DepartmentId"/> on every profile belonging
    /// to a user in the System Administrator role. A System Administrator sees every department, so belonging to
    /// one grants nothing — but the column was a required foreign key, so both write
    /// paths invented a value: the seeder wrote Engineering unconditionally, and the
    /// admin panel substituted "the first active department" for a field it hides.
    ///
    /// The invented assignment counted. It put the admin in that department's
    /// headcount and team strip, in its "not checked in" warning and leave-used
    /// figures, and in <c>DeleteDepartment</c>'s "employee" blocker count — and it
    /// was unreachable, because the Profile section is hidden for System Administrators, so no
    /// action an admin could take would move them out.
    ///
    /// This is the development half only. <c>Seed:Enabled</c> is false in
    /// <c>appsettings.Production.json</c>, so nothing here runs on the IIS host —
    /// the <c>ClearAdminProfileDepartments</c> migration is what repairs a deployed
    /// database, since <c>MigrateAsync</c> runs unconditionally.
    ///
    /// It also catches an Employee or Manager promoted to System Administrator before
    /// <c>EditEmployeeProfileRequestValidator</c> learned to require a blank
    /// department from them, and any row a future path forgets to clear.
    /// </summary>
    private static async Task RemoveAdminProfileDepartments(AppDbContext context)
    {
        // SeedRoles has already run, so this is only empty on a database whose roles
        // failed to seed — in which case nobody is an administrator and there is nothing to
        // repair. Both administrator roles: an HR Administrator has no department either.
        var adminRoleIds = await context.Roles
            .Where(r => AppRoles.Administrators.Contains(r.Name!))
            .Select(r => r.Id)
            .ToListAsync();

        if (adminRoleIds.Count == 0) return;

        var stale = await context.EmployeeProfiles
            .Where(ep => ep.DepartmentId != null
                && context.UserRoles.Any(ur => ur.UserId == ep.UserId && adminRoleIds.Contains(ur.RoleId)))
            .ToListAsync();

        if (stale.Count == 0) return;

        foreach (var profile in stale)
        {
            profile.DepartmentId = null;
        }

        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Every administrator — System or HR — gets a profile row with no department, if
    /// they have none. <c>SeedEmployeeProfiles</c> writes the System Administrator's on a
    /// fresh database and then never runs again, so an administrator account seeded
    /// afterwards (the demo HR Administrator on a database that predates it) would be
    /// left without one, and the pages that read the caller's profile would refuse
    /// them. Runs in every environment, and is a no-op once the rows exist.
    /// </summary>
    private static async Task EnsureAdministratorProfiles(AppDbContext context)
    {
        var adminRoleIds = await context.Roles
            .Where(r => AppRoles.Administrators.Contains(r.Name!))
            .Select(r => r.Id)
            .ToListAsync();

        if (adminRoleIds.Count == 0) return;

        var missing = await context.Users
            .Where(u => context.UserRoles.Any(ur => ur.UserId == u.Id && adminRoleIds.Contains(ur.RoleId))
                && !context.EmployeeProfiles.Any(ep => ep.UserId == u.Id))
            .Select(u => u.Id)
            .ToListAsync();

        if (missing.Count == 0) return;

        var allowance = await context.LeaveTypes
            .Where(lt => lt.AffectsBalance && lt.IsActive && lt.DefaultAllowance > 0)
            .OrderBy(lt => lt.Id)
            .Select(lt => (int?)lt.DefaultAllowance)
            .FirstOrDefaultAsync() ?? 20;

        foreach (var userId in missing)
        {
            context.EmployeeProfiles.Add(new EmployeeProfile
            {
                Id = Guid.NewGuid().ToString(),
                UserId = userId,
                DepartmentId = null,
                ManagerId = null,
                AnnualLeaveEntitlement = allowance,
                LeaveBalance = allowance,
                CreatedAt = DateTime.UtcNow,
            });
        }

        await context.SaveChangesAsync();
    }

    private static async Task SeedEmployeeProfiles(AppDbContext context)
    {
        if (context.EmployeeProfiles.Any()) return;

        var adminUser = context.Users.FirstOrDefault(u => u.Email == SystemAdministratorEmail);
        var engineering = context.Departments.FirstOrDefault(d => d.Code == "ENG");
        var finance = context.Departments.FirstOrDefault(d => d.Code == "FIN");
        if (adminUser is null || engineering is null || finance is null) return;

        // Everyone is seeded on the annual-leave allowance — the one place leave is
        // configured. A literal here would be exactly the second opinion this app spent
        // three settings learning to do without. The fallback covers only the ordering
        // case where leave types have not been seeded yet.
        var allowance = await context.LeaveTypes
            .Where(lt => lt.AffectsBalance && lt.IsActive && lt.DefaultAllowance > 0)
            .OrderBy(lt => lt.Id)
            .Select(lt => (int?)lt.DefaultAllowance)
            .FirstOrDefaultAsync() ?? 20;

        // System Administrator profile — no manager (top of hierarchy), and no department: the role
        // sees every one of them, so belonging to one grants nothing. Giving it
        // Engineering was not inert. It put the admin in that department's headcount
        // and team strip on the Departments panel, in its "not checked in" warning,
        // and in DeleteDepartment's "employee" blocker count — so a department the
        // admin had never worked in could not be deleted, and no field in the panel
        // could move them out, because the Profile section is hidden for System Administrators.
        // The job title went the same way: "Engineering Manager" described the
        // department it invented, not the account. Always seeded.
        var adminProfile = new EmployeeProfile
        {
            Id = Guid.NewGuid().ToString(),
            UserId = adminUser.Id,
            DepartmentId = null,
            ManagerId = null,
            JobTitle = "System Administrator",
            AnnualLeaveEntitlement = allowance,
            CreatedAt = DateTime.UtcNow
        };

        var profiles = new List<EmployeeProfile> { adminProfile };

        // A plausible hire date for the demo staff. Mandatory for an Employee and a
        // Manager, so seeding it is what keeps the demo database saveable: without
        // one, every demo employee is refused the moment an admin opens their record
        // and presses Save. The admin profile above deliberately has none — the rule
        // refuses a System Administrator a start date, the same way it refuses them a department.
        var demoStartDate = DateOnly.FromDateTime(DateTime.UtcNow).AddYears(-2);

        // Demo profiles — only for demo users that were actually seeded.
        EmployeeProfile? AddManager(string email, int departmentId, string jobTitle)
        {
            var user = context.Users.FirstOrDefault(u => u.Email == email);
            if (user is null) return null;
            var profile = new EmployeeProfile
            {
                Id = Guid.NewGuid().ToString(),
                UserId = user.Id,
                DepartmentId = departmentId,
                ManagerId = adminProfile.Id,
                JobTitle = jobTitle,
                EmploymentStartDate = demoStartDate,
                AnnualLeaveEntitlement = allowance,
                CreatedAt = DateTime.UtcNow
            };
            profiles.Add(profile);
            return profile;
        }

        void AddEmployee(string email, int departmentId, string? managerProfileId, string jobTitle)
        {
            var user = context.Users.FirstOrDefault(u => u.Email == email);
            if (user is null) return;
            profiles.Add(new EmployeeProfile
            {
                Id = Guid.NewGuid().ToString(),
                UserId = user.Id,
                DepartmentId = departmentId,
                ManagerId = managerProfileId,
                JobTitle = jobTitle,
                EmploymentStartDate = demoStartDate,
                AnnualLeaveEntitlement = allowance,
                CreatedAt = DateTime.UtcNow
            });
        }

        var manager1Profile = AddManager("manager1@annualleave.com", engineering.Id, "Engineering Team Lead");
        var manager2Profile = AddManager("manager2@annualleave.com", finance.Id, "Finance Team Lead");

        AddEmployee("employee1a@annualleave.com", engineering.Id, manager1Profile?.Id, "Engineer");
        AddEmployee("employee1b@annualleave.com", engineering.Id, manager1Profile?.Id, "Engineer");
        AddEmployee("employee1c@annualleave.com", engineering.Id, manager1Profile?.Id, "Engineer");
        AddEmployee("employee1d@annualleave.com", engineering.Id, manager1Profile?.Id, "Engineer");
        AddEmployee("employee2a@annualleave.com", finance.Id, manager2Profile?.Id, "Accountant");
        AddEmployee("employee2b@annualleave.com", finance.Id, manager2Profile?.Id, "Accountant");
        AddEmployee("employee2c@annualleave.com", finance.Id, manager2Profile?.Id, "Accountant");
        AddEmployee("employee2d@annualleave.com", finance.Id, manager2Profile?.Id, "Accountant");

        await context.EmployeeProfiles.AddRangeAsync(profiles);
        await context.SaveChangesAsync();

        foreach (var profile in profiles)
        {
            await context.Entry(profile).ReloadAsync();
            profile.LeaveBalance = profile.AnnualLeaveEntitlement;
        }

        await context.SaveChangesAsync();
    }

    private static async Task SeedAppSettings(AppDbContext context)
    {
        if (await context.AppSettings.AnyAsync()) return;
        context.AppSettings.Add(new AppSettings
        {
            LeaveYearStartMonth = 1,
            HolidayCountryCode = "CY",
            HolidayCountryName = "Cyprus",
        });
        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Runs on every startup. An entitlement of 0 switches the approval-time balance
    /// check off for that employee (see AnnualLeaveBalanceCalculator), so any profile
    /// sitting at 0 is unpoliced and has to be brought up.
    ///
    /// It is brought up to the annual-leave allowance — the figure every screen quotes
    /// and the only place leave is configured — not to a number written down here. A
    /// hard-coded 20 was exactly the kind of second opinion that let the app disagree
    /// with itself.
    /// </summary>
    private static async Task FixZeroEntitlementProfiles(AppDbContext context)
    {
        var profiles = await context.EmployeeProfiles
            .Where(ep => ep.AnnualLeaveEntitlement == 0)
            .ToListAsync();

        if (profiles.Count == 0) return;

        var allowance = await context.LeaveTypes
            .Where(lt => lt.AffectsBalance && lt.IsActive && lt.DefaultAllowance > 0)
            .OrderBy(lt => lt.Id)
            .Select(lt => (int?)lt.DefaultAllowance)
            .FirstOrDefaultAsync();

        // Nothing configured to bring them up to. Leaving them at 0 is visible on every
        // screen; inventing a number here would not be.
        if (allowance is null) return;

        foreach (var profile in profiles)
        {
            profile.AnnualLeaveEntitlement = allowance.Value;
            profile.LeaveBalance = allowance.Value;
        }

        await context.SaveChangesAsync();
    }

}


