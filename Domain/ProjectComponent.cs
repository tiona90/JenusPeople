namespace Domain;

// A deliverable a project is made of (DM, Lasernet, jDocs, …). An org-wide
// catalogue admins curate, mirroring how ProjectActivityType is configured —
// the difference being that an activity type says what kind of work was done,
// while a component says which part of the product it was done on.
//
// Projects declare which components they are made up of, through
// ProjectComponentAssignment. Timesheet entries still do not log against a
// component, so deleting one only releases it from its projects.
public class ProjectComponent
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;

    public string Icon { get; set; } = "🧩";
    public string ColorKey { get; set; } = "default";

    // Enabled components are the ones offered elsewhere; disabled ones stay in
    // the catalogue but are hidden from pickers.
    public bool IsActive { get; set; } = true;

    // Audit stamps. Plain ids with no foreign key onto User (see Department). All null
    // on rows predating them — CreatedAt included, since the real date is unknown.
    public DateTime? CreatedAt { get; set; }
    public string? CreatedById { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public string? UpdatedById { get; set; }

    // The projects that have declared this component.
    public ICollection<ProjectComponentAssignment> ProjectAssignments { get; set; } = new List<ProjectComponentAssignment>();
}
