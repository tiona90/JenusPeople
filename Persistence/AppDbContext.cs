using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Domain;
using Domain.Services;

namespace Persistence;

public class AppDbContext : IdentityDbContext<
    User,
    Role,
    string,
    IdentityUserClaim<string>,
    UserRole,
    IdentityUserLogin<string>,
    IdentityRoleClaim<string>,
    IdentityUserToken<string>>
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<AuditLog> AuditLogs { get; set; }
    public DbSet<AppSettings> AppSettings { get; set; }
    public DbSet<AnnualLeave> AnnualLeaves { get; set; }
    public DbSet<LeaveType> LeaveTypes { get; set; }
    public DbSet<Department> Departments { get; set; }
    public DbSet<UserDepartment> UserDepartments { get; set; }
    public DbSet<EmployeeProfile> EmployeeProfiles { get; set; }
    public DbSet<LeaveStatusHistory> LeaveStatusHistories { get; set; }
    public DbSet<Project> Projects { get; set; }
    public DbSet<Timesheet> Timesheets { get; set; }
    public DbSet<TimesheetEntry> TimesheetEntries { get; set; }
    public DbSet<TimesheetStatusHistory> TimesheetStatusHistories { get; set; }
    public DbSet<AttendanceEvent> AttendanceEvents { get; set; }
    public DbSet<PublicHoliday> PublicHolidays { get; set; }
    public DbSet<ProjectActivityType> ProjectActivityTypes { get; set; }
    public DbSet<ProjectActivityAssignment> ProjectActivityAssignments { get; set; }
    public DbSet<ProjectDepartment> ProjectDepartments { get; set; }
    public DbSet<ProjectComponent> ProjectComponents { get; set; }
    public DbSet<ProjectComponentAssignment> ProjectComponentAssignments { get; set; }
    public DbSet<ProjectType> ProjectTypes { get; set; }
    public DbSet<ProjectTypeAssignment> ProjectTypeAssignments { get; set; }
    public DbSet<StoredFile> StoredFiles { get; set; }
    public DbSet<Child> Children { get; set; }
    public DbSet<SystemError> SystemErrors { get; set; }
    public DbSet<ReminderRun> ReminderRuns { get; set; }
    public DbSet<WorkTask> WorkTasks { get; set; }
    public DbSet<WorkTaskAssignee> WorkTaskAssignees { get; set; }
    public DbSet<WorkTaskAttachment> WorkTaskAttachments { get; set; }
    public DbSet<WorkTaskSettings> WorkTaskSettings { get; set; }
    public DbSet<TimesheetEntryActivityType> TimesheetEntryActivityTypes { get; set; }
    public DbSet<TeamsUserLink> TeamsUserLinks { get; set; }

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<User>(entity =>
        {
            // A database default, not just a CLR one: it is what backfills every
            // account that predates the column, so an existing user is active
            // rather than locked out by the migration that adds it.
            entity.Property(e => e.IsActive)
                .HasDefaultValue(true);
        });

        builder.Entity<StoredFile>(entity =>
        {
            entity.Property(e => e.Id)
                .HasMaxLength(450)
                .IsRequired();

            entity.Property(e => e.FileName)
                .HasMaxLength(260)
                .IsRequired();

            entity.Property(e => e.ContentType)
                .HasMaxLength(150)
                .IsRequired();

            // Base64 SHA-256 is always 44 characters.
            entity.Property(e => e.Sha256)
                .HasMaxLength(64)
                .IsRequired();

            entity.Property(e => e.UploadedById)
                .HasMaxLength(450)
                .IsRequired();

            entity.Property(e => e.Content)
                .IsRequired();

            // Deleting a user must not cascade away files still referenced by an
            // AnnualLeave row that outlives them (leave history is kept for audit).
            entity.HasOne(e => e.UploadedBy)
                .WithMany()
                .HasForeignKey(e => e.UploadedById)
                .OnDelete(DeleteBehavior.Restrict);

            // The evidence authorization path looks a file up by purpose, and the
            // orphan-cleanup story (deferred) will want it by age.
            entity.HasIndex(e => new { e.Purpose, e.CreatedAt });
        });

        builder.Entity<TimesheetStatusHistory>(entity =>
        {
            entity.Property(e => e.Id)
                .HasMaxLength(450)
                .IsRequired();

            entity.Property(e => e.TimesheetId)
                                .HasMaxLength(450)
                                .IsRequired();

            entity.Property(e => e.ChangedByUserId)
                                .HasMaxLength(450)
                                .IsRequired();

            entity.Property(e => e.FromStatus)
                                .IsRequired();

            entity.Property(e => e.ToStatus)
                                .IsRequired();

            entity.Property(e => e.Comment)
                                .HasMaxLength(500);

            entity.Property(e => e.ChangedAt)
                                .IsRequired();

            entity.HasOne(e => e.Timesheet)
                                .WithMany(t => t.StatusHistory)
                                .HasForeignKey(e => e.TimesheetId)
                                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.ChangedByUser)
                                .WithMany()
                                .HasForeignKey(e => e.ChangedByUserId)
                                .OnDelete(DeleteBehavior.Restrict);

            entity.HasIndex(e => e.TimesheetId);
        });

        builder.Entity<TimesheetEntry>(entity =>
        {
            entity.Property(e => e.Id)
                .HasMaxLength(450)
                .IsRequired();

            entity.Property(e => e.TimesheetId)
                .HasMaxLength(450)
                .IsRequired();

            entity.Property(e => e.ProjectId)
                .IsRequired();

            entity.Property(e => e.Date)
                .IsRequired();

            entity.Property(e => e.HoursWorked)
                .HasColumnType("decimal(4,2)")
                .IsRequired();

            entity.Property(e => e.Notes)
                .HasMaxLength(TimesheetEntry.NotesMaxLength);

            entity.HasOne(e => e.Timesheet)
                .WithMany(t => t.Entries)
                .HasForeignKey(e => e.TimesheetId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.Project)
                .WithMany(p => p.TimesheetEntries)
                .HasForeignKey(e => e.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);

            // Restrict, like the activity above: a type stamped on real entries
            // must not vanish because someone tidied the catalogue. Deleting a
            // type projects still carry is already refused in DeleteProjectType;
            // this extends the same protection to logged time.
            entity.HasOne(e => e.ProjectType)
                .WithMany()
                .HasForeignKey(e => e.ProjectTypeId)
                .OnDelete(DeleteBehavior.Restrict);

            // Restrict for the same reason as the two above: logged time keeps
            // the component it was recorded against.
            entity.HasOne(e => e.ProjectComponent)
                .WithMany()
                .HasForeignKey(e => e.ProjectComponentId)
                .OnDelete(DeleteBehavior.Restrict);

            // SetNull, unlike the catalogue links above: a task is a to-do, not a
            // classification, and deleting one must not delete or block the hours
            // logged against it. WorkTask's own foreign keys are all Restrict, so
            // this adds no second cascade path.
            entity.HasOne(e => e.WorkTask)
                .WithMany(t => t.TimesheetEntries)
                .HasForeignKey(e => e.WorkTaskId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasIndex(e => e.TimesheetId);
            entity.HasIndex(e => e.WorkTaskId);
        });

        builder.Entity<TimesheetEntryActivityType>(entity =>
        {
            entity.HasKey(e => new { e.EntryId, e.ActivityTypeId });
            entity.HasOne(e => e.Entry)
                .WithMany(e => e.ActivityTypes)
                .HasForeignKey(e => e.EntryId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.ActivityType)
                .WithMany()
                .HasForeignKey(e => e.ActivityTypeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Timesheet>(entity =>
        {
            entity.Property(t => t.Id).HasMaxLength(450).IsRequired();
            entity.Property(t => t.EmployeeProfileId).HasMaxLength(450).IsRequired();
            // Optional: a System Administrator has no department to file under. Restrict stays —
            // a department with timesheets against it still cannot be deleted.
            entity.Property(t => t.PeriodStart).IsRequired();
            entity.Property(t => t.PeriodEnd).IsRequired();
            entity.Property(t => t.TotalHours).HasColumnType("decimal(5,2)").IsRequired();
            entity.Property(t => t.Status).IsRequired();
            entity.Property(t => t.ApproverId).HasMaxLength(450);
            entity.Property(t => t.CreatedAt).HasDefaultValueSql("SYSUTCDATETIME()").IsRequired();
            entity.HasIndex(t => t.EmployeeProfileId);
            entity.HasIndex(t => t.DepartmentId);
            // One timesheet per employee per period. Both insert paths already
            // assume this — CreateTimesheet checked nothing at all, and
            // GenerateDraft reuses an existing row for the period — but two
            // concurrent creates could still both get past their own checks and
            // land duplicates. The database is the only place that can settle it.
            entity.HasIndex(t => new { t.EmployeeProfileId, t.PeriodStart })
                .IsUnique()
                .HasDatabaseName("IX_Timesheets_EmployeeProfileId_PeriodStart_Unique");
            entity.HasOne(t => t.Employee).WithMany(e => e.Timesheets).HasForeignKey(t => t.EmployeeProfileId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(t => t.Department).WithMany(d => d.Timesheets).HasForeignKey(t => t.DepartmentId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(t => t.Approver).WithMany(u => u.ApprovedTimesheets).HasForeignKey(t => t.ApproverId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<UserRole>(entity =>
        {
            entity.HasKey(ur => new { ur.UserId, ur.RoleId });
            entity.HasOne(ur => ur.User).WithMany(u => u.UserRoles).HasForeignKey(ur => ur.UserId).IsRequired();
            entity.HasOne(ur => ur.Role).WithMany(r => r.UserRoles).HasForeignKey(ur => ur.RoleId).IsRequired();
            entity.ToTable("AspNetUserRoles");
        });

        builder.Entity<UserDepartment>(entity =>
        {
            entity.HasKey(ud => new { ud.UserId, ud.DepartmentId });
            entity.HasOne(ud => ud.User).WithMany(u => u.UserDepartments).HasForeignKey(ud => ud.UserId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(ud => ud.AssignedByUser).WithMany(u => u.AssignedUserDepartments).HasForeignKey(ud => ud.AssignedByUserId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(ud => ud.Department).WithMany(d => d.UserDepartments).HasForeignKey(ud => ud.DepartmentId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<AnnualLeave>(entity =>
        {
            // Stored as its int value, and LeaveDuration.Full is 0 — so every row
            // written before the column existed reads as a full day, which is what
            // it was charged as.
            entity.Property(al => al.Duration)
                .HasDefaultValue(LeaveDuration.Full)
                .IsRequired();

            entity.HasOne(al => al.Employee)
                .WithMany()
                .HasForeignKey(al => al.EmployeeId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(al => al.ApprovedBy)
                .WithMany()
                .HasForeignKey(al => al.ApprovedById)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(al => al.Delegate)
                .WithMany()
                .HasForeignKey(al => al.DelegateId)
                .OnDelete(DeleteBehavior.Restrict);

            // The handover for the delegate. Both nullable: a System Administrator's own leave
            // names no delegate, and every row predating the columns has neither.
            entity.Property(al => al.CoverageNote).HasMaxLength(1000);
            entity.Property(al => al.CoverageAttachmentUrl).HasMaxLength(2048);

            // Restrict, not Cascade: a child's row carries the ledger proving how
            // much per-child leave was taken for them, so deleting the child must
            // not erase it. DeleteChild refuses while any leave references the row.
            entity.HasOne(al => al.Child)
                .WithMany(c => c.LeaveRequests)
                .HasForeignKey(al => al.ChildId)
                .OnDelete(DeleteBehavior.Restrict);

            // The per-child ledger totals approved leave for one child, all time and
            // per leave year, on every create, edit and approval — the same access
            // pattern the EmployeeId index above serves for the pooled balance.
            entity.HasIndex(al => new { al.ChildId, al.Status, al.StartDate, al.EndDate })
                .HasDatabaseName("IX_AnnualLeaves_ChildId_Status_StartDate_EndDate");

            // AnnualLeaveBalanceCalculator totals an employee's approved leave over
            // a leave year on every create, edit and status change, and had only the
            // single-column EmployeeId FK index to work from — so it read every leave
            // that employee has ever taken and filtered the rest in the engine.
            //
            // Equality on EmployeeId and Status, then the range on StartDate; EndDate
            // rides along so the second date predicate is answered from the index
            // rather than a lookup.
            entity.HasIndex(al => new { al.EmployeeId, al.Status, al.StartDate, al.EndDate })
                .HasDatabaseName("IX_AnnualLeaves_EmployeeId_Status_StartDate_EndDate");
        });

        builder.Entity<AttendanceEvent>(entity =>
        {
            entity.Property(e => e.Id).HasMaxLength(450).IsRequired();
            entity.Property(e => e.EmployeeProfileId).HasMaxLength(450).IsRequired();
            entity.Property(e => e.At).IsRequired();
            entity.Property(e => e.Type).IsRequired();
            entity.HasIndex(e => new { e.EmployeeProfileId, e.At });
            entity.HasOne(e => e.Employee)
                .WithMany()
                .HasForeignKey(e => e.EmployeeProfileId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PublicHoliday>(entity =>
        {
            entity.Property(e => e.CountryCode).HasMaxLength(2).IsRequired();
            entity.Property(e => e.LocalName).HasMaxLength(200).IsRequired();
            entity.Property(e => e.EnglishName).HasMaxLength(200).IsRequired();
            entity.HasIndex(e => new { e.CountryCode, e.Year });
            entity.HasIndex(e => new { e.CountryCode, e.Date }).IsUnique();
        });

        builder.Entity<LeaveType>(entity =>
        {
            entity.Property(lt => lt.Name).IsRequired().HasMaxLength(100);
            entity.Property(lt => lt.Icon).HasMaxLength(16).HasDefaultValue("🏷️");
            entity.Property(lt => lt.ColorKey).HasMaxLength(30).HasDefaultValue("default");
            entity.Property(lt => lt.Description).HasMaxLength(300).HasDefaultValue(string.Empty);
            entity.Property(lt => lt.Paid).HasDefaultValue(true);
            entity.Property(lt => lt.AttachmentPolicy).HasDefaultValue(AttachmentPolicy.None);
            entity.Property(lt => lt.DefaultAllowance).HasDefaultValue(0);
            entity.Property(lt => lt.AllowanceUnit).HasMaxLength(30).HasDefaultValue("days/year");
            entity.Property(lt => lt.AccrualNotes).HasMaxLength(250).HasDefaultValue(string.Empty);
            entity.Property(lt => lt.MinNoticeDays).HasDefaultValue(0);
            entity.Property(lt => lt.MaxConsecutiveDays).HasDefaultValue(0);
            entity.Property(lt => lt.HalfDayAllowed).HasDefaultValue(false);
            entity.Property(lt => lt.AvailableTo).HasDefaultValue(GenderAvailability.Both);
            entity.Property(lt => lt.PerChildEntitlement).HasDefaultValue(false);
            entity.Property(lt => lt.PerChildTotalWeeks).HasDefaultValue(0);
            // Nullable on purpose: null is "the same as the first child", which is
            // what every row predating the columns means. No default and no backfill.
            entity.Property(lt => lt.PerChildTotalWeeksSecondChild);
            entity.Property(lt => lt.PerChildTotalWeeksThirdChildOnwards);
            entity.Property(lt => lt.PerChildWeeksPerYear).HasDefaultValue(0);
            entity.Property(lt => lt.ChildEligibleUntilAge).HasDefaultValue(0);
        });

        builder.Entity<ProjectActivityType>(entity =>
        {
            entity.Property(a => a.Name).IsRequired().HasMaxLength(100);
            entity.Property(a => a.Description).HasMaxLength(300).HasDefaultValue(string.Empty);
            entity.Property(a => a.Icon).HasMaxLength(16).HasDefaultValue("🏷️");
            entity.Property(a => a.ColorKey).HasMaxLength(30).HasDefaultValue("default");
            entity.Property(a => a.IsActive).HasDefaultValue(true);
            entity.HasIndex(a => a.Name).IsUnique();
        });

        builder.Entity<ProjectComponent>(entity =>
        {
            entity.Property(c => c.Name).IsRequired().HasMaxLength(100);
            entity.Property(c => c.Description).HasMaxLength(300).HasDefaultValue(string.Empty);
            entity.Property(c => c.Icon).HasMaxLength(16).HasDefaultValue("🧩");
            entity.Property(c => c.ColorKey).HasMaxLength(30).HasDefaultValue("default");
            entity.Property(c => c.IsActive).HasDefaultValue(true);
            entity.HasIndex(c => c.Name).IsUnique();
        });

        builder.Entity<ProjectType>(entity =>
        {
            entity.Property(t => t.Name).IsRequired().HasMaxLength(100);
            entity.Property(t => t.Description).HasMaxLength(300).HasDefaultValue(string.Empty);
            entity.Property(t => t.Icon).HasMaxLength(16).HasDefaultValue("🗂️");
            entity.Property(t => t.ColorKey).HasMaxLength(30).HasDefaultValue("default");
            entity.Property(t => t.IsActive).HasDefaultValue(true);
            entity.HasIndex(t => t.Name).IsUnique();
        });

        builder.Entity<Project>(entity =>
        {
            entity.Property(p => p.Name)
                .IsRequired()
                .HasMaxLength(150);

            entity.Property(p => p.Code)
                .IsRequired()
                .HasMaxLength(20);

            entity.Property(p => p.IsActive)
                .HasDefaultValue(true)
                .IsRequired();

            entity.Property(p => p.CreatedAt)
                .HasDefaultValueSql("SYSUTCDATETIME()")
                .IsRequired();

            entity.HasIndex(p => p.Name)
                .IsUnique();

            entity.HasIndex(p => p.Code)
                .IsUnique();

            entity.Property(p => p.Description).HasMaxLength(500).HasDefaultValue(string.Empty);
            entity.Property(p => p.Status).HasDefaultValue(ProjectStatus.Active);
            entity.Property(p => p.ColorKey).HasMaxLength(8).HasDefaultValue("p1");
            entity.Property(p => p.Icon).HasMaxLength(16).HasDefaultValue("📁");
            entity.Property(p => p.IsDeleted).HasDefaultValue(false).IsRequired();
            entity.HasQueryFilter(p => !p.IsDeleted);
        });

        builder.Entity<ProjectDepartment>(entity =>
        {
            entity.HasKey(a => new { a.ProjectId, a.DepartmentId });

            entity.HasOne(a => a.Project)
                .WithMany(p => p.DepartmentAssignments)
                .HasForeignKey(a => a.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);

            // Restricted, not cascaded: dropping a department must not silently
            // strip it from a project and leave one with none, which is a project
            // nobody can see. DeleteDepartment reports it as a conflict instead.
            entity.HasOne(a => a.Department)
                .WithMany(d => d.ProjectAssignments)
                .HasForeignKey(a => a.DepartmentId)
                .OnDelete(DeleteBehavior.Restrict);

            // Mirrors the filter on Project itself, so a soft-deleted project's
            // assignments leave scope with it.
            entity.HasQueryFilter(a => !a.Project!.IsDeleted);
        });

        builder.Entity<ProjectActivityAssignment>(entity =>
        {
            entity.HasKey(a => new { a.ProjectId, a.ActivityTypeId });

            entity.HasOne(a => a.Project)
                .WithMany(p => p.ActivityAssignments)
                .HasForeignKey(a => a.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(a => a.ActivityType)
                .WithMany(t => t.ProjectAssignments)
                .HasForeignKey(a => a.ActivityTypeId)
                .OnDelete(DeleteBehavior.Cascade);

            // Mirrors the filter on Project itself, so a soft-deleted project's
            // assignments leave scope with it instead of lingering in the counts.
            entity.HasQueryFilter(a => !a.Project!.IsDeleted);
        });

        builder.Entity<ProjectComponentAssignment>(entity =>
        {
            entity.HasKey(a => new { a.ProjectId, a.ComponentId });

            entity.HasOne(a => a.Project)
                .WithMany(p => p.ComponentAssignments)
                .HasForeignKey(a => a.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(a => a.Component)
                .WithMany(c => c.ProjectAssignments)
                .HasForeignKey(a => a.ComponentId)
                .OnDelete(DeleteBehavior.Cascade);

            // Mirrors the filter on Project itself, so a soft-deleted project's
            // assignments leave scope with it instead of lingering in the counts.
            entity.HasQueryFilter(a => !a.Project!.IsDeleted);
        });

        builder.Entity<ProjectTypeAssignment>(entity =>
        {
            entity.HasKey(a => new { a.ProjectId, a.ProjectTypeId });

            entity.HasOne(a => a.Project)
                .WithMany(p => p.TypeAssignments)
                .HasForeignKey(a => a.ProjectId)
                .OnDelete(DeleteBehavior.Cascade);

            // Restricted on this side, unlike a component assignment: a project's
            // types are the classification an admin chose for it, so removing one
            // from the catalogue has to be refused while projects still carry it
            // rather than silently reclassifying them. DeleteProjectType checks
            // first and returns a Conflict with the count; this is the backstop if
            // anything gets past it.
            entity.HasOne(a => a.ProjectType)
                .WithMany(t => t.ProjectAssignments)
                .HasForeignKey(a => a.ProjectTypeId)
                .OnDelete(DeleteBehavior.Restrict);

            // Mirrors the filter on Project itself, so a soft-deleted project's
            // assignments leave scope with it instead of lingering in the counts.
            entity.HasQueryFilter(a => !a.Project!.IsDeleted);
        });

        builder.Entity<EmployeeProfile>(entity =>
        {
            entity.Property(e => e.IsDeleted).HasDefaultValue(false).IsRequired();
            entity.HasQueryFilter(e => !e.IsDeleted);

            // Fractional because a half day costs 0.5. decimal(5,2) matches
            // Timesheet.TotalHours; the scale only ever carries a .5, but the width
            // leaves room for an allowance far larger than anyone grants.
            entity.Property(e => e.LeaveBalance)
                .HasColumnType("decimal(5,2)")
                .IsRequired();

            // Spelled out because the convention default moves when DepartmentId
            // becomes optional: a required foreign key gets Cascade, an optional one
            // does not. Restrict is what this relationship should have said all
            // along — DeleteDepartment's whole design is to count every reference
            // and explain what to reassign, and cascading here would instead delete
            // people's profiles out from under their leave and timesheet history
            // (both Restrict, so the cascade could only ever have failed anyway).
            entity.HasOne(e => e.Department)
                .WithMany(d => d.EmployeeProfiles)
                .HasForeignKey(e => e.DepartmentId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<Child>(entity =>
        {
            entity.Property(c => c.Id).HasMaxLength(450).IsRequired();
            entity.Property(c => c.EmployeeProfileId).HasMaxLength(450).IsRequired();
            entity.Property(c => c.Name).HasMaxLength(100).IsRequired();
            entity.Property(c => c.DateOfBirth).IsRequired();

            entity.HasIndex(c => c.EmployeeProfileId);

            entity.HasOne(c => c.EmployeeProfile)
                .WithMany(ep => ep.Children)
                .HasForeignKey(c => c.EmployeeProfileId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<SystemError>(entity =>
        {
            entity.Property(e => e.Source).IsRequired().HasMaxLength(SystemError.SourceMaxLength);
            entity.Property(e => e.ExceptionType).IsRequired().HasMaxLength(SystemError.ExceptionTypeMaxLength);
            entity.Property(e => e.Message).IsRequired().HasMaxLength(SystemError.MessageMaxLength);
            entity.Property(e => e.CorrelationId).HasMaxLength(SystemError.CorrelationIdMaxLength);
            // The bell reads newest-first by last occurrence; the notifier finds the
            // row to bump by source + type.
            entity.HasIndex(e => e.LastOccurredAtUtc);
            entity.HasIndex(e => new { e.Source, e.ExceptionType });
        });

        builder.Entity<TeamsUserLink>(entity =>
        {
            // One link per account. Cascade, unlike most FKs onto User: the link is
            // the user's own and means nothing without them, so DeleteAdminUser
            // needs no clean-up step for it.
            entity.HasKey(e => e.UserId);
            entity.Property(e => e.UserId).HasMaxLength(450);
            entity.HasOne(e => e.User).WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.Property(e => e.AadObjectId).IsRequired().HasMaxLength(TeamsUserLink.IdMaxLength);
            entity.HasIndex(e => e.AadObjectId).IsUnique();
            entity.Property(e => e.TeamsUserId).IsRequired().HasMaxLength(TeamsUserLink.IdMaxLength);
            entity.Property(e => e.TenantId).IsRequired().HasMaxLength(TeamsUserLink.IdMaxLength);
            entity.Property(e => e.ConversationId).IsRequired().HasMaxLength(TeamsUserLink.IdMaxLength);
            entity.Property(e => e.ServiceUrl).IsRequired().HasMaxLength(TeamsUserLink.ServiceUrlMaxLength);
        });

        builder.Entity<ReminderRun>(entity =>
        {
            // One row per reminder, keyed by its catalogue id; the runner upserts it.
            entity.HasKey(e => e.ReminderId);
            entity.Property(e => e.ReminderId).HasMaxLength(ReminderRun.ReminderIdMaxLength);
            entity.Property(e => e.Outcome).IsRequired().HasMaxLength(ReminderRun.OutcomeMaxLength);
        });

        builder.Entity<WorkTask>(entity =>
        {
            entity.Property(t => t.Title).IsRequired().HasMaxLength(WorkTask.TitleMaxLength);
            entity.Property(t => t.Description).HasMaxLength(WorkTask.DescriptionMaxLength);
            entity.Property(t => t.CreatedById).IsRequired().HasMaxLength(450);

            // All Restrict: DeleteDepartment counts tasks as a blocker, and
            // DeleteAdminUser (plus DbInitializer.CleanupUserDependencies) removes
            // or hands back a leaver's tasks before the user row goes.
            entity.HasOne(t => t.Department)
                .WithMany()
                .HasForeignKey(t => t.DepartmentId)
                .OnDelete(DeleteBehavior.Restrict);
            // Projects are soft-deleted, so this never has to be unpicked; Restrict
            // keeps it that way should a hard delete ever appear.
            entity.HasOne(t => t.Project)
                .WithMany()
                .HasForeignKey(t => t.ProjectId)
                .OnDelete(DeleteBehavior.Restrict);
            // SetNull, unlike the rest: the type is a default for the timesheet rows,
            // not a record of work done, so deleting it from the catalogue just
            // leaves the task unclassified.
            entity.HasOne(t => t.ProjectType)
                .WithMany()
                .HasForeignKey(t => t.ProjectTypeId)
                .OnDelete(DeleteBehavior.SetNull);
            entity.HasOne(t => t.CreatedBy)
                .WithMany()
                .HasForeignKey(t => t.CreatedById)
                .OnDelete(DeleteBehavior.Restrict);

            entity.Property(t => t.ConfirmedById).HasMaxLength(450);
            entity.Property(t => t.SentBackReason).HasMaxLength(WorkTask.SentBackReasonMaxLength);
            // Restrict like the others: DeleteAdminUser (and its DbInitializer mirror)
            // nulls it before the user row goes.
            entity.HasOne(t => t.ConfirmedBy)
                .WithMany()
                .HasForeignKey(t => t.ConfirmedById)
                .OnDelete(DeleteBehavior.Restrict);

            // The list reads by department; the tabs by person.
            entity.HasIndex(t => new { t.DepartmentId, t.Status });
            entity.HasIndex(t => t.CreatedById);
        });

        builder.Entity<WorkTaskAssignee>(entity =>
        {
            entity.HasKey(a => new { a.WorkTaskId, a.UserId });
            entity.Property(a => a.UserId).HasMaxLength(450);

            entity.HasOne(a => a.WorkTask)
                .WithMany(t => t.Assignees)
                .HasForeignKey(a => a.WorkTaskId)
                .OnDelete(DeleteBehavior.Cascade);
            // Restrict: DeleteAdminUser and DbInitializer.CleanupUserDependencies
            // remove a leaver's rows before the user goes.
            entity.HasOne(a => a.User)
                .WithMany()
                .HasForeignKey(a => a.UserId)
                .OnDelete(DeleteBehavior.Restrict);

            // "Assigned to me" and the user-delete sweep read by person.
            entity.HasIndex(a => a.UserId);
        });

        builder.Entity<WorkTaskAttachment>(entity =>
        {
            entity.Property(a => a.StoredFileId).IsRequired().HasMaxLength(450);

            // Both cascade. A task going takes its attachment rows, but not the
            // files: DeleteWorkTask and the user-delete sweeps remove those, and a
            // file going takes its row.
            entity.HasOne(a => a.WorkTask)
                .WithMany(t => t.Attachments)
                .HasForeignKey(a => a.WorkTaskId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(a => a.StoredFile)
                .WithMany()
                .HasForeignKey(a => a.StoredFileId)
                .OnDelete(DeleteBehavior.Cascade);

            // One file is attached once; GetStoredFile finds the task by file.
            entity.HasIndex(a => a.StoredFileId).IsUnique();
            entity.HasIndex(a => a.WorkTaskId);
        });

        builder.Entity<WorkTaskSettings>(entity =>
        {
            // One row, and the migration inserts it: the seeder does not run on the deployed host.
            entity.Property(s => s.Id).ValueGeneratedNever();
            entity.HasData(new Domain.WorkTaskSettings { Id = Domain.WorkTaskSettings.SingletonId });
        });

        builder.Entity<AuditLog>(entity =>
        {
            entity.Property(a => a.EntityName).IsRequired().HasMaxLength(100);
            entity.Property(a => a.EntityId).IsRequired().HasMaxLength(450);
            entity.Property(a => a.Action).IsRequired();
            entity.Property(a => a.Changes).IsRequired();
            entity.Property(a => a.UserId).HasMaxLength(450);
            entity.Property(a => a.Timestamp).HasDefaultValueSql("SYSUTCDATETIME()").IsRequired();
            entity.HasIndex(a => new { a.EntityName, a.EntityId });
            entity.HasIndex(a => a.Timestamp);
            entity.HasOne(a => a.User)
                .WithMany()
                .HasForeignKey(a => a.UserId)
                .OnDelete(DeleteBehavior.SetNull);
        });
    }
}
