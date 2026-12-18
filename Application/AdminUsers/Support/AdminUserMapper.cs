using Application.AdminUsers.DTOs;
using Domain;

namespace Application.AdminUsers.Support;

/// <summary>
/// Builds the response body for every admin-user endpoint.
///
/// Shared so that actions already moved to MediatR and actions still handled in
/// the controller return byte-identical bodies — the frontend types both as
/// AdminUser, and a migration that quietly changed a field would surface as a
/// broken admin panel rather than a failing test.
/// </summary>
public static class AdminUserMapper
{
    public static AdminUserDto ToDto(User user, IEnumerable<string> roles, IEnumerable<int>? departmentIds = null,
        IReadOnlyDictionary<string, string>? names = null) => new()
    {
        Id = user.Id,
        UserName = user.UserName ?? string.Empty,
        Email = user.Email ?? string.Empty,
        DisplayName = user.DisplayName,
        ImageUrl = user.ImageUrl ?? string.Empty,
        PhoneNumber = user.PhoneNumber,
        DateOfBirth = user.DateOfBirth,
        Gender = user.Gender,
        EmailConfirmed = user.EmailConfirmed,
        IsActive = user.IsActive,
        CreatedAt = user.CreatedAt,
        CreatedByName = NameOf(names, user.CreatedById),
        UpdatedAt = user.UpdatedAt,
        UpdatedByName = NameOf(names, user.UpdatedById),
        Roles = roles.OrderBy(r => r).ToList(),
        DepartmentIds = (departmentIds ?? []).Distinct().OrderBy(id => id).ToList(),
    };

    private static string? NameOf(IReadOnlyDictionary<string, string>? names, string? id) =>
        id is not null && names is not null && names.TryGetValue(id, out var n) ? n : null;

    /// <summary>Display names of everyone who created or last updated one of <paramref name="users"/>.</summary>
    public static async Task<IReadOnlyDictionary<string, string>> LoadNamesAsync(
        Microsoft.AspNetCore.Identity.UserManager<User> userManager, IEnumerable<User> users, CancellationToken cancellationToken)
    {
        var ids = users.SelectMany(u => new[] { u.CreatedById, u.UpdatedById })
            .Where(id => !string.IsNullOrEmpty(id)).Select(id => id!).Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<string, string>();
        var rows = await Microsoft.EntityFrameworkCore.EntityFrameworkQueryableExtensions.ToListAsync(
            userManager.Users.Where(u => ids.Contains(u.Id)).Select(u => new { u.Id, Name = u.DisplayName != "" ? u.DisplayName : u.Email }),
            cancellationToken);
        return rows.ToDictionary(r => r.Id, r => r.Name ?? string.Empty);
    }
}
