using Application.Core;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.SystemErrors.Commands;

/// <summary>
/// Empties the System Log. The rows are only a record of faults already emailed, so
/// clearing them loses nothing the log files do not hold; a fault that comes back
/// afterwards is recorded (and emailed) afresh.
/// </summary>
public class ClearSystemErrors
{
    public class Command : IRequest<Result<Unit>>
    {
    }

    public class Handler(AppDbContext context) : IRequestHandler<Command, Result<Unit>>
    {
        public async Task<Result<Unit>> Handle(Command request, CancellationToken cancellationToken)
        {
            var rows = await context.SystemErrors.ToListAsync(cancellationToken);
            context.SystemErrors.RemoveRange(rows);
            await context.SaveChangesAsync(cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }
    }
}
