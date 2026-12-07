using Application.Core;
using Application.Holidays.DTOs;
using Application.Holidays.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Holidays.Queries;

/// <summary>
/// The configured country's holidays for one year, as the System Administrator
/// edits them — removed official dates included, unlike <see cref="GetHolidays"/>,
/// which every other screen reads.
/// </summary>
public class GetManagedHolidays
{
    public class Query : IRequest<Result<IReadOnlyList<ManagedHolidayDto>>>
    {
        public int Year { get; set; }
    }

    public class Handler(AppDbContext context, NagerHolidayClient client)
        : IRequestHandler<Query, Result<IReadOnlyList<ManagedHolidayDto>>>
    {
        public async Task<Result<IReadOnlyList<ManagedHolidayDto>>> Handle(Query request, CancellationToken cancellationToken)
        {
            var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(cancellationToken);
            var code = settings?.HolidayCountryCode?.Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(code))
                return Result<IReadOnlyList<ManagedHolidayDto>>.Success([]);

            try
            {
                await PublicHolidayCache.EnsureYearAsync(context, client, code, request.Year, cancellationToken);
            }
            catch (HttpRequestException ex)
            {
                return Result<IReadOnlyList<ManagedHolidayDto>>.Invalid($"Could not load public holidays: {ex.Message}");
            }

            var rows = await context.PublicHolidays
                .AsNoTracking()
                .Where(h => h.CountryCode == code && h.Year == request.Year)
                .OrderBy(h => h.Date)
                .ToListAsync(cancellationToken);

            return Result<IReadOnlyList<ManagedHolidayDto>>.Success(rows.Select(ManagedHolidayDto.From).ToList());
        }
    }
}
