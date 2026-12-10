using Application.Children.DTOs;
using FluentValidation;

namespace Application.Children.Validators;

public class UpsertChildRequestValidator : AbstractValidator<UpsertChildRequest>
{
    /// <summary>
    /// How far ahead a child's date of birth may be: an expected child is
    /// declared with the due date, so maternity and paternity leave can be filed
    /// before the birth. A pregnancy runs about 40 weeks, so ten months covers
    /// the earliest anyone would declare one while still catching a typed year.
    /// The eligibility arithmetic already reads a future birth as age 0.
    /// </summary>
    public const int MaxMonthsAhead = 10;

    public const string TooFarAheadMessage =
        "An expected child's due date can be at most 10 months away.";

    public UpsertChildRequestValidator()
    {
        RuleFor(x => x.Name)
            .Cascade(CascadeMode.Stop)
            .NotEmpty()
            .WithMessage("The child's name is required.")
            .Must(name => !string.IsNullOrWhiteSpace(name))
            .WithMessage("The child's name is required.")
            .MaximumLength(100)
            .WithMessage("The child's name must not exceed 100 characters.");

        RuleFor(x => x.DateOfBirth)
            .NotEqual(default(DateOnly))
            .WithMessage("The child's date of birth is required.")
            .LessThanOrEqualTo(_ => DateOnly.FromDateTime(DateTime.UtcNow).AddMonths(MaxMonthsAhead))
            .WithMessage(TooFarAheadMessage)
            // Bounds the eligibility arithmetic and catches a mistyped year, which
            // would otherwise read as a child who is 1900 years old.
            .GreaterThan(new DateOnly(1900, 1, 1))
            .WithMessage("Check the child's date of birth.");
    }
}
