using Application.Core;
using Application.Holidays.Support;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Holidays.Commands;

/// <summary>
/// The System Administrator takes a date off the calendar. A date they added is
/// deleted. An official one is only marked <c>IsExcluded</c>: deleting it would
/// let the next download put it back (a year with no downloaded rows is fetched
/// again), and the row is what lets them restore it later.
/// </summary>
public class RemoveHoliday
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

            if (row.IsCustom) context.PublicHolidays.Remove(row);
            else row.IsExcluded = true;

            await context.SaveChangesAsync(cancellationToken);
            await HolidayBalanceResync.ResyncAllAsync(context, cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }
    }
}
