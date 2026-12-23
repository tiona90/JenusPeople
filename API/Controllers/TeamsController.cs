using System.Text.Json;
using Application.Teams;
using Asp.Versioning;
using Domain.Interfaces;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace API.Controllers;

/// <summary>
/// The Teams bot's messaging endpoint, the URL configured on the Azure Bot
/// (<c>https://&lt;host&gt;/api/teams/messages</c>). Bot Framework posts every
/// activity here: messages typed to the bot, card button presses, installs.
///
/// Anonymous to ASP.NET because Microsoft has no cookie; authenticated instead by
/// the Bot Framework token on the request (<see cref="ITeamsRequestAuthenticator"/>),
/// and answered 401 without one. Until the <c>Teams</c> section is configured it
/// answers 404, as if it were not there. Behind Cloudflare Access this path needs a
/// bypass rule — Microsoft cannot pass the email-code gate (docs/teams/README.md).
///
/// Thin: the bot is <see cref="TeamsBot"/>.
/// </summary>
[ApiVersion("1.0")]
[AllowAnonymous]
public class TeamsController(
    TeamsBot bot,
    ITeamsConnector connector,
    ITeamsRequestAuthenticator authenticator,
    ILogger<TeamsController> logger) : BaseApiController
{
    // An activity is a few KB; a card press a little more. Anything near this is not Teams.
    private const int MaxBodyBytes = 256 * 1024;

    // POST: api/teams/messages
    [HttpPost("messages")]
    [RequestSizeLimit(MaxBodyBytes)]
    public async Task<IActionResult> Messages([FromBody] JsonElement body, CancellationToken cancellationToken)
    {
        if (!connector.IsConfigured) return NotFound();

        TeamsActivity? activity;
        try
        {
            activity = body.Deserialize<TeamsActivity>();
        }
        catch (JsonException)
        {
            return BadRequest();
        }
        if (activity is null) return BadRequest();

        if (!await authenticator.IsAuthenticAsync(Request.Headers.Authorization.ToString(), activity.ServiceUrl, cancellationToken))
        {
            logger.LogWarning("Teams messaging endpoint: unauthenticated request refused.");
            return Unauthorized();
        }

        var invokeResponse = await bot.HandleAsync(activity, cancellationToken);
        return invokeResponse is null ? Ok() : Ok(invokeResponse);
    }
}
