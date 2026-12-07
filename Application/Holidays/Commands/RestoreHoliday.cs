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
            var row = await context.PublicHolidays.FirstOrDefaultAsync(h => h.Id == request.Id, cancellationToken);
            if (row is null) return Result<Unit>.Failure("Holiday not found.");

            row.IsExcluded = false;
            await context.SaveChangesAsync(cancellationToken);
            await HolidayBalanceResync.ResyncAllAsync(context, cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }
    }
}
