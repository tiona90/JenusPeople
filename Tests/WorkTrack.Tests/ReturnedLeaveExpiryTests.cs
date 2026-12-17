using Application.AnnualLeaves.Support;
using Domain;
using Microsoft.EntityFrameworkCore;
using Persistence;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// A request HR returned waits on its owner. Left alone until its start date has
/// passed, it can no longer be the leave it asked for, so the hourly sweep cancels
/// it: a history row in the employee's name, an email to them, nothing charged
/// (a returned request never was).
/// </summary>
public class ReturnedLeaveExpiryTests
{
    private const string Employee = "u-emp";
    private static readonly DateTime Now = new(2027, 3, 10, 9, 0, 0, DateTimeKind.Utc);

    private static async Task<AppDbContext> WorldAsync()
    {
        var db = TestDb.Create();
        db.Users.Add(new User { Id = Employee, UserName = Employee, Email = "emp@t.local", DisplayName = "Maria Employee" });
        db.LeaveTypes.Add(new LeaveType { Id = 1, Name = "Annual Leave", IsActive = true });
        db.AnnualLeaves.AddRange(
            Leave("L-started", AnnualLeaveStatus.Returned, Now.Date.AddDays(-1)),
            Leave("L-today", AnnualLeaveStatus.Returned, Now.Date),
            Leave("L-future", AnnualLeaveStatus.Returned, Now.Date.AddDays(5)),
            Leave("L-pending-past", AnnualLeaveStatus.Pending, Now.Date.AddDays(-3)));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }

    private static AnnualLeave Leave(string id, AnnualLeaveStatus status, DateTime start) => new()
    {
        Id = id, EmployeeId = Employee, LeaveTypeId = 1, StartDate = start, EndDate = start.AddDays(2),
        Reason = "Trip", Status = status, CreatedAt = Now.AddDays(-20),
    };

    private static async Task<AnnualLeaveStatus> StatusAsync(AppDbContext db, string id) =>
        (await db.AnnualLeaves.AsNoTracking().FirstAsync(l => l.Id == id)).Status;

    [Fact]
    public async Task A_returned_request_whose_start_has_passed_is_cancelled()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();

        var expired = await ReturnedLeaveExpiry.RunAsync(db, email, Now, CancellationToken.None);

        Assert.Equal(1, expired);
        Assert.Equal(AnnualLeaveStatus.Cancelled, await StatusAsync(db, "L-started"));
        var history = Assert.Single(await db.LeaveStatusHistories.AsNoTracking().ToListAsync());
        Assert.Equal("L-started", history.AnnualLeaveId);
        Assert.Equal(AnnualLeaveStatus.Returned, history.OldStatus);
        Assert.Equal(AnnualLeaveStatus.Cancelled, history.NewStatus);
        Assert.Equal(Employee, history.ChangedByUserId);
        Assert.Equal(ReturnedLeaveExpiry.ExpiredComment, history.Comment);
        var sent = Assert.Single(email.Sent);
        Assert.Equal("emp@t.local", sent.Recipient);
        Assert.Contains("09 Mar 2027", sent.HtmlBody);
    }

    [Fact]
    public async Task A_returned_request_starting_today_or_later_still_waits()
    {
        using var db = await WorldAsync();

        await ReturnedLeaveExpiry.RunAsync(db, new FakeEmailService(), Now, CancellationToken.None);

        Assert.Equal(AnnualLeaveStatus.Returned, await StatusAsync(db, "L-today"));
        Assert.Equal(AnnualLeaveStatus.Returned, await StatusAsync(db, "L-future"));
    }

    [Fact]
    public async Task Only_returned_requests_expire()
    {
        using var db = await WorldAsync();

        await ReturnedLeaveExpiry.RunAsync(db, new FakeEmailService(), Now, CancellationToken.None);

        Assert.Equal(AnnualLeaveStatus.Pending, await StatusAsync(db, "L-pending-past"));
    }

    [Fact]
    public async Task A_second_pass_changes_nothing()
    {
        using var db = await WorldAsync();
        var email = new FakeEmailService();
        await ReturnedLeaveExpiry.RunAsync(db, email, Now, CancellationToken.None);

        var again = await ReturnedLeaveExpiry.RunAsync(db, email, Now, CancellationToken.None);

        Assert.Equal(0, again);
        Assert.Single(email.Sent);
        Assert.Single(await db.LeaveStatusHistories.AsNoTracking().ToListAsync());
    }
}
