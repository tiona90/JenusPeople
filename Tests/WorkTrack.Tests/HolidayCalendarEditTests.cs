using Application.Holidays.Commands;
using Application.Holidays.Queries;
using Application.Settings.Commands;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// The System Administrator corrects the downloaded holiday calendar — date.nager.at
/// lists Christmas Eve as a Cyprus public holiday, which it is not for us. The edits
/// sit on top of the cache (<see cref="PublicHoliday.IsCustom"/>,
/// <see cref="PublicHoliday.IsExcluded"/>) and must survive what used to wipe it.
/// </summary>
public class HolidayCalendarEditTests
{
    private static UpdateAppSettings.Command Settings(string? country) => new()
    {
        LeaveYearStartMonth = 1,
        FinancialYearStartMonth = 1,
        WorkingHoursStart = "09:00",
        WorkingHoursEnd = "18:00",
        WeeklyHoursTarget = 40,
        WorkingDays = "mon-fri",
        WorkingDaysCustom = "mon,tue,wed,thu,fri",
        TimesheetSubmissionDeadlineDay = "fri",
        TimesheetSubmissionDeadlineTime = "18:00",
        HolidayCountryCode = country,
        HolidayCountryName = country,
    };

    [Fact]
    public async Task Switching_country_away_and_back_keeps_the_edits()
    {
        using var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY" });
        db.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 12, 24), IsExcluded = true });
        db.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 7, 1), IsCustom = true });
        await db.SaveChangesAsync();

        var handler = new UpdateAppSettings.Handler(db);
        Assert.True((await handler.Handle(Settings("GR"), CancellationToken.None)).IsSuccess);
        Assert.True((await handler.Handle(Settings("CY"), CancellationToken.None)).IsSuccess);

        Assert.Single(db.PublicHolidays, h => h.IsExcluded && h.Date == new DateTime(2026, 12, 24));
        Assert.Single(db.PublicHolidays, h => h.IsCustom && h.Date == new DateTime(2026, 7, 1));
    }

    private static async Task<(Persistence.AppDbContext Db, PublicHoliday ChristmasEve)> SeedCyprusAsync()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY" });
        var eve = new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 12, 24), LocalName = "Παραμονή Χριστουγέννων", EnglishName = "Christmas Eve" };
        db.PublicHolidays.Add(eve);
        await db.SaveChangesAsync();
        return (db, eve);
    }

    [Fact]
    public async Task Removing_an_official_date_excludes_it()
    {
        var (db, eve) = await SeedCyprusAsync();
        await using var _ = db;

        var result = await new RemoveHoliday.Handler(db).Handle(new RemoveHoliday.Command { Id = eve.Id }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.True(db.PublicHolidays.Single().IsExcluded);
    }

    [Fact]
    public async Task Removing_a_custom_date_deletes_it()
    {
        var (db, _) = await SeedCyprusAsync();
        await using var __ = db;
        var custom = new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 7, 1), EnglishName = "Company day", IsCustom = true };
        db.PublicHolidays.Add(custom);
        await db.SaveChangesAsync();

        var result = await new RemoveHoliday.Handler(db).Handle(new RemoveHoliday.Command { Id = custom.Id }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.DoesNotContain(db.PublicHolidays, h => h.Id == custom.Id);
    }

    [Fact]
    public async Task Adding_a_new_date_stores_a_custom_holiday()
    {
        var (db, _) = await SeedCyprusAsync();
        await using var __ = db;

        var result = await new AddHoliday.Handler(db).Handle(
            new AddHoliday.Command { Date = new DateOnly(2026, 7, 1), Name = " Company day " }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var row = db.PublicHolidays.Single(h => h.Date == new DateTime(2026, 7, 1));
        Assert.True(row.IsCustom);
        Assert.Equal("CY", row.CountryCode);
        Assert.Equal(2026, row.Year);
        Assert.Equal("Company day", row.EnglishName);
        Assert.Equal("Company day", result.Value!.EnglishName);
    }

    [Fact]
    public async Task Adding_an_existing_holiday_is_refused()
    {
        var (db, _) = await SeedCyprusAsync();
        await using var __ = db;

        var result = await new AddHoliday.Handler(db).Handle(
            new AddHoliday.Command { Date = new DateOnly(2026, 12, 24), Name = "Again" }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(Application.Core.ResultErrorKind.Invalid, result.ErrorKind);
        Assert.Single(db.PublicHolidays);
    }

    [Fact]
    public async Task Adding_with_no_holiday_calendar_is_refused()
    {
        await using var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings());
        await db.SaveChangesAsync();

        var result = await new AddHoliday.Handler(db).Handle(
            new AddHoliday.Command { Date = new DateOnly(2026, 7, 1), Name = "Company day" }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(Application.Core.ResultErrorKind.Invalid, result.ErrorKind);
        Assert.Empty(db.PublicHolidays);
    }

    [Fact]
    public async Task Adding_an_excluded_date_restores_it_under_the_new_name()
    {
        var (db, eve) = await SeedCyprusAsync();
        await using var _ = db;
        eve.IsExcluded = true;
        await db.SaveChangesAsync();

        var result = await new AddHoliday.Handler(db).Handle(
            new AddHoliday.Command { Date = new DateOnly(2026, 12, 24), Name = "Office closed" }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        var row = db.PublicHolidays.Single();
        Assert.False(row.IsExcluded);
        Assert.Equal("Office closed", row.EnglishName);
        Assert.Equal("Office closed", row.LocalName);
    }

    [Fact]
    public async Task Restore_brings_an_excluded_date_back()
    {
        var (db, eve) = await SeedCyprusAsync();
        await using var _ = db;
        eve.IsExcluded = true;
        await db.SaveChangesAsync();

        var result = await new RestoreHoliday.Handler(db).Handle(new RestoreHoliday.Command { Id = eve.Id }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.False(db.PublicHolidays.Single().IsExcluded);
    }

    // The balance check recounts approved leave against the calendar as it stands, so
    // a date removed from it makes leave over that date cost a day. The stored
    // balance every screen quotes has to follow, or it disagrees with what the next
    // approval enforces.
    [Fact]
    public async Task Editing_the_calendar_re_syncs_the_stored_balance()
    {
        await using var db = TestDb.Create();
        var year = DateTime.UtcNow.Year;
        var monday = new DateTime(year, 1, 8);
        while (monday.DayOfWeek != DayOfWeek.Monday) monday = monday.AddDays(1);
        var tuesday = monday.AddDays(1);
        var wednesday = monday.AddDays(2);

        db.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY", LeaveYearStartMonth = 1 });
        db.LeaveTypes.Add(new LeaveType { Id = 1, Name = "Annual Leave", IsActive = true, AffectsBalance = true, DefaultAllowance = 20 });
        db.Users.Add(new User { Id = "u-1", UserName = "u-1", Email = "u-1@test.local", DisplayName = "u-1" });
        db.EmployeeProfiles.Add(new EmployeeProfile { Id = "p-u-1", UserId = "u-1", AnnualLeaveEntitlement = 20, LeaveBalance = 19 });
        db.AnnualLeaves.Add(new AnnualLeave
        {
            Id = "L-1", EmployeeId = "u-1", EmployeeProfileId = "p-u-1", LeaveTypeId = 1,
            Status = AnnualLeaveStatus.Approved, Reason = "Taken", StartDate = tuesday, EndDate = wednesday,
        });
        var holiday = new PublicHoliday { CountryCode = "CY", Year = year, Date = wednesday, EnglishName = "Holiday" };
        db.PublicHolidays.Add(holiday);
        await db.SaveChangesAsync();

        Assert.True((await new RemoveHoliday.Handler(db).Handle(new RemoveHoliday.Command { Id = holiday.Id }, CancellationToken.None)).IsSuccess);
        Assert.Equal(18m, db.EmployeeProfiles.Single().LeaveBalance);

        Assert.True((await new RestoreHoliday.Handler(db).Handle(new RestoreHoliday.Command { Id = holiday.Id }, CancellationToken.None)).IsSuccess);
        Assert.Equal(19m, db.EmployeeProfiles.Single().LeaveBalance);
    }

    // Only the configured country's calendar is on screen, so only its rows can be
    // changed: an id left over from another country is not found.
    [Fact]
    public async Task Removing_or_restoring_a_date_of_another_country_is_not_found()
    {
        var (db, _) = await SeedCyprusAsync();
        await using var __ = db;
        var greek = new PublicHoliday { CountryCode = "GR", Year = 2026, Date = new DateTime(2026, 3, 25), EnglishName = "Independence Day", IsExcluded = true };
        db.PublicHolidays.Add(greek);
        await db.SaveChangesAsync();

        var removed = await new RemoveHoliday.Handler(db).Handle(new RemoveHoliday.Command { Id = greek.Id }, CancellationToken.None);
        var restored = await new RestoreHoliday.Handler(db).Handle(new RestoreHoliday.Command { Id = greek.Id }, CancellationToken.None);

        Assert.Equal(Application.Core.ResultErrorKind.NotFound, removed.ErrorKind);
        Assert.Equal(Application.Core.ResultErrorKind.NotFound, restored.ErrorKind);
        Assert.True(db.PublicHolidays.Single(h => h.Id == greek.Id).IsExcluded);
    }

    // The year's download (a reminder tick, another page) can insert the same date
    // between Add's check and its save; the unique index then refuses the insert,
    // which must read as "already a holiday", not a 500.
    private sealed class InsertBeforeSave : SaveChangesInterceptor
    {
        public Func<Task>? Before { get; set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var before = Before;
            Before = null;
            if (before is not null) await before();
            return result;
        }
    }

    [Fact]
    public async Task Adding_a_date_a_concurrent_download_just_inserted_is_refused_not_a_crash()
    {
        var race = new InsertBeforeSave();
        await using var db = await TransactionalTestDb.CreateAsync(race);
        db.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY" });
        await db.SaveChangesAsync();
        race.Before = async () =>
        {
            await using var other = TransactionalTestDb.Attach(db);
            other.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 7, 1), EnglishName = "Downloaded" });
            await other.SaveChangesAsync();
        };

        var result = await new AddHoliday.Handler(db).Handle(
            new AddHoliday.Command { Date = new DateOnly(2026, 7, 1), Name = "Company day" }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(Application.Core.ResultErrorKind.Invalid, result.ErrorKind);
        Assert.Equal("Downloaded", db.PublicHolidays.AsNoTracking().Single().EnglishName);
    }

    // The validator is wired in by assembly scanning; a handler-only test would not
    // notice it going missing, and a blank name would then be stored as "".
    [Fact]
    public async Task A_blank_name_is_rejected_by_the_pipeline_before_the_handler_runs()
    {
        var services = new ServiceCollection();
        services.AddDbContext<Persistence.AppDbContext>(o => o
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning)));
        services.AddMediatR(c => c.RegisterServicesFromAssemblyContaining<AddHoliday.Handler>());
        services.AddValidatorsFromAssemblyContaining<AddHoliday>();
        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(Application.Core.ValidationBehavior<,>));
        services.AddLogging();
        await using var provider = services.BuildServiceProvider();

        await Assert.ThrowsAsync<ValidationException>(() => provider.GetRequiredService<IMediator>()
            .Send(new AddHoliday.Command { Date = new DateOnly(2026, 7, 1), Name = "   " }));
    }

    [Fact]
    public async Task Removing_an_unknown_date_is_not_found()
    {
        var (db, _) = await SeedCyprusAsync();
        await using var __ = db;

        var result = await new RemoveHoliday.Handler(db).Handle(new RemoveHoliday.Command { Id = 9999 }, CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(Application.Core.ResultErrorKind.NotFound, result.ErrorKind);
    }

    [Fact]
    public async Task The_managed_list_includes_removed_dates_but_the_public_one_does_not()
    {
        var (db, eve) = await SeedCyprusAsync();
        await using var _ = db;
        eve.IsExcluded = true;
        db.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 12, 25), EnglishName = "Christmas Day" });
        await db.SaveChangesAsync();
        // Both years are already cached, so neither query touches the network.
        var client = new Application.Holidays.Support.NagerHolidayClient(new HttpClient { BaseAddress = new Uri("http://unused.invalid/") });

        var managed = await new GetManagedHolidays.Handler(db, client).Handle(new GetManagedHolidays.Query { Year = 2026 }, CancellationToken.None);
        var shown = await new Application.Holidays.Queries.GetHolidays.Handler(db, client).Handle(new Application.Holidays.Queries.GetHolidays.Query { Year = 2026 }, CancellationToken.None);

        Assert.Equal(2, managed.Value!.Count);
        Assert.True(managed.Value[0].IsExcluded);
        Assert.Single(shown.Value!);
    }
}
