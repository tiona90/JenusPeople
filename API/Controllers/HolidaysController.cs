using Domain;
using Application.Holidays.Commands;
using Application.Holidays.Queries;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Asp.Versioning;

namespace API.Controllers;

[ApiVersion("1.0")]

public class HolidaysController : BaseApiController
{
    [HttpGet("countries")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<IActionResult> GetCountries(CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetCountries.Query(), cancellationToken));

    [HttpGet("{year:int}")]
    [Authorize]
    public async Task<IActionResult> GetHolidays(int year, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetHolidays.Query { Year = year }, cancellationToken));

    // Editing the calendar is system administration: the System Administrator
    // corrects what the provider gets wrong for the organisation.

    [HttpGet("manage/{year:int}")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<IActionResult> GetManagedHolidays(int year, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetManagedHolidays.Query { Year = year }, cancellationToken));

    [HttpPost]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<IActionResult> AddHoliday([FromBody] AddHoliday.Command command, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(command, cancellationToken));

    [HttpDelete("{id:int}")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<IActionResult> RemoveHoliday(int id, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new RemoveHoliday.Command { Id = id }, cancellationToken));

    [HttpPut("{id:int}/restore")]
    [Authorize(Roles = AppRoles.SystemAdministrator)]
    public async Task<IActionResult> RestoreHoliday(int id, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new RestoreHoliday.Command { Id = id }, cancellationToken));
}
