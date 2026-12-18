using Application.Projects.DTOs;
using Application.Projects.Support;
using Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Persistence;

namespace Application.Projects.Queries;

public class GetProjectList
{
    public class Query : IRequest<List<ProjectDto>>
    {
        public string RequestingUserId { get; set; } = string.Empty;
        public bool IsAdmin { get; set; }
        public bool IsManager { get; set; }
    }

    public class Handler(AppDbContext context) : IRequestHandler<Query, List<ProjectDto>>
    {
        public async Task<List<ProjectDto>> Handle(Query request, CancellationToken cancellationToken)
        {
            var now = DateTime.UtcNow.Date;
            // Monday-anchored week
            var dow = (int)now.DayOfWeek;
            var daysFromMonday = dow == 0 ? 6 : dow - 1;
            var weekStart = now.AddDays(-daysFromMonday);
            var weekEnd = weekStart.AddDays(7);
            var monthStart = new DateTime(now.Year, now.Month, 1);
            var yearStart = new DateTime(now.Year, 1, 1);

            var visible = await ProjectScope.ApplyAsync(
                context,
                context.Projects.AsNoTracking(),
                request.RequestingUserId,
                request.IsAdmin,
                request.IsManager,
                cancellationToken);

            var projects = await visible
                .OrderBy(p => p.Name)
                .ToListAsync(cancellationToken);

            if (projects.Count == 0) return new List<ProjectDto>();

            var projectIds = projects.Select(p => p.Id).ToList();

            var authorIds = projects.SelectMany(p => new[] { p.CreatedById, p.UpdatedById })
                .Where(id => id != null).Distinct().ToList();
            var authorNames = await context.Users.AsNoTracking()
                .Where(u => authorIds.Contains(u.Id))
                .ToDictionaryAsync(u => u.Id, u => u.DisplayName ?? u.Email, cancellationToken);
            string? AuthorName(string? id) => id != null && authorNames.TryGetValue(id, out var n) ? n : null;

            var departmentAssignments = await context.ProjectDepartments
                .AsNoTracking()
                .Where(a => projectIds.Contains(a.ProjectId))
                .OrderBy(a => a.Department!.Name)
                .Select(a => new
                {
                    a.ProjectId,
                    Department = new ProjectDepartmentDto
                    {
                        Id = a.DepartmentId,
                        Name = a.Department!.Name,
                    }
                })
                .ToListAsync(cancellationToken);

            var activityAssignments = await context.ProjectActivityAssignments
                .AsNoTracking()
                .Where(a => projectIds.Contains(a.ProjectId))
                .OrderBy(a => a.ActivityType!.Name)
                .Select(a => new
                {
                    a.ProjectId,
                    Activity = new ProjectActivityDto
                    {
                        Id = a.ActivityTypeId,
                        Name = a.ActivityType!.Name,
                        Icon = a.ActivityType.Icon,
                        ColorKey = a.ActivityType.ColorKey,
                    }
                })
                .ToListAsync(cancellationToken);

            var componentAssignments = await context.ProjectComponentAssignments
                .AsNoTracking()
                .Where(a => projectIds.Contains(a.ProjectId))
                .OrderBy(a => a.Component!.Name)
                .Select(a => new
                {
                    a.ProjectId,
                    Component = new ProjectComponentSummaryDto
                    {
                        Id = a.ComponentId,
                        Name = a.Component!.Name,
                        Icon = a.Component.Icon,
                        ColorKey = a.Component.ColorKey,
                    }
                })
                .ToListAsync(cancellationToken);

            var typeAssignments = await context.ProjectTypeAssignments
                .AsNoTracking()
                .Where(a => projectIds.Contains(a.ProjectId))
                .OrderBy(a => a.ProjectType!.Name)
                .Select(a => new
                {
                    a.ProjectId,
                    Type = new ProjectTypeSummaryDto
                    {
                        Id = a.ProjectTypeId,
                        Name = a.ProjectType!.Name,
                        Icon = a.ProjectType.Icon,
                        ColorKey = a.ProjectType.ColorKey,
                    }
                })
                .ToListAsync(cancellationToken);

            var ytdEntries = await context.TimesheetEntries
                .AsNoTracking()
                .Where(e => projectIds.Contains(e.ProjectId) && e.Date >= yearStart)
                .Select(e => new
                {
                    e.ProjectId,
                    e.Date,
                    e.HoursWorked,
                    UserId = e.Timesheet!.Employee!.UserId,
                    DisplayName = e.Timesheet!.Employee!.User!.DisplayName
                })
                .ToListAsync(cancellationToken);

            var result = new List<ProjectDto>(projects.Count);

            foreach (var p in projects)
            {
                var entries = ytdEntries.Where(e => e.ProjectId == p.Id).ToList();
                var weekly = entries.Where(e => e.Date >= weekStart && e.Date < weekEnd).Sum(e => e.HoursWorked);
                var monthly = entries.Where(e => e.Date >= monthStart).Sum(e => e.HoursWorked);
                var ytd = entries.Sum(e => e.HoursWorked);

                var team = entries
                    .Where(e => !string.IsNullOrEmpty(e.UserId))
                    .GroupBy(e => new { e.UserId, e.DisplayName })
                    .Select(g => new ProjectTeamMemberDto
                    {
                        UserId = g.Key.UserId,
                        DisplayName = g.Key.DisplayName ?? string.Empty,
                        HoursThisWeek = g.Where(x => x.Date >= weekStart && x.Date < weekEnd).Sum(x => x.HoursWorked)
                    })
                    .OrderByDescending(m => m.HoursThisWeek)
                    .ThenBy(m => m.DisplayName)
                    .ToList();

                result.Add(new ProjectDto
                {
                    Id = p.Id,
                    Name = p.Name,
                    Code = p.Code,
                    Description = p.Description ?? string.Empty,
                    IsActive = p.IsActive,
                    Status = p.Status,
                    Departments = departmentAssignments.Where(a => a.ProjectId == p.Id).Select(a => a.Department).ToList(),
                    ColorKey = string.IsNullOrEmpty(p.ColorKey) ? "p1" : p.ColorKey,
                    Icon = string.IsNullOrEmpty(p.Icon) ? "📁" : p.Icon,
                    CreatedAt = p.CreatedAt,
                    CreatedByName = AuthorName(p.CreatedById),
                    UpdatedAt = p.UpdatedAt,
                    UpdatedByName = AuthorName(p.UpdatedById),
                    HoursThisWeek = weekly,
                    HoursThisMonth = monthly,
                    HoursYTD = ytd,
                    TeamSize = team.Count,
                    Team = team,
                    Activities = activityAssignments.Where(a => a.ProjectId == p.Id).Select(a => a.Activity).ToList(),
                    Components = componentAssignments.Where(a => a.ProjectId == p.Id).Select(a => a.Component).ToList(),
                    Types = typeAssignments.Where(a => a.ProjectId == p.Id).Select(a => a.Type).ToList()
                });
            }

            return result;
        }
    }
}
