using System.Security.Claims;
using Application.Assistant;
using Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace API.Controllers;

/// <summary>
/// The assistant for HR Administrators and Managers. Every other role is refused.
/// The caller's role is resolved here from the signed-in user (HR wins when both
/// are held) and decides which intents and tools exist and how far they reach;
/// every answer is scoped to the caller's departments inside the intents.
/// </summary>
[Authorize(Roles = AppRoles.AssistantRoles)]
public class AssistantController : BaseApiController
{
    private string ResolveUserId() =>
        User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? User.FindFirstValue("sub")
        ?? User.Identity?.Name
        ?? string.Empty;

    private AssistantRole ResolveRole() =>
        User.IsHrAdministrator() ? AssistantRole.Hr : AssistantRole.Manager;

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
                Role = ResolveRole(),
                History = body.History ?? [],
            },
            cancellationToken));

    // GET: api/assistant/suggestions
    [HttpGet("suggestions")]
    [ProducesResponseType(typeof(List<string>), StatusCodes.Status200OK)]
    public async Task<ActionResult> Suggestions(CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetAssistantSuggestions.Query { Role = ResolveRole() }, cancellationToken));

    // GET: api/assistant/status
    [HttpGet("status")]
    [ProducesResponseType(typeof(AssistantStatusDto), StatusCodes.Status200OK)]
    public async Task<ActionResult> Status(CancellationToken cancellationToken) =>
        HandleResult(await Mediator.Send(new GetAssistantStatus.Query(), cancellationToken));
}
