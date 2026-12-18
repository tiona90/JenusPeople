using Application.SystemLog;
using Asp.Versioning;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace API.Controllers;

[ApiVersion("1.0")]
public class SystemLogController(IWebHostEnvironment environment) : BaseApiController
{
    // The server's own log, one day at a time. Keeping the system running is system
    // administration, and the lines carry user ids and exception text — nothing for HR.
    [HttpGet]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<ActionResult> GetLog(
        [FromQuery] DateOnly? date,
        [FromQuery] string? minLevel,
        [FromQuery] string? search,
        [FromQuery] int take = GetSystemLog.DefaultTake)
    {
        var result = await Mediator.Send(new GetSystemLog.Query
        {
            LogDirectory = Path.Combine(environment.ContentRootPath, "Logs"),
            Date = date,
            MinLevel = minLevel,
            Search = search,
            Take = take,
        });
        return HandleResult(result);
    }

    // How the API behaved today — requests, failures, response times — for the
    // System Administrator's dashboard. Same gate and same source as the log itself.
    [HttpGet("summary")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<ActionResult> GetLogSummary()
    {
        var result = await Mediator.Send(new GetSystemLogSummary.Query
        {
            LogDirectory = Path.Combine(environment.ContentRootPath, "Logs"),
        });
        return HandleResult(result);
    }
}
