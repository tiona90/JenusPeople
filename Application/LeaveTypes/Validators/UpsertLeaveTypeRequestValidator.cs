using Application.LeaveTypes.DTOs;
using Domain;
using FluentValidation;

namespace Application.LeaveTypes.Validators;

public class UpsertLeaveTypeRequestValidator : AbstractValidator<UpsertLeaveTypeRequest>
{
    public UpsertLeaveTypeRequestValidator()
    {
        RuleFor(x => x.Name)
            .Cascade(CascadeMode.Stop)
            .NotEmpty()
            .WithMessage("Leave type name is required.")
            .Must(name => !string.IsNullOrWhiteSpace(name))
            .WithMessage("Leave type name is required.")
            .Must(name => name == name.Trim())
            .WithMessage("Leave type name must not start or end with whitespace.")
            .MaximumLength(100)
            .WithMessage("Leave type name must not exceed 100 characters.");

        RuleFor(x => x.Icon).MaximumLength(16);
        RuleFor(x => x.ColorKey).MaximumLength(30);
        RuleFor(x => x.Description).MaximumLength(300);
        RuleFor(x => x.AllowanceUnit).MaximumLength(30);
        RuleFor(x => x.AccrualNotes).MaximumLength(250);

        RuleFor(x => x.DefaultAllowance).InclusiveBetween(0, 365);
        /* A cap on unused days of *this* type cannot sensibly exceed this type's own
           allowance. Bounded only by the calendar, it could be set to 80 against a
           23-day allowance — a figure reachable only after four consecutive years of
           taking no leave, so it reads like a limit and behaves like none. "Nothing
           expires" is a real policy, but it is null (the field left blank), not a
           number chosen to be out of reach. */
        When(x => x.MaxCarryoverDays.HasValue, () =>
        {
            RuleFor(x => x.MaxCarryoverDays)
                .Cascade(CascadeMode.Stop)
                .Must(days => days >= 0)
                .WithMessage("Max carryover days cannot be negative.")
                .Must((request, days) => days <= request.DefaultAllowance)
                .WithMessage(request =>
                    $"Max carryover cannot exceed the allowance of {request.DefaultAllowance} days. Leave it blank for no cap.");
        });
        RuleFor(x => x.MinNoticeDays).InclusiveBetween(0, 365);
        RuleFor(x => x.MaxConsecutiveDays).InclusiveBetween(0, 365);
        // Months of service before the type is offered; 0 is no minimum. Ten years
        // covers any sabbatical policy, and a larger number is a typed year.
        RuleFor(x => x.MinServiceMonths).InclusiveBetween(0, 120);

        /* Pro-rating scales a type's own allowance for a mid-year joiner. Any type
           with a flat allowance may ask for it — the balance type's is enforced by
           AnnualLeaveBalanceCalculator, every other type's is the figure the balance
           rows quote, which is all a non-balance allowance is. A per-child type has
           no flat allowance: its budget is per child and bounded by the child's age,
           not the leave year, so there is nothing for the switch to scale. */
        RuleFor(x => x.ProRateFirstYear)
            .Must((request, proRate) => !proRate || !request.PerChildEntitlement)
            .WithMessage("A per-child leave type has no yearly allowance to pro-rate.");

        /* Who a built-in type is offered to is what the type is, not a setting on it:
           Annual Leave is the pool everyone's balance budgets, Maternity Leave is for
           women and Paternity Leave for men. The dialog shows the radios read-only
           for these three; this is the server's half, so a caller going around the
           UI is told rather than quietly ignored. Every other type is free to choose. */
        RuleFor(x => x.AvailableTo)
            .Must((request, availableTo) =>
            {
                var fixedAvailability = SystemLeaveTypes.FixedAvailability(request.Name);
                return fixedAvailability is null || fixedAvailability == availableTo;
            })
            .WithMessage(request =>
                $"{request.Name} is a built-in leave type — who it is available to cannot be changed.");

        /* A per-child ledger belongs to Maternity and Paternity Leave and to nothing
           else. It is keyed by AnnualLeave.ChildId and a request against such a type
           must name a child, which only makes sense for the leave a birth grants —
           so it is not a flag any type may set. The edit dialog shows the three
           numbers for those two with no toggle and hides the section entirely for
           everything else; this is the server-side half of that. */
        RuleFor(x => x.PerChildEntitlement)
            .Must((request, perChild) =>
                !perChild || SystemLeaveTypes.SupportsPerChildEntitlement(request.Name))
            .WithMessage("Only Maternity, Paternity and Parental Leave can carry a per-child entitlement.");

        /* Only when the type is per-child: otherwise these three describe nothing, and
           every leave type that is not per-child has them at 0. */
        When(x => x.PerChildEntitlement, () =>
        {
            RuleFor(x => x.PerChildTotalWeeks)
                .InclusiveBetween(1, 260)
                .WithMessage("Total per child must be between 1 and 260 weeks.");

            /* The later children's totals are optional — null is "the same as the
               first child" — but once given they follow the first one's range. A 0
               is refused rather than read as "nothing for a second child": the
               entity falls back on one anyway, so accepting it would save a figure
               that means something other than what it says. */
            RuleFor(x => x.PerChildTotalWeeksSecondChild)
                .InclusiveBetween(1, 260)
                .When(x => x.PerChildTotalWeeksSecondChild.HasValue)
                .WithMessage("Total for the 2nd child must be between 1 and 260 weeks, or left blank to match the 1st.");

            RuleFor(x => x.PerChildTotalWeeksThirdChildOnwards)
                .InclusiveBetween(1, 260)
                .When(x => x.PerChildTotalWeeksThirdChildOnwards.HasValue)
                .WithMessage("Total from the 3rd child must be between 1 and 260 weeks, or left blank to match the 2nd.");

            // Bounded by the smallest of the totals: a yearly cap above any child's
            // lifetime total is a limit that child can never reach.
            RuleFor(x => x.PerChildWeeksPerYear)
                .InclusiveBetween(1, 52)
                .WithMessage("The yearly cap must be between 1 and 52 weeks.")
                .LessThanOrEqualTo(x => SmallestPerChildTotal(x))
                .WithMessage("The yearly cap cannot exceed the total per child.");

            RuleFor(x => x.ChildEligibleUntilAge)
                .InclusiveBetween(1, 30)
                .WithMessage("Children must stop being eligible between ages 1 and 30.");

            // A per-child type keeps its own ledger. Counted in the pooled balance
            // as well, one day of leave would be charged twice.
            RuleFor(x => x.AffectsBalance)
                .Equal(false)
                .WithMessage("A per-child leave type keeps its own ledger and must not also affect the pooled balance.");
        });
    }

    /// <summary>
    /// The lowest lifetime total any child could be given, with the same fallback
    /// reading as <see cref="LeaveType.PerChildTotalWeeksFor"/>: a blank later
    /// column is the one before it.
    /// </summary>
    private static int SmallestPerChildTotal(UpsertLeaveTypeRequest request)
    {
        var first = request.PerChildTotalWeeks;
        var second = request.PerChildTotalWeeksSecondChild is > 0 ? request.PerChildTotalWeeksSecondChild.Value : first;
        var third = request.PerChildTotalWeeksThirdChildOnwards is > 0 ? request.PerChildTotalWeeksThirdChildOnwards.Value : second;
        return Math.Min(first, Math.Min(second, third));
    }
}
