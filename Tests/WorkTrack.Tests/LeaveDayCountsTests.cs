using Application.AnnualLeaves.DTOs;
using Application.AnnualLeaves.Queries;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// The list showed 31 Dec – 4 Jan as 3 days (the entity's TotalDays skips weekends
/// only) while the balance check charged 2, because 1 January is a public holiday.
/// The read now counts what the balance check counts.
/// </summary>
public class LeaveDayCountsTests
{
    private static AnnualLeaveDto Leave(DateTime start, DateTime end, string duration = "Full") => new()
    {
        StartDate = start, EndDate = end, Duration = duration, TotalDays = 99,
    };

    private static async Task<Persistence.AppDbContext> DbWithNewYearHoliday()
    {
        var db = TestDb.Create();
        db.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY" });
        db.PublicHolidays.Add(new PublicHoliday
        {
            CountryCode = "CY", Year = 2027, Date = new DateTime(2027, 1, 1),
            LocalName = "Πρωτοχρονιά", EnglishName = "New Year's Day", CachedAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
        return db;
    }

    [Fact]
    public async Task A_request_over_a_public_holiday_is_listed_without_it()
    {
        await using var db = await DbWithNewYearHoliday();
        // Thu 31 Dec, Fri 1 Jan (holiday), weekend, Mon 4 Jan.
        var leave = Leave(new DateTime(2026, 12, 31), new DateTime(2027, 1, 4));

        await LeaveDayCounts.ApplyAsync(db, [leave], CancellationToken.None);

        Assert.Equal(2m, leave.TotalDays);
    }

    [Fact]
    public async Task A_half_day_on_a_holiday_charges_nothing_and_on_a_working_day_half()
    {
        await using var db = await DbWithNewYearHoliday();
        var onHoliday = Leave(new DateTime(2027, 1, 1), new DateTime(2027, 1, 1), "HalfDayMorning");
        var onWorkingDay = Leave(new DateTime(2026, 12, 31), new DateTime(2026, 12, 31), "HalfDayMorning");

        await LeaveDayCounts.ApplyAsync(db, [onHoliday, onWorkingDay], CancellationToken.None);

        Assert.Equal(0m, onHoliday.TotalDays);
        Assert.Equal(0.5m, onWorkingDay.TotalDays);
    }
}
