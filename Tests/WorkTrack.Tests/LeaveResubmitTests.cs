using Application.AnnualLeaves.Commands;
using Application.AnnualLeaves.DTOs;
using Application.Core;
using AutoMapper;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// A request HR returned (narrower dates + justification) is resubmitted by its
/// owner through the ordinary edit. Inside HR's dates on the same type it goes
/// straight back to HR — the manager already approved a wider range. Anything else
/// starts approval again, as a new request would.
/// </summary>
public class LeaveResubmitTests
{
    private const int Dept = 1;
    private const int BothStagesType = 1;
    private const int OtherBothStagesType = 2;
    private const int PaternityType = 3;
    private const string FirstChild = "c-first";
    private const string SecondChild = "c-second";

    private const string Hr = "u-hr";
    private const string Manager = "u-mgr";
    private const string Employee = "u-emp";
    private const string Colleague = "u-col";

    // HR's returned dates: Mon 1 – Thu 4 March 2027 (the request was Mon–Fri).
    private static readonly DateTime Start = new(2027, 3, 1);
    private static readonly DateTime End = new(2027, 3, 4);

    // A week the manager is away for, well clear of the real calendar.
    private static readonly DateTime AwayFrom = new(2030, 6, 3);
    private static readonly DateTime AwayTo = new(2030, 6, 7);

