using Application.Attendance.Support;
using Application.Settings.Commands;
using Application.Settings.Support;
using FluentValidation;

namespace Application.Settings.Validators;

/// <summary>
/// The handler checked all of this inline and reported failures with
/// Result.Failure, which maps to 404 — so "leave year start month must be between
/// 1 and 12" reached the admin as Not Found, with no indication of which field was
/// wrong. These are the same rules, in the layer the rest of the app puts them in,
/// answering 400 with the offending field named.
///
/// No rule here is new. The handler keeps its own copy of the checks it needs to
/// produce normalised values, sharing <see cref="WorkingTimeFormat"/> so the two
/// cannot disagree about what a valid time or day name is.
/// </summary>
public class UpdateAppSettingsValidator : AbstractValidator<UpdateAppSettings.Command>
{
    public UpdateAppSettingsValidator()
    {
        RuleFor(x => x.LeaveYearStartMonth)
            .InclusiveBetween(1, 12)
            .WithMessage("Leave year start month must be between 1 and 12.");

        RuleFor(x => x.FinancialYearStartMonth)
            .InclusiveBetween(1, 12)
            .WithMessage("Financial year start month must be between 1 and 12.");

        RuleFor(x => x.WorkingHoursStart)
            .Must(value => WorkingTimeFormat.TryNormalizeTime(value, out _))
            .WithMessage("Working hours start must be a valid time (HH:mm).");

        RuleFor(x => x.WorkingHoursEnd)
            .Must(value => WorkingTimeFormat.TryNormalizeTime(value, out _))
            .WithMessage("Working hours end must be a valid time (HH:mm).");

        // Every attendance rule converts into this zone (WorkingDaySchedule), and
        // an id the host cannot resolve silently falls back to UTC there. The
        // settings page used to offer labels such as "UTC-5 (Eastern)", which are
        // not ids at all, so a choice on screen changed nothing underneath.
        RuleFor(x => x.TimeZoneId)
            .Must(WorkingDaySchedule.IsKnownTimeZone)
            .WithMessage("Time zone must be a known IANA time zone id, such as Europe/London.");

        RuleFor(x => x.LateGraceMinutes)
            .InclusiveBetween(0, WorkingDaySchedule.MaxLateGraceMinutes)
            .WithMessage(WorkingDaySchedule.LateGraceMessage);

        RuleFor(x => x.NextYearBookingOpensDaysBeforeYearEnd)
            .InclusiveBetween(0, 366)
            .WithMessage("Next-year booking window must be between 0 and 366 days.");

        RuleFor(x => x.WeeklyHoursTarget)
            .InclusiveBetween(1, 168)
            .WithMessage("Weekly hours target must be between 1 and 168.");

        RuleFor(x => x.TimesheetSubmissionDeadlineDay)
            .Must(WorkingTimeFormat.IsKnownDay)
            .WithMessage("Timesheet submission deadline day must be a weekday (mon–sun).");

        RuleFor(x => x.TimesheetSubmissionDeadlineTime)
            .Must(value => WorkingTimeFormat.TryNormalizeTime(value, out _))
            .WithMessage("Timesheet submission deadline time must be a valid time (HH:mm).");

        RuleFor(x => x.BreakMode)
            .Must(WorkingTimeFormat.IsKnownBreakMode)
            .WithMessage(BreakRules.ModeMessage);

        // The window is read only in fixed mode and the duration only in flexible
        // mode, so each set of rules is scoped to its mode, like the custom
        // working-days list below. The bounds read the working hours from the same
        // payload; when those are not a valid day themselves, their own rules above
        // report it and these stay quiet.
        When(x => WorkingTimeFormat.NormalizeBreakMode(x.BreakMode) == "fixed", () =>
        {
            RuleFor(x => x.BreakStart)
                .Must(value => WorkingTimeFormat.TryNormalizeTime(value, out _))
                .WithMessage(BreakRules.StartTimeMessage)
                .DependentRules(() =>
                {
                    RuleFor(x => x.BreakStart)
                        .Must((x, value) => BreakRules.StartsInsideWorkingHours(value, x.WorkingHoursStart, x.WorkingHoursEnd))
                        .WithMessage(BreakRules.StartInsideMessage);
                });

            RuleFor(x => x.BreakEnd)
                .Must(value => WorkingTimeFormat.TryNormalizeTime(value, out _))
                .WithMessage(BreakRules.EndTimeMessage)
                .DependentRules(() =>
                {
                    RuleFor(x => x.BreakEnd)
                        .Must((x, value) => BreakRules.EndsAfterStart(x.BreakStart, value))
                        .WithMessage(BreakRules.EndAfterStartMessage)
                        .When(x => WorkingTimeFormat.TryNormalizeTime(x.BreakStart, out _))
                        .DependentRules(() =>
                        {
                            RuleFor(x => x.BreakEnd)
                                .Must((x, value) => BreakRules.EndsInsideWorkingHours(value, x.WorkingHoursStart, x.WorkingHoursEnd))
                                .WithMessage(BreakRules.EndInsideMessage);
                        });
                });
        });

        RuleFor(x => x.BreakMinutes)
            .Must((x, value) => BreakRules.FitsTheDay(value, x.WorkingHoursStart, x.WorkingHoursEnd))
            .WithMessage(BreakRules.MinutesMessage)
            .When(x => WorkingTimeFormat.NormalizeBreakMode(x.BreakMode) == "flexible");

        // Only meaningful for the custom schedule: the other WorkingDays values
        // carry their own days, so an unused custom list is not an error.
        RuleFor(x => x.WorkingDaysCustom)
            .Must(value => WorkingTimeFormat.NormalizeWorkingDaysCustom(value).Length > 0)
            .WithMessage("Select at least one working day for the custom schedule.")
            .When(x => string.Equals(x.WorkingDays?.Trim(), "custom", StringComparison.OrdinalIgnoreCase));
    }
}
