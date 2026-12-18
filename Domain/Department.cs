namespace Domain;

public class Department
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Code { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Audit stamps. Deliberately plain ids with no foreign key onto User: a Restrict FK
    // would have to be unpicked in DeleteAdminUser, and a SetNull one makes SQL Server
    // refuse the two-paths-to-one-table shape. A leaver's name simply stops resolving.
    // All three are null on rows that predate them (and on seeded ones).
    public string? CreatedById { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public string? UpdatedById { get; set; }

    public ICollection<UserDepartment> UserDepartments { get; set; } = new List<UserDepartment>();
    public ICollection<EmployeeProfile> EmployeeProfiles { get; set; } = new List<EmployeeProfile>();
    public ICollection<AnnualLeave> AnnualLeaves { get; set; } = new List<AnnualLeave>();
    public ICollection<ProjectDepartment> ProjectAssignments { get; set; } = new List<ProjectDepartment>();
    public ICollection<Timesheet> Timesheets { get; set; } = new List<Timesheet>();
}
