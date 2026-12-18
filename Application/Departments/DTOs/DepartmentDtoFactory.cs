using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Departments.DTOs;

/// <summary>The write handlers' reply, shaped like a row of <c>GetDepartmentList</c>.</summary>
internal static class DepartmentDtoFactory
{
    public static async Task<DepartmentDto> CreateAsync(
        AppDbContext context, Domain.Department department, CancellationToken cancellationToken)
    {
        async Task<string?> NameOf(string? id) => id is null ? null
            : await context.Users.Where(u => u.Id == id)
                .Select(u => u.DisplayName ?? u.Email).FirstOrDefaultAsync(cancellationToken);

        return new DepartmentDto
        {
            Id = department.Id,
            Name = department.Name,
            Code = department.Code,
            IsActive = department.IsActive,
            CreatedAt = department.CreatedAt,
            CreatedByName = await NameOf(department.CreatedById),
            UpdatedAt = department.UpdatedAt,
            UpdatedByName = await NameOf(department.UpdatedById)
        };
    }
}
