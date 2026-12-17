using Application.AnnualLeaves.Commands;
using Application.AnnualLeaves.DTOs;
using Domain;
using Microsoft.EntityFrameworkCore;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// HR can send a leave back to the employee with new dates ("Returned"). While it
/// is there nobody decides it — it waits for the employee to resubmit or withdraw —
/// but its days still count against an overlapping request.
/// </summary>
public class LeaveReturnRuleTests
{
    private const int Dept = 1;
    private const int AnnualType = 1;
    private const int SickType = 2;

    private const string Manager = "u-mgr";
    private const string Employee = "u-emp";
    private const string Hr = "u-hr";

    private static readonly DateTime Start = new(2027, 3, 1); // Monday
    private static readonly DateTime End = new(2027, 3, 5);   // Friday

    private static async Task<AppDbContext> WorldAsync()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, LeaveYearStartMonth = 1 });
        db.Departments.Add(new Department { Id = Dept, Name = "Engineering", Code = "ENG" });
        db.Roles.AddRange(
            new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() },
            new Role { Id = "r-hr", Name = AppRoles.HrAdministrator, NormalizedName = AppRoles.HrAdministrator.ToUpperInvariant() });
        db.Users.AddRange(
            new User { Id = Manager, UserName = Manager, Email = "mgr@t.local", DisplayName = "Nikos Manager" },
            new User { Id = Employee, UserName = Employee, Email = "emp@t.local", DisplayName = "Maria Employee" },
            new User { Id = Hr, UserName = Hr, Email = "hr@t.local", DisplayName = "Helen HR" });
        db.UserRoles.AddRange(
            new UserRole { UserId = Manager, RoleId = "r-mgr" },
            new UserRole { UserId = Hr, RoleId = "r-hr" });
        db.UserDepartments.Add(new UserDepartment { UserId = Hr, DepartmentId = Dept });
        db.EmployeeProfiles.AddRange(
            new EmployeeProfile { Id = "p-mgr", UserId = Manager, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 },
            new EmployeeProfile { Id = "p-emp", UserId = Employee, DepartmentId = Dept, AnnualLeaveEntitlement = 20, LeaveBalance = 20 });
        db.LeaveTypes.Add(new LeaveType
        {
            Id = AnnualType, Name = "Annual Leave", IsActive = true, AffectsBalance = true, DefaultAllowance = 20,
            RequiresManagerApproval = true, RequiresHrApproval = true,
        });
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "L-ret", EmployeeId = Employee, EmployeeProfileId = "p-emp", DepartmentId = Dept,
            LeaveTypeId = AnnualType, StartDate = Start, EndDate = End, Reason = "Trip",
            Status = AnnualLeaveStatus.Returned, CreatedAt = DateTime.UtcNow,
        });
        // An approved leave that has already started: its days were taken.
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "L-taken", EmployeeId = Employee, EmployeeProfileId = "p-emp", DepartmentId = Dept,
            LeaveTypeId = AnnualType, StartDate = DateTime.UtcNow.Date.AddDays(-2), EndDate = DateTime.UtcNow.Date.AddDays(-1),
            Reason = "Taken", DelegateId = Manager, Status = AnnualLeaveStatus.Approved, CreatedAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    [Theory]
    [InlineData(AnnualLeaveStatus.Approved, true)]
    [InlineData(AnnualLeaveStatus.Approved, false)]
    [InlineData(AnnualLeaveStatus.Rejected, true)]
    [InlineData(AnnualLeaveStatus.Rejected, false)]
    [InlineData(AnnualLeaveStatus.Cancelled, true)]
    [InlineData(AnnualLeaveStatus.Cancelled, false)]
    public void Resolve_refuses_every_decision_on_a_returned_request(AnnualLeaveStatus requested, bool asHr)
    {
        var type = new LeaveType { Id = AnnualType, Name = "Annual Leave", RequiresManagerApproval = true, RequiresHrApproval = true };

        var outcome = ApprovalStageRule.Resolve(type, AnnualLeaveStatus.Returned, requested, asHr);

        Assert.Null(outcome.Status);
        Assert.Equal(LeaveReturnRule.ReturnedToEmployeeMessage, outcome.Error);
    }

    [Fact]
    public async Task A_manager_cannot_approve_a_returned_request()
    {
        using var db = await WorldAsync();

        var result = await new UpdateLeaveStatus.Handler(db, new FakeEmailService()).Handle(new UpdateLeaveStatus.Command
        {
            LeaveId = "L-ret",
            ChangedByUserId = Manager,
            IsManager = true,
            Request = new UpdateLeaveStatusRequest { Status = AnnualLeaveStatus.Approved },
        }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.ReturnedToEmployeeMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.Returned,
            (await db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == "L-ret")).Status);
    }

    [Fact]
    public void StaysWithHr_only_for_the_same_type_inside_the_returned_dates()
    {
        Assert.True(LeaveReturnRule.StaysWithHr(AnnualType, null, Start, End, AnnualType, null, Start, End));
        Assert.True(LeaveReturnRule.StaysWithHr(AnnualType, null, Start, End, AnnualType, null, Start.AddDays(1), End.AddDays(-1)));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, null, Start, End, SickType, null, Start, End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, null, Start, End, AnnualType, null, Start.AddDays(-1), End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, null, Start, End, AnnualType, null, Start, End.AddDays(1)));
    }

    [Fact]
    public void ReturnedAtHrStage_reads_the_status_it_was_returned_from()
    {
        var bothStages = new LeaveType { Id = AnnualType, Name = "Annual Leave", RequiresManagerApproval = true, RequiresHrApproval = true };
        var hrOnly = new LeaveType { Id = AnnualType, Name = "Annual Leave", RequiresManagerApproval = false, RequiresHrApproval = true };

        Assert.True(LeaveReturnRule.ReturnedAtHrStage(AnnualLeaveStatus.AwaitingHrApproval, bothStages));
        Assert.False(LeaveReturnRule.ReturnedAtHrStage(AnnualLeaveStatus.Pending, bothStages));
        // Pending on a type with no manager stage was HR's to decide.
        Assert.True(LeaveReturnRule.ReturnedAtHrStage(AnnualLeaveStatus.Pending, hrOnly));
        // A return from before managers could return was HR's.
        Assert.True(LeaveReturnRule.ReturnedAtHrStage(null, bothStages));
    }

    [Fact]
    public void StaysWithHr_only_for_the_same_child()
    {
        // The manager approved leave for one child; another child's ledger is a different request.
        Assert.True(LeaveReturnRule.StaysWithHr(AnnualType, "c1", Start, End, AnnualType, "c1", Start, End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, "c1", Start, End, AnnualType, "c2", Start, End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, "c1", Start, End, AnnualType, null, Start, End));
    }

    [Fact]
    public async Task The_employee_can_withdraw_a_returned_request()
    {
        using var db = await WorldAsync();

        var result = await new DeleteAnnualLeave.Handler(db).Handle(new DeleteAnnualLeave.Command
        {
            Id = "L-ret",
            RequestingUserId = Employee,
        }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.False(await db.AnnualLeaves.AnyAsync(l => l.Id == "L-ret"));
    }

    [Fact]
    public async Task A_request_overlapping_a_returned_one_overlaps()
    {
        using var db = await WorldAsync();

        var candidate = new AnnualLeave
        {
            Id = "L-new", EmployeeId = Employee, StartDate = Start.AddDays(2), EndDate = End.AddDays(3),
        };

        Assert.True(await LeaveOverlapRule.OverlapsAsync(db, candidate, CancellationToken.None));
    }

    [Theory]
    [InlineData(AnnualLeaveStatus.Pending, false)]
    [InlineData(AnnualLeaveStatus.AwaitingHrApproval, true)]
    [InlineData(AnnualLeaveStatus.Approved, true)]
    [InlineData(AnnualLeaveStatus.Approved, false)]
    public void Resolve_refuses_returned_as_a_target(AnnualLeaveStatus current, bool asHr)
    {
        var type = new LeaveType { Id = AnnualType, Name = "Annual Leave", RequiresManagerApproval = false, RequiresHrApproval = true };

        var outcome = ApprovalStageRule.Resolve(type, current, AnnualLeaveStatus.Returned, asHr);

        Assert.Null(outcome.Status);
        Assert.Equal(LeaveReturnRule.UseReturnMessage, outcome.Error);
    }

    [Fact]
    public async Task Taken_leave_cannot_be_moved_to_returned_through_the_status_endpoint()
    {
        using var db = await WorldAsync();

        var result = await new UpdateLeaveStatus.Handler(db, new FakeEmailService()).Handle(new UpdateLeaveStatus.Command
        {
            LeaveId = "L-taken",
            ChangedByUserId = Hr,
            IsAdmin = true,
            Request = new UpdateLeaveStatusRequest { Status = AnnualLeaveStatus.Returned },
        }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.UseReturnMessage, result.Error);
        Assert.Equal(AnnualLeaveStatus.Approved,
            (await db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == "L-taken")).Status);
    }

    [Fact]
    public async Task Taken_leave_cannot_be_moved_to_returned_through_the_edit_dialog()
    {
        using var db = await WorldAsync();
        var taken = await db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == "L-taken");

        var result = await new EditAnnualLeave.Handler(db, new FakeEmailService()).Handle(new EditAnnualLeave.Command
        {
            ChangedByUserId = Hr,
            IsAdmin = true,
            AnnualLeave = new EditAnnualLeaveRequest
            {
                Id = "L-taken", LeaveTypeId = AnnualType, StartDate = taken.StartDate, EndDate = taken.EndDate,
                Reason = "Taken", DelegateId = Manager, Status = AnnualLeaveStatus.Returned,
            },
        }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.UseReturnMessage, result.Error);
    }

    [Fact]
    public async Task Hr_cannot_delete_a_request_they_returned()
    {
        using var db = await WorldAsync();

        var result = await new DeleteAnnualLeave.Handler(db).Handle(new DeleteAnnualLeave.Command
        {
            Id = "L-ret",
            RequestingUserId = Hr,
            IsAdmin = true,
        }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(LeaveReturnRule.ReturnedToEmployeeMessage, result.Error);
        Assert.True(await db.AnnualLeaves.AnyAsync(l => l.Id == "L-ret"));
    }
}
