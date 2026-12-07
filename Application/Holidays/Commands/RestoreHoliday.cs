using Application.Core;
using Application.Holidays.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Holidays.Commands;

/// <summary>Puts an official date the System Administrator removed back on the calendar.</summary>
public class RestoreHoliday
{
    public class Command : IRequest<Result<Unit>>
    {
        public int Id { get; set; }
    }

    public class Handler(AppDbContext context) : IRequestHandler<Command, Result<Unit>>
    {
        public async Task<Result<Unit>> Handle(Command request, CancellationToken cancellationToken)
        {
            // Only the configured country's calendar is on screen, so only its rows
            // can be changed; an id from another country reads as not found.
            var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(cancellationToken);
            var code = settings?.HolidayCountryCode?.Trim().ToUpperInvariant();
            var row = await context.PublicHolidays.FirstOrDefaultAsync(h => h.Id == request.Id && h.CountryCode == code, cancellationToken);
            if (row is null) return Result<Unit>.Failure("Holiday not found.");

            row.IsExcluded = false;
            await context.SaveChangesAsync(cancellationToken);
            await HolidayBalanceResync.ResyncAllAsync(context, cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }
    }
}