    private static async Task<AppDbContext> WorldAsync(bool managerAway = false, bool paternity = false, bool managerAwayIn2030 = false,
        bool returnedByManager = false)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, LeaveYearStartMonth = 1 });
        db.Departments.Add(new Department { Id = Dept, Name = "Engineering", Code = "ENG" });
        db.Roles.AddRange(
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() },
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() },
            new Role { Id = "r-emp", Name = AppRoles.Employee, NormalizedName = AppRoles.Employee.ToUpperInvariant() });
        db.Users.AddRange(
            new User { Id = Hr, UserName = Hr, Email = "hr@t.local", DisplayName = "Helen HR" },
            new User { Id = Manager, UserName = Manager, Email = "mgr@t.local", DisplayName = "Nikos Manager" },
            new User { Id = Employee, UserName = Employee, Email = "emp@t.local", DisplayName = "Maria Employee" },
            new User { Id = Colleague, UserName = Colleague, Email = "col@t.local", DisplayName = "Andreas Georgiou" });
        db.UserRoles.AddRange(
            new UserRole { UserId = Hr, RoleId = "r-hr" },
            new UserRole { UserId = Manager, RoleId = "r-mgr" },
            new UserRole { UserId = Employee, RoleId = "r-emp" },
            new UserRole { UserId = Colleague, RoleId = "r-emp" });
        db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = Dept });
        db.EmployeeProfiles.AddRange(
            new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-mgr", UserId = Manager, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-emp", UserId = Employee, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-col", UserId = Colleague, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 });
        db.LeaveTypes.AddRange(
            new LeaveType
            {
                Id = BothStagesType, Name = "Annual Leave", IsActive = true, AffectsBalance = true, DefaultAllowance = 20,
                RequiresManagerApproval = true, RequiresHrApproval = true,
            },
            new LeaveType
            {
                Id = OtherBothStagesType, Name = "Study Leave", IsActive = true, AffectsBalance = false,
                RequiresManagerApproval = true, RequiresHrApproval = true,
            });
        if (paternity)
        {
            db.LeaveTypes.Add(new LeaveType
            {
                Id = PaternityType, Name = SystemLeaveTypes.PaternityLeave, IsActive = true,
                RequiresManagerApproval = true, RequiresHrApproval = true, PerChildEntitlement = true,
                PerChildTotalWeeks = 18, PerChildWeeksPerYear = 5, ChildEligibleUntilAge = 15,
            });
            db.Children.AddRange(
                new Child { Id = FirstChild, EmployeeProfileId = "p-emp", Name = "Eleni", DateOfBirth = new DateOnly(2022, 5, 1) },
                new Child { Id = SecondChild, EmployeeProfileId = "p-emp", Name = "Petros", DateOfBirth = new DateOnly(2025, 9, 1) });
        }
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "L-ret", EmployeeId = Employee, EmployeeProfileId = "p-emp", DepartmentId = Dept,
            LeaveTypeId = paternity ? PaternityType : BothStagesType, ChildId = paternity ? FirstChild : null,
            StartDate = Start, EndDate = End, Reason = "Trip",
            DelegateId = Colleague, Status = AnnualLeaveStatus.Returned, CreatedAt = DateTime.UtcNow,
        });
        if (returnedByManager)
        {
            db.LeaveStatusHistories.Add(new LeaveStatusHistory
            {
                Id = "h-ret", AnnualLeaveId = "L-ret", ChangedByUserId = Manager,
                OldStatus = AnnualLeaveStatus.Pending, NewStatus = AnnualLeaveStatus.Returned,
                Comment = "Take a day less.", ChangedAt = DateTime.UtcNow.AddHours(-1),
            });
        }
        if (managerAwayIn2030)
        {
            db.AnnualLeaves.Add(new AnnualLeave
            {
                Id = "L-mgr-2030", EmployeeId = Manager, EmployeeProfileId = "p-mgr", DepartmentId = Dept,
                LeaveTypeId = BothStagesType, StartDate = AwayFrom, EndDate = AwayTo, Reason = "Away",
                Status = AnnualLeaveStatus.Approved, CreatedAt = DateTime.UtcNow,
            });
        }
        if (managerAway)
        {
            var today = DateTime.UtcNow.Date;
            db.AnnualLeaves.Add(new AnnualLeave
            {
                Id = "L-mgr-away", EmployeeId = Manager, EmployeeProfileId = "p-mgr", DepartmentId = Dept,
                LeaveTypeId = BothStagesType, StartDate = today.AddDays(-1), EndDate = today.AddDays(1), Reason = "Away",
                Status = AnnualLeaveStatus.Approved, CreatedAt = DateTime.UtcNow,
            });
        }
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static Task<Result<Unit>> ResubmitAsync(
        AppDbContext db, FakeEmailService email, DateTime? start = null, DateTime? end = null,
        int typeId = BothStagesType, string by = Employee, bool asManager = false, string? childId = null,
        DateTime? nowUtc = null) =>
        new EditAnnualLeave.Handler(db, email).Handle(new EditAnnualLeave.Command
        {
            ChangedByUserId = by,
            IsManager = asManager,
            NowUtc = nowUtc,
            AnnualLeave = new EditAnnualLeaveRequest
            {
                Id = "L-ret", LeaveTypeId = typeId, StartDate = start ?? Start, EndDate = end ?? End,
                Reason = "Trip", DelegateId = Colleague, ChildId = childId,
            },
        }, CancellationToken.None);

    private static Task<AnnualLeave> LeaveAsync(AppDbContext db) =>
        db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == "L-ret");

    [Fact]
    public async Task Resubmitting_hrs_dates_goes_straight_back_to_hr()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
        var history = Assert.Single(await db.LeaveStatusHistories.AsNoTracking().ToListAsync());
        Assert.Equal(AnnualLeaveStatus.Returned, history.OldStatus);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, history.NewStatus);
        Assert.Equal(Employee, history.ChangedByUserId);
        Assert.Contains(email.Sent, m => m.Recipient == "hr@t.local");
        // The manager approved the wider dates and nothing returns to them, but they
        // are told the request is back with HR inside what they approved.
        var toManager = Assert.Single(email.Sent, m => m.Recipient == "mgr@t.local");
        Assert.Equal($"{ManagerResubmitNotification.SubjectPrefix} Maria Employee", toManager.Subject);
        Assert.Contains("01 Mar 2027", toManager.HtmlBody);
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "emp@t.local");
    }

    [Fact]
    public async Task Whether_the_manager_is_away_is_asked_of_the_seams_today()
    {
        // Wider dates restart approval; on a day the manager is away it goes to HR.
        using var db = await WorldAsync(managerAwayIn2030: true);

        var result = await ResubmitAsync(db, new FakeEmailService(), end: End.AddDays(1), nowUtc: AwayFrom.AddDays(2).AddHours(9));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task A_request_the_manager_returned_goes_back_to_the_manager()
    {
        // Inside the manager's dates, but it was the manager who returned it.
        using var db = await WorldAsync(returnedByManager: true);
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.Pending, (await LeaveAsync(db)).Status);
        var history = await db.LeaveStatusHistories.AsNoTracking()
            .Where(h => h.NewStatus == AnnualLeaveStatus.Pending).SingleAsync();
        Assert.Equal(AnnualLeaveStatus.Returned, history.OldStatus);
        Assert.Equal(LeaveReturnRule.BackToManagerComment, history.Comment);
        var toManager = Assert.Single(email.Sent, m => m.Recipient == "mgr@t.local");
        Assert.Equal("Resubmitted leave request from Maria Employee", toManager.Subject);
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "hr@t.local");
    }

    [Fact]
    public async Task A_request_the_manager_returned_goes_to_hr_while_the_manager_is_away()
    {
        using var db = await WorldAsync(managerAway: true, returnedByManager: true);
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
        Assert.Contains(email.Sent, m => m.Recipient == "hr@t.local");
    }

    [Fact]
    public async Task Resubmitting_for_the_same_child_goes_back_to_hr()
    {
        using var db = await WorldAsync(paternity: true);

        var result = await ResubmitAsync(db, new FakeEmailService(), typeId: PaternityType, childId: FirstChild);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Resubmitting_for_another_child_restarts_with_the_manager()
    {
        // The manager approved leave against the first child's ledger, not the second's.
        using var db = await WorldAsync(paternity: true);
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email, typeId: PaternityType, childId: SecondChild);

        Assert.True(result.IsSuccess, result.Error);
        var leave = await LeaveAsync(db);
        Assert.Equal(SecondChild, leave.ChildId);
        Assert.Equal(AnnualLeaveStatus.Pending, leave.Status);
        Assert.Contains(email.Sent, m => m.Recipient == "mgr@t.local");
    }

    [Fact]
    public async Task Resubmitting_narrower_dates_goes_back_to_hr()
    {
        using var db = await WorldAsync();

        var result = await ResubmitAsync(db, new FakeEmailService(), start: Start.AddDays(1));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Resubmitting_wider_dates_restarts_with_the_manager()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email, end: End.AddDays(1));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.Pending, (await LeaveAsync(db)).Status);
        var toManager = Assert.Single(email.Sent, m => m.Recipient == "mgr@t.local");
        Assert.Equal("Resubmitted leave request from Maria Employee", toManager.Subject);
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "hr@t.local");
    }

    [Fact]
    public async Task Resubmitting_on_another_type_restarts_approval()
    {
        using var db = await WorldAsync();

        var result = await ResubmitAsync(db, new FakeEmailService(), typeId: OtherBothStagesType);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.Pending, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Wider_dates_with_every_manager_away_go_to_hr()
    {
        using var db = await WorldAsync(managerAway: true);
        var email = new FakeEmailService();

        var result = await ResubmitAsync(db, email, end: End.AddDays(1));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
        Assert.Contains(email.Sent, m => m.Recipient == "hr@t.local");
        // Rerouted past an absent manager, as at filing: they are not mailed.
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "mgr@t.local");
    }

    [Fact]
    public async Task A_manager_cannot_edit_a_returned_request_of_their_team()
    {
        using var db = await WorldAsync();

        var result = await ResubmitAsync(db, new FakeEmailService(), by: Manager, asManager: true);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.ReturnedToEmployeeMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.Returned, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Filing_a_new_request_still_emails_the_manager()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var result = await new CreateAnnualLeave.Handler(db, new MapperConfiguration(cfg => cfg.AddProfile<MappingProfiles>(), NullLoggerFactory.Instance).CreateMapper(), email).Handle(new CreateAnnualLeave.Command
        {
            AnnualLeave = new CreateAnnualLeaveRequest
            {
                EmployeeId = Employee, LeaveTypeId = BothStagesType,
                StartDate = new DateTime(2027, 6, 7), EndDate = new DateTime(2027, 6, 8),
                Reason = "Wedding", DelegateId = Colleague,
            },
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var toManager = Assert.Single(email.Sent, m => m.Recipient == "mgr@t.local");
        Assert.Equal("New leave request from Maria Employee", toManager.Subject);
    }
}
