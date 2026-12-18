using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Projects.Support;

/// <summary>Resolves the author names on a project's audit trail, as <c>GetProjectList</c> does for a row.</summary>
internal static class ProjectAudit
{
    public static async Task<string?> NameOfAsync(AppDbContext context, string? userId, CancellationToken cancellationToken) =>
        userId is null ? null
            : await context.Users.Where(u => u.Id == userId)
                .Select(u => u.DisplayName ?? u.Email).FirstOrDefaultAsync(cancellationToken);
}
