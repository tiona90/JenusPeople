namespace Application.Settings.DTOs;

public class AppSettingsDto
{

    public int LeaveYearStartMonth { get; set; }
    public bool AutoRunRollover { get; set; }
    public bool SendYearEndWarningEmails { get; set; }
    public bool BlockLeaveSpanningIntoNextYear { get; set; }
    public int NextYearBookingOpensDaysBeforeYearEnd { get; set; } = 31;
    public bool NotifyManagersOfTeamExpiries { get; set; }
    public string? HolidayCountryCode { get; set; }
    public string? HolidayCountryName { get; set; }

    // ── Organization settings ──────────────────────────────────────────────
    public string WorkingHoursStart { get; set; } = "09:00";
    public string WorkingHoursEnd { get; set; } = "18:00";
    public string TimeZoneId { get; set; } = "UTC";
    public int LateGraceMinutes { get; set; }
    public int FinancialYearStartMonth { get; set; } = 1;
    public string WorkingDays { get; set; } = "mon-fri";
    public string WorkingDaysCustom { get; set; } = "mon,tue,wed,thu,fri";

    // The break: "none" | "fixed" | "flexible"; the window is read in fixed mode
    // and the duration in flexible mode.
    public string BreakMode { get; set; } = "none";
    public string BreakStart { get; set; } = "13:00";
    public string BreakEnd { get; set; } = "14:00";
    public int BreakMinutes { get; set; }

    // ── Timesheet policy ───────────────────────────────────────────────────
    public int WeeklyHoursTarget { get; set; } = 40;
    public string TimesheetSubmissionDeadlineDay { get; set; } = "fri";
    public string TimesheetSubmissionDeadlineTime { get; set; } = "18:00";

    // ── Email notification preferences ─────────────────────────────────────
    public bool EmailNotificationsEnabled { get; set; } = true;
    public bool EmailDailyDigest { get; set; } = true;
    public bool EmailUrgentOnly { get; set; }

    // ── Reminders ──────────────────────────────────────────────────────────
    public List<ReminderSettingDto> Reminders { get; set; } = new();
}
