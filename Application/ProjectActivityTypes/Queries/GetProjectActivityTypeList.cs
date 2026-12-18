using Application.ProjectActivityTypes.DTOs;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.ProjectActivityTypes.Queries;

public class GetProjectActivityTypeList
{
    public class Query : IRequest<List<ProjectActivityTypeDto>>
    {
    }

    public class Handler(AppDbContext context) : IRequestHandler<Query, List<ProjectActivityTypeDto>>
    {
        public async Task<List<ProjectActivityTypeDto>> Handle(Query request, CancellationToken cancellationToken)
        {
            return await context.ProjectActivityTypes
                .AsNoTracking()
                .OrderBy(a => a.Name)
                .Select(a => new ProjectActivityTypeDto
                {
                    Id = a.Id,
                    Name = a.Name,
                    Description = a.Description,
                    Icon = a.Icon,
                    ColorKey = a.ColorKey,
                    IsActive = a.IsActive,
                    CreatedAt = a.CreatedAt,
                    CreatedByName = context.Users.Where(u => u.Id == a.CreatedById)
                        .Select(u => u.DisplayName ?? u.Email).FirstOrDefault(),
                    UpdatedAt = a.UpdatedAt,
                    UpdatedByName = context.Users.Where(u => u.Id == a.UpdatedById)
                        .Select(u => u.DisplayName ?? u.Email).FirstOrDefault(),
                    HoursYtd = 0,
                    UsedInProjects = a.ProjectAssignments.Count,
                })
                .ToListAsync(cancellationToken);
        }
    }
}
