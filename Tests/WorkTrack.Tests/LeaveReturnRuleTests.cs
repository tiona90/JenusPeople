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

    private static readonly DateTime Start = new(2027, 3, 1); // Monday
    private static readonly DateTime End = new(2027, 3, 5);   // Friday

    private static async Task<AppDbContext> WorldAsync()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { Id = 1, LeaveYearStartMonth = 1 });
        db.Departments.Add(new Department { Id = Dept, Name = "Engineering", Code = "ENG" });
        db.Roles.Add(new Role { Id = "r-mgr", Name = AppRoles.Manager, NormalizedName = AppRoles.Manager.ToUpperInvariant() });
        db.Users.AddRange(
            new User { Id = Manager, UserName = Manager, Email = "mgr@t.local", DisplayName = "Nikos Manager" },
            new User { Id = Employee, UserName = Employee, Email = "emp@t.local", DisplayName = "Maria Employee" });
        db.UserRoles.Add(new UserRole { UserId = Manager, RoleId = "r-mgr" });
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
        Assert.True(LeaveReturnRule.StaysWithHr(AnnualType, Start, End, AnnualType, Start, End));
        Assert.True(LeaveReturnRule.StaysWithHr(AnnualType, Start, End, AnnualType, Start.AddDays(1), End.AddDays(-1)));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, Start, End, SickType, Start, End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, Start, End, AnnualType, Start.AddDays(-1), End));
        Assert.False(LeaveReturnRule.StaysWithHr(AnnualType, Start, End, AnnualType, Start, End.AddDays(1)));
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
}
