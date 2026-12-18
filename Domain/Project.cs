using System;
using System.Collections.Generic;
using Domain.Interfaces;

namespace Domain;

public enum ProjectStatus
{
    Active = 0,
    OnHold = 1,
    Inactive = 2
}

public class Project : ISoftDeletable, IAuditable
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Code { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public ProjectStatus Status { get; set; } = ProjectStatus.Active;
    public string ColorKey { get; set; } = "p1";

    // An emoji shown on the project's card, as on a project type. Rows predating it read the default.
    public string Icon { get; set; } = "📁";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Audit stamps. Plain ids with no foreign key onto User (see Department). Null on rows
    // predating them; CreatedAt already existed, so only the authors and the update are new.
    public string? CreatedById { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public string? UpdatedById { get; set; }
    public bool IsDeleted { get; set; }
    public ICollection<TimesheetEntry> TimesheetEntries { get; set; } = new List<TimesheetEntry>();
    public ICollection<ProjectActivityAssignment> ActivityAssignments { get; set; } = new List<ProjectActivityAssignment>();

    /// <summary>
    /// The components this project is made up of, narrowed from the org-wide
    /// catalogue. Empty means the project has declared none.
    /// </summary>
    public ICollection<ProjectComponentAssignment> ComponentAssignments { get; set; } = new List<ProjectComponentAssignment>();

    /// <summary>
    /// What kinds of engagement this project is, narrowed from the org-wide
    /// catalogue. A project can be several at once, and empty means it has not
    /// been classified — never filled in with a guess.
    /// </summary>
    public ICollection<ProjectTypeAssignment> TypeAssignments { get; set; } = new List<ProjectTypeAssignment>();

    /// <summary>
    /// The departments this project belongs to, which is also who can see it.
    /// Never legitimately empty — see <see cref="ProjectDepartment"/>.
    /// </summary>
    public ICollection<ProjectDepartment> DepartmentAssignments { get; set; } = new List<ProjectDepartment>();
}
