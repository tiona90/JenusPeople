using Application.Timesheets.Commands;
using Application.Timesheets.Support;
using Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// The employee recalls their own submission before anybody has decided it, so that
/// weekend work done after a Friday submit can still be logged: Submitted returns to
/// Draft, Resubmitted to Rejected, a self-certified approval is undone, and an approval
/// somebody else gave is not theirs to take back.
/// </summary>
public class RecallTimesheetTests
{
    private const int Dept = 1;
    private const string Employee = "u-emp";
    private const string Manager = "u-mgr";

    private static async Task<AppDbContext> WorldAsync(TimesheetStatus status, string? approverId = null)
    {
        var db = TestDb.Create();
        db.Departments.Add(new Department { Id = Dept, Name = "Finance", Code = "FIN" });
        db.Users.AddRange(
            new User { Id = Employee, UserName = Employee, Email = "emp@t.local", IsActive = true },
            new User { Id = Manager, UserName = Manager, Email = "mgr@t.local", IsActive = true });
        db.EmployeeProfiles.AddRange(
            new EmployeeProfile { Id = "p-emp", UserId = Employee, DepartmentId = Dept },
            new EmployeeProfile { Id = "p-mgr", UserId = Manager, DepartmentId = Dept });
        db.Timesheets.Add(new Timesheet
        {
            Id = "ts", EmployeeProfileId = "p-emp", DepartmentId = Dept,
            PeriodStart = new DateTime(2026, 12, 7), PeriodEnd = new DateTime(2026, 12, 13),
            TotalHours = 32m, Status = status, SubmittedAt = new DateTime(2026, 12, 11),
            ApproverId = approverId, ApprovedAt = approverId is null ? null : new DateTime(2026, 12, 11),
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static Task<Application.Core.Result<MediatR.Unit>> RecallAsync(AppDbContext db, string byUserId = Employee) =>
        new RecallTimesheet.Handler(db).Handle(
            new RecallTimesheet.Command { Id = "ts", RequestingUserId = byUserId },
            CancellationToken.None);

    [Fact]
    public async Task A_submitted_timesheet_returns_to_draft()
    {
        using var db = await WorldAsync(TimesheetStatus.Submitted);

        var result = await RecallAsync(db);

        Assert.True(result.IsSuccess, result.Error);
        var stored = await db.Timesheets.AsNoTracking().FirstAsync(t => t.Id == "ts");
        Assert.Equal(TimesheetStatus.Draft, stored.Status);
        Assert.Null(stored.SubmittedAt);
        Assert.True(TimesheetAccess.IsEditable(stored.Status));
        var history = await db.TimesheetStatusHistories.AsNoTracking().SingleAsync();
        Assert.Equal((int)TimesheetStatus.Submitted, history.FromStatus);
        Assert.Equal((int)TimesheetStatus.Draft, history.ToStatus);
        Assert.Equal(RecallTimesheet.RecalledComment, history.Comment);
    }

    [Fact]
    public async Task A_resubmitted_timesheet_returns_to_rejected_so_the_next_submit_is_still_a_resubmission()
    {
        using var db = await WorldAsync(TimesheetStatus.Resubmitted);

        Assert.True((await RecallAsync(db)).IsSuccess);

        db.ChangeTracker.Clear();
        Assert.Equal(TimesheetStatus.Rejected, (await db.Timesheets.AsNoTracking().FirstAsync()).Status);
        var submitted = await new SubmitTimesheet.Handler(db, new FakeEmailService(), NullLogger<SubmitTimesheet.Handler>.Instance).Handle(
            new SubmitTimesheet.Command { Id = "ts", RequestingUserId = Employee }, CancellationToken.None);
        Assert.True(submitted.IsSuccess, submitted.Error);
        Assert.Equal(TimesheetStatus.Resubmitted, (await db.Timesheets.AsNoTracking().FirstAsync()).Status);
    }

    [Fact]
    public async Task Somebody_else_cannot_recall_it()
    {
        using var db = await WorldAsync(TimesheetStatus.Submitted);

        var result = await RecallAsync(db, Manager);

        Assert.False(result.IsSuccess);
        Assert.Equal(RecallTimesheet.NotOwnMessage, result.Error);
        Assert.Equal(TimesheetStatus.Submitted, (await db.Timesheets.AsNoTracking().FirstAsync()).Status);
    }

    [Theory]
    [InlineData(TimesheetStatus.Draft)]
    [InlineData(TimesheetStatus.Rejected)]
    public async Task Nothing_to_recall_on_an_open_sheet(TimesheetStatus status)
    {
        using var db = await WorldAsync(status);

        var result = await RecallAsync(db);

        Assert.False(result.IsSuccess);
        Assert.Equal(RecallTimesheet.NotRecallableMessage, result.Error);
    }

    [Fact]
    public async Task An_approval_somebody_else_gave_is_not_the_employees_to_take_back()
    {
        using var db = await WorldAsync(TimesheetStatus.Approved, approverId: Manager);

        var result = await RecallAsync(db);

        Assert.False(result.IsSuccess);
        Assert.Equal(RecallTimesheet.NotRecallableMessage, result.Error);
        Assert.Equal(TimesheetStatus.Approved, (await db.Timesheets.AsNoTracking().FirstAsync()).Status);
    }

    [Fact]
    public async Task A_self_certified_approval_is_undone()
    {
        using var db = await WorldAsync(TimesheetStatus.Approved, approverId: Employee);
        db.TimesheetStatusHistories.Add(new TimesheetStatusHistory
        {
            TimesheetId = "ts", ChangedByUserId = Employee,
            FromStatus = (int)TimesheetStatus.Submitted, ToStatus = (int)TimesheetStatus.Approved,
            Comment = TimesheetReviewRule.SelfCertifiedComment, ChangedAt = new DateTime(2026, 12, 11),
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var result = await RecallAsync(db);

        Assert.True(result.IsSuccess, result.Error);
        var stored = await db.Timesheets.AsNoTracking().FirstAsync();
        Assert.Equal(TimesheetStatus.Draft, stored.Status);
        Assert.Null(stored.ApprovedAt);
        Assert.Null(stored.ApproverId);
    }

    [Fact]
    public async Task An_own_approval_without_the_self_certification_record_is_not_recalled()
    {
        using var db = await WorldAsync(TimesheetStatus.Approved, approverId: Employee);

        var result = await RecallAsync(db);

        Assert.False(result.IsSuccess);
        Assert.Equal(RecallTimesheet.NotRecallableMessage, result.Error);
    }
}
