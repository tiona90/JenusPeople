namespace Domain;

public class TimesheetEntryActivityType
{
    public string EntryId { get; set; } = string.Empty;
    public int ActivityTypeId { get; set; }

    public TimesheetEntry? Entry { get; set; }
    public ProjectActivityType? ActivityType { get; set; }
}
