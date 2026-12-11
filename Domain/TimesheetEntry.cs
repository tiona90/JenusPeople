using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations.Schema;
using System.Linq;
using System.Text.Json.Serialization;

namespace Domain;

public class TimesheetEntry
{
    /// <summary>
    /// Longest description an entry may carry: room for well over 1,000 words.
    /// Above SQL Server's 4,000-character nvarchar(n) limit, so the column is nvarchar(max)
    /// (migration <c>WidenTimesheetEntryNotes</c>); this rule is what bounds it.
    /// </summary>
    public const int NotesMaxLength = 10_000;


    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string TimesheetId { get; set; } = string.Empty;
    public Timesheet? Timesheet { get; set; }
    public int ProjectId { get; set; }
    public Project? Project { get; set; }
    public DateTime Date { get; set; }
    public decimal HoursWorked { get; set; }
    public string? Notes { get; set; }

    // Which kind of engagement this row's work was — one of the types its project
    // is classified as (Task, Issue, Inquiry, Support). The project may carry
    // several; an entry picks at most one. Nullable for the same two reasons the
    // activity is: every row predating the field has none, and a project that is
    // itself unclassified has none to offer.
    public int? ProjectTypeId { get; set; }
    public ProjectType? ProjectType { get; set; }

    // Which part of the product the work was done on — one of the components its
    // project is made up of (DM, Lasernet, jDocs). Narrowed by the project the
    // same way the activity is, and nullable for the same reasons.
    public int? ProjectComponentId { get; set; }
    public ProjectComponent? ProjectComponent { get; set; }

    // Activity categories (Development, Testing, …) this entry is logged against.
    // Multiple allowed; persisted via junction table TimesheetEntryActivityTypes.
    [JsonIgnore]
    public ICollection<TimesheetEntryActivityType> ActivityTypes { get; set; } = [];

    [NotMapped]
    public IReadOnlyList<int> ActivityTypeIds => ActivityTypes.Select(a => a.ActivityTypeId).ToList();

    // Which of the owner's tasks the hours went on. Optional, and nullable for
    // every row predating the link. Counted towards WorkTask.TargetHours on every
    // read; set to null (the hours stay) when the task is deleted.
    public int? WorkTaskId { get; set; }
    public WorkTask? WorkTask { get; set; }
}
