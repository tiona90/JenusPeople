using System.Security.Claims;
using Application.Assistant;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace API.Controllers;

/// <summary>
/// The HR assistant. HR Administrator only; every answer is scoped to the
/// caller's departments inside the intents.
/// </summary>
[Authorize(Roles = AppRoles.HrAdministrator)]
public class AssistantController : BaseApiController
{
    private string ResolveUserId() =>
        User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? User.FindFirstValue("sub")
        ?? User.Identity?.Name
        ?? string.Empty;

    // POST: api/assistant/ask
    [HttpPost("ask")]
    [EnableRateLimiting("assistant")]
    [ProducesResponseType(typeof(AssistantAnswer), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> Ask([FromBody] AskAssistantRequest body, CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(
            new AskAssistant.Query
            {
                Message = body.Message,
                RequestingUserId = ResolveUserId(),
                History = body.History ?? [],
            },
            cancellationToken));

    // GET: api/assistant/suggestions
    [HttpGet("suggestions")]
    [ProducesResponseType(typeof(List<string>), StatusCodes.Status200OK)]
    public async Task<ActionResult> Suggestions(CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetAssistantSuggestions.Query(), cancellationToken));

    // GET: api/assistant/status
    [HttpGet("status")]
    [ProducesResponseType(typeof(AssistantStatusDto), StatusCodes.Status200OK)]
    public async Task<ActionResult> Status(CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetAssistantStatus.Query(), cancellationToken));
}
