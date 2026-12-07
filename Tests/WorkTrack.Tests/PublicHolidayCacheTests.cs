using System.Net;
using System.Text;
using Application.Holidays.Support;
using Application.Settings.Support;
using Domain;
using Xunit;

namespace WorkTrack.Tests;

/// <summary>
/// The working-day calendar is the PublicHolidays cache, and the reminder
/// scheduler used to read it without ever filling it — only a page asking for
/// holidays did. A host nobody had browsed therefore read Cyprus Independence
/// Day (1 October 2026) as a working Thursday and sent every reminder on it.
/// </summary>
public class PublicHolidayCacheTests
{
    private const string CyprusOctober = """
        [
          { "date": "2026-10-01", "localName": "Ημέρα της Κυπριακής Ανεξαρτησίας", "name": "Cyprus Independence Day", "countryCode": "CY" },
          { "date": "2026-10-28", "localName": "Επέτειος του Όχι", "name": "Ohi Day", "countryCode": "CY" }
        ]
        """;

    private sealed class StubHandler(HttpStatusCode status, string body) : HttpMessageHandler
    {
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json"),
            });
        }
    }

    private static NagerHolidayClient Client(StubHandler handler) =>
        new(new HttpClient(handler) { BaseAddress = new Uri("https://date.nager.at/api/v3/") });

    [Fact]
    public async Task An_empty_cache_is_filled_so_the_holiday_is_not_a_working_day()
    {
        await using var context = TestDb.Create();
        var settings = new AppSettings { HolidayCountryCode = "CY", WorkingDays = "mon-fri" };
        var holiday = new DateOnly(2026, 10, 1);
        Assert.True(await WorkingWeek.IsWorkingDayAsync(context, settings, holiday, CancellationToken.None));

        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);
        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "cy", 2026, CancellationToken.None));

        Assert.False(await WorkingWeek.IsWorkingDayAsync(context, settings, holiday, CancellationToken.None));
        Assert.True(await WorkingWeek.IsWorkingDayAsync(context, settings, new DateOnly(2026, 10, 2), CancellationToken.None));
    }

    [Fact]
    public async Task A_cached_year_is_not_fetched_again()
    {
        await using var context = TestDb.Create();
        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);

        await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None);
        await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None);

        Assert.Equal(1, handler.Calls);
        Assert.Equal(2, context.PublicHolidays.Count());
    }

    // An admin removes an official date the provider gets wrong (Christmas Eve in
    // Cyprus); the row is kept, flagged, so the next download does not bring it back.
    [Fact]
    public async Task An_excluded_holiday_is_a_working_day()
    {
        await using var context = TestDb.Create();
        context.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY", WorkingDays = "mon-fri" });
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 12, 24), EnglishName = "Christmas Eve", IsExcluded = true });
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 12, 25), EnglishName = "Christmas Day" });
        await context.SaveChangesAsync();
        var settings = context.AppSettings.Single();

        Assert.True(await WorkingWeek.IsWorkingDayAsync(context, settings, new DateOnly(2026, 12, 24), CancellationToken.None));
        Assert.False(await WorkingWeek.IsWorkingDayAsync(context, settings, new DateOnly(2026, 12, 25), CancellationToken.None));

        var leaveSet = await Application.AnnualLeaves.Commands.LeaveYearQueries.GetHolidaySetAsync(
            context, new DateTime(2026, 12, 1), new DateTime(2026, 12, 31), CancellationToken.None);
        Assert.DoesNotContain(new DateTime(2026, 12, 24), leaveSet);
        Assert.Contains(new DateTime(2026, 12, 25), leaveSet);
    }

    [Fact]
    public async Task A_year_whose_official_dates_are_all_excluded_is_not_fetched_again()
    {
        await using var context = TestDb.Create();
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 10, 1), IsExcluded = true });
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 10, 28), IsExcluded = true });
        await context.SaveChangesAsync();
        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);

        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));

        Assert.Equal(0, handler.Calls);
        Assert.All(context.PublicHolidays, h => Assert.True(h.IsExcluded));
    }

    [Fact]
    public async Task A_year_holding_only_custom_dates_is_still_fetched()
    {
        await using var context = TestDb.Create();
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 7, 1), EnglishName = "Company day", IsCustom = true });
        await context.SaveChangesAsync();
        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);

        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));

        Assert.Equal(1, handler.Calls);
        Assert.Equal(3, context.PublicHolidays.Count());
    }

    // The admin added a date the download had not reached; when the provider later
    // lists it, it is the official date: removing it must exclude it (so Restore
    // exists and the year is not fetched again), not delete it.
    [Fact]
    public async Task A_custom_date_the_provider_later_lists_becomes_official()
    {
        await using var context = TestDb.Create();
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 10, 1), EnglishName = "Company day", LocalName = "Company day", IsCustom = true });
        await context.SaveChangesAsync();
        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);

        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));

        Assert.Equal(2, context.PublicHolidays.Count());
        var flipped = context.PublicHolidays.Single(h => h.Date == new DateTime(2026, 10, 1));
        Assert.False(flipped.IsCustom);
        Assert.Equal("Cyprus Independence Day", flipped.EnglishName);

        context.AppSettings.Add(new AppSettings { HolidayCountryCode = "CY" });
        await context.SaveChangesAsync();
        var removed = await new Application.Holidays.Commands.RemoveHoliday.Handler(context)
            .Handle(new Application.Holidays.Commands.RemoveHoliday.Command { Id = flipped.Id }, CancellationToken.None);
        Assert.True(removed.IsSuccess, removed.Error);
        Assert.True(context.PublicHolidays.Single(h => h.Id == flipped.Id).IsExcluded);
    }

    [Fact]
    public async Task A_year_whose_every_official_date_was_already_added_is_cached_not_refetched()
    {
        await using var context = TestDb.Create();
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 10, 1), IsCustom = true });
        context.PublicHolidays.Add(new PublicHoliday { CountryCode = "CY", Year = 2026, Date = new DateTime(2026, 10, 28), IsCustom = true });
        await context.SaveChangesAsync();
        var handler = new StubHandler(HttpStatusCode.OK, CyprusOctober);

        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));
        Assert.True(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));

        Assert.Equal(1, handler.Calls);
        Assert.All(context.PublicHolidays, h => Assert.False(h.IsCustom));
    }

    [Fact]
    public async Task A_provider_answering_nothing_reports_the_year_as_not_cached()
    {
        await using var context = TestDb.Create();
        var handler = new StubHandler(HttpStatusCode.NotFound, "");

        Assert.False(await PublicHolidayCache.EnsureYearAsync(context, Client(handler), "CY", 2026, CancellationToken.None));
        Assert.Empty(context.PublicHolidays);
    }
}
