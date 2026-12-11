using Domain;

namespace Application.Timesheets.Support;

/// <summary>
/// Pure rules for individual timesheet entries. Caller is responsible for
/// loading the existing entries for the same timesheet/employee and passing
/// them in; this class never touches the DbContext.
/// </summary>
public static class TimesheetEntryValidator
{
    public const decimal MaxHoursPerDay = 24m;

    public const string OutsideWeekMessage = "That date is outside this timesheet's week.";

    public const string TwoDecimalsMessage = "Hours can have at most two decimal places.";

    /// <summary>TimesheetEntry.NotesMaxLength. A longer value used to reach SQL Server and surface as a 500.</summary>
    public const int NotesMaxLength = TimesheetEntry.NotesMaxLength;

    public const string NotesTooLongMessage = "Description / notes can be at most 10,000 characters.";

    /// <summary>Any hours with no more than two decimals (0.15, 0.3, 0.75) — what the column stores.</summary>
    public static bool HasAtMostTwoDecimals(decimal hours) => decimal.Round(hours, 2) == hours;

    public readonly record struct ValidationResult(bool IsValid, string? Error)
    {
        public static ValidationResult Ok() => new(true, null);
        public static ValidationResult Fail(string error) => new(false, error);
    }

    /// <summary>
    /// Validates that <paramref name="candidate"/> can be saved without:
    ///   - non-positive hours,
    ///   - hours exceeding 24 in a single entry,
    ///   - a date in the future,
    ///   - an activity the project has not assigned,
    ///   - a type the project is not classified as,
    ///   - a component the project is not made up of,
    ///   - duplicating an existing project, type, component *and task* on the same date (overlap),
    ///   - pushing the same-day total above 24 hours.
    ///
    /// <paramref name="existing"/> should contain all entries for the same
    /// employee/timesheet, INCLUDING the candidate itself if it's an update —
    /// the candidate is filtered out by Id before comparisons.
    ///
    /// <paramref name="today"/> is optional; defaults to <see cref="DateTime.UtcNow"/>.
    /// Tests should pass an explicit value to avoid wall-clock coupling.
    ///
    /// <paramref name="assignedActivityTypeIds"/> is the activity types the
    /// candidate's project has narrowed itself to. Null or empty means it has
    /// narrowed nothing, and any activity is allowed.
    ///
    /// <paramref name="assignedProjectTypeIds"/> is the types the candidate's
    /// project is classified as. Null or empty means it is unclassified — a valid
    /// state — and any type is allowed.
    ///
    /// <paramref name="assignedComponentIds"/> is the components the candidate's
    /// project is made up of. Null or empty means it has declared none, and any
    /// component is allowed.
    /// </summary>
    public static ValidationResult Validate(
        TimesheetEntry candidate,
        IEnumerable<TimesheetEntry> existing,
        DateTime? today = null,
        IReadOnlyCollection<int>? assignedActivityTypeIds = null,
        IReadOnlyCollection<int>? assignedProjectTypeIds = null,
        IReadOnlyCollection<int>? assignedComponentIds = null,
        (DateTime Start, DateTime End)? period = null)
    {
        if (string.IsNullOrWhiteSpace(candidate.Notes))
            return ValidationResult.Fail("Description / notes is required.");

        if (candidate.Notes.Length > NotesMaxLength)
            return ValidationResult.Fail(NotesTooLongMessage);

        if (candidate.HoursWorked <= 0)
            return ValidationResult.Fail("Hours worked must be greater than zero.");

        if (candidate.HoursWorked > MaxHoursPerDay)
            return ValidationResult.Fail($"A single entry cannot exceed {MaxHoursPerDay} hours.");

        // The column is decimal(4,2): a third decimal would be rounded away on save.
        if (!HasAtMostTwoDecimals(candidate.HoursWorked))
            return ValidationResult.Fail(TwoDecimalsMessage);

        var todayDate = (today ?? DateTime.UtcNow).Date;
        if (candidate.Date.Date > todayDate)
            return ValidationResult.Fail("Entries for future dates are not allowed.");

        // An entry belongs to its sheet's week. One dated outside it counted in
        // TotalHours but showed nowhere — not in the daily breakdown, not in the
        // editor — and the editor's next save deleted it.
        if (period is { } week && (candidate.Date.Date < week.Start.Date || candidate.Date.Date > week.End.Date))
            return ValidationResult.Fail(OutsideWeekMessage);

        // A project that has narrowed the activity catalogue accepts only what it
        // assigned. One that has assigned nothing accepts any activity, which is
        // every project that predates project-level assignment.
        if (assignedActivityTypeIds is { Count: > 0 }
            && candidate.ActivityTypes.Any(a => !assignedActivityTypeIds.Contains(a.ActivityTypeId)))
            return ValidationResult.Fail("That activity is not available on this project.");

        // Same shape as the activity rule: a classified project accepts only the
        // types it carries, an unclassified one accepts anything, and an entry
        // with no type is always fine.
        if (assignedProjectTypeIds is { Count: > 0 }
            && candidate.ProjectTypeId.HasValue
            && !assignedProjectTypeIds.Contains(candidate.ProjectTypeId.Value))
            return ValidationResult.Fail("That type is not available on this project.");

        // And again for components, narrowed by the project exactly as the
        // activity is.
        if (assignedComponentIds is { Count: > 0 }
            && candidate.ProjectComponentId.HasValue
            && !assignedComponentIds.Contains(candidate.ProjectComponentId.Value))
            return ValidationResult.Fail("That component is not available on this project.");

        var sameDayEntries = existing
            .Where(e => e.Id != candidate.Id && e.Date.Date == candidate.Date.Date)
            .ToList();

        // Project, type, component, task and description together form the duplicate
        // key — activity is not part of it, since one entry carries several. Two
        // tasks, or two descriptions, on one project are two pieces of work; only a
        // row repeating the same description is a duplicate. Rows that leave all of
        // them blank still collide, which is the pre-type behaviour unchanged.
        static string Described(string? notes) => (notes ?? string.Empty).Trim();
        if (sameDayEntries.Any(e =>
                e.ProjectId == candidate.ProjectId
                && e.ProjectTypeId == candidate.ProjectTypeId
                && e.ProjectComponentId == candidate.ProjectComponentId
                && e.WorkTaskId == candidate.WorkTaskId
                && string.Equals(Described(e.Notes), Described(candidate.Notes), StringComparison.OrdinalIgnoreCase)))
            return ValidationResult.Fail("An entry with the same project, type, component and description on this date already exists.");

        var dailyTotal = sameDayEntries.Sum(e => e.HoursWorked) + candidate.HoursWorked;
        if (dailyTotal > MaxHoursPerDay)
            return ValidationResult.Fail(
                $"Total hours for {candidate.Date:yyyy-MM-dd} would be {dailyTotal} — exceeds the {MaxHoursPerDay}-hour daily cap.");

        return ValidationResult.Ok();
    }
}
