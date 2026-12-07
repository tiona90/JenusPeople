using Application.Settings.Commands;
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
}
