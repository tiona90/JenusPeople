using Application.Core;
using Application.Holidays.Support;
using Application.Holidays.DTOs;
using Domain;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Holidays.Commands;

/// <summary>
/// The System Administrator adds a day off the downloaded calendar does not list.
/// The date is stored for the configured holiday country as a custom row, so the
/// next download neither duplicates nor removes it. A date the admin had removed
/// earlier is brought back under the new name rather than added twice.
/// </summary>
public class AddHoliday
{
    public const int MaxNameLength = 100;
    public const string NoCalendarMessage = "Choose a holiday calendar first.";

    public class Command : IRequest<Result<ManagedHolidayDto>>
    {
        public DateOnly Date { get; set; }
        public string Name { get; set; } = string.Empty;
    }

    public class Validator : AbstractValidator<Command>
    {
        public Validator()
        {
            RuleFor(x => x.Name)
                .Must(n => !string.IsNullOrWhiteSpace(n)).WithMessage("Give the holiday a name.")
                .MaximumLength(MaxNameLength).WithMessage($"Keep the name to {MaxNameLength} characters.");
            RuleFor(x => x.Date)
                .NotEqual(default(DateOnly)).WithMessage("Choose a date.");
        }
    }

    public class Handler(AppDbContext context) : IRequestHandler<Command, Result<ManagedHolidayDto>>
    {
        public async Task<Result<ManagedHolidayDto>> Handle(Command request, CancellationToken cancellationToken)
        {
            var settings = await context.AppSettings.AsNoTracking().FirstOrDefaultAsync(cancellationToken);
            var code = settings?.HolidayCountryCode?.Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(code))
                return Result<ManagedHolidayDto>.Invalid(NoCalendarMessage);

            var name = request.Name.Trim();
            var date = request.Date.ToDateTime(TimeOnly.MinValue);

            var existing = await context.PublicHolidays
                .FirstOrDefaultAsync(h => h.CountryCode == code && h.Date == date, cancellationToken);

            if (existing is not null && !existing.IsExcluded)
                return Result<ManagedHolidayDto>.Invalid(
                    $"{request.Date:d MMMM yyyy} is already a holiday ({existing.EnglishName}).");

            if (existing is not null)
            {
                existing.IsExcluded = false;
                existing.LocalName = name;
                existing.EnglishName = name;
            }
            else
            {
                existing = new PublicHoliday
                {
                    CountryCode = code,
                    Year = request.Date.Year,
                    Date = date,
                    LocalName = name,
                    EnglishName = name,
                    IsCustom = true,
                    CachedAt = DateTime.UtcNow,
                };
                context.PublicHolidays.Add(existing);
            }

            try
            {
                await context.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                // The year's download (a reminder tick, another page) inserted the same
                // date between the check above and this save; the unique index on
                // country and date refused ours.
                context.ChangeTracker.Clear();
                return Result<ManagedHolidayDto>.Invalid(
                    $"{request.Date:d MMMM yyyy} is already a holiday. Reload the list and try again.");
            }

            await HolidayBalanceResync.ResyncAllAsync(context, cancellationToken);
            return Result<ManagedHolidayDto>.Success(ManagedHolidayDto.From(existing));
        }
    }
}
