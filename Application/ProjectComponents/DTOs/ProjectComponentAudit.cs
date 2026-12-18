using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.ProjectComponents.DTOs;

/// <summary>Fills the author names on a write handler's reply, as <c>GetProjectComponentList</c> does for a row.</summary>
internal static class ProjectComponentAudit
{
    public static async Task<ProjectComponentDto> NameAuthorsAsync(
        AppDbContext context, Domain.ProjectComponent entity, ProjectComponentDto dto, CancellationToken cancellationToken)
    {
        async Task<string?> NameOf(string? id) => id is null ? null
            : await context.Users.Where(u => u.Id == id)
                .Select(u => u.DisplayName ?? u.Email).FirstOrDefaultAsync(cancellationToken);

        dto.CreatedByName = await NameOf(entity.CreatedById);
        dto.UpdatedByName = await NameOf(entity.UpdatedById);
        return dto;
    }
}
