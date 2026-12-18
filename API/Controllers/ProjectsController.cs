using Application.Projects.Commands;
using Application.Projects.DTOs;
using Application.Projects.Queries;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Asp.Versioning;
using System.Security.Claims;

namespace API.Controllers;

[ApiVersion("1.0")]

public class ProjectsController : BaseApiController
{
    [HttpGet]
    [Authorize]
    public async Task<ActionResult<List<ProjectDto>>> GetProjects()
    {
        return await Mediator.Send(new GetProjectList.Query
        {
            RequestingUserId = ResolveUserId(),
            IsAdmin = User.IsSystemAdministrator(),
            IsManager = User.IsDepartmentScoped(),
        });
    }

    [HttpPost]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<ActionResult<ProjectDto>> CreateProject(UpsertProjectRequest request)
    {
        var result = await Mediator.Send(new CreateProject.Command { Project = request, RequestingUserId = User.FindFirstValue(ClaimTypes.NameIdentifier) });
        return HandleResult(result);
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<ActionResult<ProjectDto>> UpdateProject(int id, UpsertProjectRequest request)
    {
        var result = await Mediator.Send(new UpdateProject.Command { Id = id, Project = request, RequestingUserId = User.FindFirstValue(ClaimTypes.NameIdentifier) });
        return HandleResult(result);
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<ActionResult> DeleteProject(int id)
    {
        var result = await Mediator.Send(new DeleteProject.Command { Id = id });
        return HandleResult(result);
    }

    private string ResolveUserId() =>
        User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? User.FindFirstValue("sub")
        ?? User.Identity?.Name
        ?? string.Empty;
}
