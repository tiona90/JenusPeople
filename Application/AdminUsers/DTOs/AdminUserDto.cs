using Domain;

namespace Application.AdminUsers.DTOs;

public class AdminUserDto
{
    public string Id { get; set; } = string.Empty;
    public string UserName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string ImageUrl { get; set; } = string.Empty;
    public string? PhoneNumber { get; set; }
    public DateOnly? DateOfBirth { get; set; }
    /// <summary>Serialises as "Male" / "Female"; null means not specified.</summary>
    public Gender? Gender { get; set; }
    public bool EmailConfirmed { get; set; }
    public bool IsActive { get; set; }
    public DateTime? CreatedAt { get; set; }
    public string? CreatedByName { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public string? UpdatedByName { get; set; }
    public List<string> Roles { get; set; } = new();

    /// <summary>
    /// The departments assigned to this person through <c>UserDepartment</c>: an HR
    /// Administrator's whole scope, a Manager's extra departments, empty for everyone
    /// else. Ids only — the Users panel already holds the department list.
    /// </summary>
    public List<int> DepartmentIds { get; set; } = new();

    /// <summary>
    /// Set only on the create response: whether the welcome email carrying the
    /// set-your-password link actually left the building. Null elsewhere, since
    /// there is nothing to report when simply reading a user.
    /// </summary>
    public bool? InviteEmailSent { get; set; }
}