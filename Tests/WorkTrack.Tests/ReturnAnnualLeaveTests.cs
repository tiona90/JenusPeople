using Application.AnnualLeaves.Commands;
using Application.AnnualLeaves.DTOs;
using Application.Core;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// HR's third button beside Approve and Reject: narrow the dates, say why, and
/// hand the request back to the employee to resubmit — e.g. a manager whose leave
/// is one day over her balance.
/// </summary>
public class ReturnAnnualLeaveTests
{
    private const int Dept = 1;
    private const int OtherDept = 2;
    private const int BothStagesType = 1;

    private const string Hr = "u-hr";
    private const string OtherDeptHr = "u-hr-other";
    private const string Manager = "u-mgr";
    private const string CoManager = "u-mgr2";
    private const string Employee = "u-emp";
    private const string SalesEmployee = "u-sales";

    private static readonly DateTime Start = new(2027, 3, 1); // Monday
    private static readonly DateTime End = new(2027, 3, 5);   // Friday

    private static async Task<AppDbContext> WorldAsync(AnnualLeaveStatus status = AnnualLeaveStatus.AwaitingHrApproval)
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, LeaveYearStartMonth = 1 });
        db.Departments.AddRange(
            new Department { Id = Dept, Name = "Engineering", Code = "ENG" },
            new Department { Id = OtherDept, Name = "Sales", Code = "SAL" });
        db.Roles.AddRange(
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() },
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() });
        db.Users.AddRange(
            new User { Id = Hr, UserName = Hr, Email = "hr@t.local", DisplayName = "Helen HR" },
            new User { Id = OtherDeptHr, UserName = OtherDeptHr, Email = "hr2@t.local", DisplayName = "Petros HR" },
            new User { Id = Manager, UserName = Manager, Email = "mgr@t.local", DisplayName = "Nikos Manager" },
            new User { Id = CoManager, UserName = CoManager, Email = "mgr2@t.local", DisplayName = "Eleni Manager" },
            new User { Id = Employee, UserName = Employee, Email = "emp@t.local", DisplayName = "Maria Employee" },
            new User { Id = SalesEmployee, UserName = SalesEmployee, Email = "sales@t.local", DisplayName = "Andreas Sales" });
        db.UserRoles.AddRange(
            new UserRole { UserId = Hr, RoleId = "r-hr" },
            new UserRole { UserId = OtherDeptHr, RoleId = "r-hr" },
            new UserRole { UserId = Manager, RoleId = "r-mgr" },
            new UserRole { UserId = CoManager, RoleId = "r-mgr" });
        db.UserDepartments.AddRange(
            new UserDepartment { UserId = Hr, DepartmentId = Dept },
            new UserDepartment { UserId = OtherDeptHr, DepartmentId = OtherDept });
        db.EmployeeProfiles.AddRange(
            new EmployeeProfile { Id = "p-hr", UserId = Hr, DepartmentId = null, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-mgr", UserId = Manager, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-mgr2", UserId = CoManager, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-emp", UserId = Employee, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 4 },
            new EmployeeProfile { Id = "p-sales", UserId = SalesEmployee, DepartmentId = OtherDept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 });
        db.LeaveTypes.Add(new LeaveType
        {
            Id = BothStagesType, Name = "Annual Leave", IsActive = true, AffectsBalance = true, DefaultAllowance = 20,
            RequiresManagerApproval = true, RequiresHrApproval = true,
        });
        db.AnnualLeaves.AddRange(
            new AnnualLeave
            {
                Id = "L-emp", EmployeeId = Employee, EmployeeProfileId = "p-emp", DepartmentId = Dept,
                LeaveTypeId = BothStagesType, StartDate = Start, EndDate = End, Reason = "Trip",
                Status = status, CreatedAt = DateTime.UtcNow,
            },
            new AnnualLeave
            {
                Id = "L-sales", EmployeeId = SalesEmployee, EmployeeProfileId = "p-sales", DepartmentId = OtherDept,
                LeaveTypeId = BothStagesType, StartDate = Start, EndDate = End, Reason = "Trip",
                Status = AnnualLeaveStatus.Pending, CreatedAt = DateTime.UtcNow,
            },
            new AnnualLeave
            {
                Id = "L-hr", EmployeeId = Hr, EmployeeProfileId = "p-hr", DepartmentId = null,
                LeaveTypeId = BothStagesType, StartDate = Start, EndDate = End, Reason = "Trip",
                Status = AnnualLeaveStatus.AwaitingHrApproval, CreatedAt = DateTime.UtcNow,
            });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static Task<Result<Unit>> ReturnAsync(
        AppDbContext db, FakeEmailService email, string leaveId = "L-emp", string by = Hr, bool asHr = true,
        DateTime? start = null, DateTime? end = null, string comment = "One day over the balance; please take four.",
        bool asManager = false) =>
        new ReturnAnnualLeave.Handler(db, email).Handle(new ReturnAnnualLeave.Command
        {
            LeaveId = leaveId,
            ChangedByUserId = by,
            IsAdmin = asHr,
            IsManager = asManager,
            Request = new ReturnLeaveRequest
            {
                StartDate = start ?? Start,
                EndDate = end ?? End.AddDays(-1),
                Comment = comment,
            },
        }, CancellationToken.None);

    private static Task<AnnualLeave> LeaveAsync(AppDbContext db, string id = "L-emp") =>
        db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == id);

    [Fact]
    public async Task Hr_returns_a_request_awaiting_hr_with_narrower_dates()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var result = await ReturnAsync(db, email);

        Assert.True(result.IsSuccess, result.Error);
        var leave = await LeaveAsync(db);
        Assert.Equal(AnnualLeaveStatus.Returned, leave.Status);
        Assert.Equal(Start, leave.StartDate);
        Assert.Equal(End.AddDays(-1), leave.EndDate);
        Assert.Equal(4m, leave.TotalDays);

        var history = Assert.Single(await db.LeaveStatusHistories.AsNoTracking().ToListAsync());
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, history.OldStatus);
        Assert.Equal(AnnualLeaveStatus.Returned, history.NewStatus);
        Assert.Equal(Hr, history.ChangedByUserId);
        Assert.Contains("One day over the balance", history.Comment);
        Assert.Contains("05 Mar 2027", history.Comment);

        var sent = Assert.Single(email.Sent, m => m.Recipient == "emp@t.local");
        Assert.Equal("Your leave request was returned for changes", sent.Subject);
        Assert.Contains("One day over the balance", sent.HtmlBody);
    }

    [Fact]
    public async Task Hr_return_tells_the_employees_manager_who_approved_it()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var result = await ReturnAsync(db, email);

        Assert.True(result.IsSuccess, result.Error);
        var toManager = Assert.Single(email.Sent, m => m.Recipient == "mgr@t.local");
        Assert.Equal($"{ManagerReversalNotification.ReturnedSubjectPrefix} Maria Employee", toManager.Subject);
        Assert.Contains("returned", toManager.HtmlBody);
        Assert.Contains("01 Mar 2027", toManager.HtmlBody);
        Assert.Contains("One day over the balance", toManager.HtmlBody);
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "hr@t.local");
    }

    [Fact]
    public async Task Return_refuses_dates_outside_the_request()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), end: End.AddDays(1));

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.OutsideRequestMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Return_refuses_an_end_before_the_start()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), start: End, end: Start);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.OutsideRequestMessage, result.Error);
    }

    [Fact]
    public async Task Return_requires_a_justification()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), comment: "   ");

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.JustificationRequiredMessage, result.Error);
    }

    [Fact]
    public async Task Return_refuses_a_request_still_with_the_manager()
    {
        using var db = await WorldAsync(AnnualLeaveStatus.Pending);

        var result = await ReturnAsync(db, new FakeEmailService());

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.NotWithHrMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.Pending, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Return_refuses_an_approved_request()
    {
        using var db = await WorldAsync(AnnualLeaveStatus.Approved);

        var result = await ReturnAsync(db, new FakeEmailService());

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.NotWithHrMessage, result.Error);
    }

    [Fact]
    public async Task A_manager_cannot_return_a_request_that_is_with_hr()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), by: Manager, asHr: false, asManager: true);

        Assert.False(result.IsSuccess);
        Assert.Equal(ApprovalStageRule.AwaitingHrMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task A_manager_returns_a_pending_request_waiting_on_them()
    {
        using var db = await WorldAsync(AnnualLeaveStatus.Pending);
        var email = new FakeEmailService();

        var result = await ReturnAsync(db, email, by: Manager, asHr: false, asManager: true);

        Assert.True(result.IsSuccess, result.Error);
        var leave = await LeaveAsync(db);
        Assert.Equal(AnnualLeaveStatus.Returned, leave.Status);
        Assert.Equal(End.AddDays(-1), leave.EndDate);
        var history = Assert.Single(await db.LeaveStatusHistories.AsNoTracking().ToListAsync());
        Assert.Equal(AnnualLeaveStatus.Pending, history.OldStatus);
        Assert.Equal(Manager, history.ChangedByUserId);
        var sent = Assert.Single(email.Sent, m => m.Recipient == "emp@t.local");
        Assert.Contains("Nikos Manager", sent.HtmlBody);
        // Nothing reached HR's stage, so HR hears nothing.
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "hr@t.local");
    }

    [Fact]
    public async Task A_managers_return_tells_the_other_managers_of_the_department()
    {
        using var db = await WorldAsync(AnnualLeaveStatus.Pending);
        var email = new FakeEmailService();

        var result = await ReturnAsync(db, email, by: Manager, asHr: false, asManager: true);

        Assert.True(result.IsSuccess, result.Error);
        var toCoManager = Assert.Single(email.Sent, m => m.Recipient == "mgr2@t.local");
        Assert.Equal($"{ManagerReversalNotification.ReturnedSubjectPrefix} Maria Employee", toCoManager.Subject);
        Assert.Contains("Nikos Manager", toCoManager.HtmlBody);
        Assert.Contains("One day over the balance", toCoManager.HtmlBody);
        // The manager who returned it is not told what they just did.
        Assert.DoesNotContain(email.Sent, m => m.Recipient == "mgr@t.local");
    }

    [Fact]
    public async Task A_manager_cannot_return_outside_their_department()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), leaveId: "L-sales", by: Manager, asHr: false, asManager: true);

        Assert.False(result.IsSuccess);
        Assert.Equal(AnnualLeaveStatus.Pending, (await LeaveAsync(db, "L-sales")).Status);
    }

    [Fact]
    public async Task Somebody_who_decides_no_leave_cannot_return()
    {
        using var db = await WorldAsync(AnnualLeaveStatus.Pending);

        var result = await ReturnAsync(db, new FakeEmailService(), by: Employee, asHr: false);

        Assert.False(result.IsSuccess);
        Assert.Equal(ReturnAnnualLeave.DecidersOnlyMessage, result.Error);
    }

    [Fact]
    public async Task Hr_cannot_return_their_own_leave()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), leaveId: "L-hr");

        Assert.False(result.IsSuccess);
        Assert.Equal(UpdateLeaveStatus.OwnLeaveMessage, result.Error);
    }

    [Fact]
    public async Task Hr_outside_their_departments_cannot_return()
    {
        using var db = await WorldAsync();

        var result = await ReturnAsync(db, new FakeEmailService(), by: OtherDeptHr);

        Assert.False(result.IsSuccess);
        Assert.Equal(AnnualLeaveStatus.AwaitingHrApproval, (await LeaveAsync(db)).Status);
    }

    [Fact]
    public async Task Return_leaves_the_balance_untouched()
    {
        using var db = await WorldAsync();

        await ReturnAsync(db, new FakeEmailService());

        var profile = await db.EmployeeProfiles.AsNoTracking().FirstAsync(p => p.Id == "p-emp");
        Assert.Equal(4m, profile.LeaveBalance);
    }
}
