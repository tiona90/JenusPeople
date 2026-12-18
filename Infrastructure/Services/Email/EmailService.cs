using System.Text.RegularExpressions;
using Domain.Interfaces;
using Infrastructure.Configuration;
using Infrastructure.Services.Email.Models;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Infrastructure.Services.Email;

/// <summary>
/// Provider-agnostic email service. The concrete transport (SMTP or Brevo) is
/// chosen at startup from the registered <see cref="IEmailProvider"/>s based on
/// the "Email:Provider" configuration value. Handlers build their own HTML
/// bodies and call <see cref="SendEmailAsync"/>; this class wraps that into a
/// transport-neutral <see cref="EmailMessage"/> and delegates to the provider.
/// Failures are logged and surfaced as <c>false</c> — never thrown — so a slow
/// or unavailable mail provider never breaks a user request.
/// </summary>
public class EmailService : IEmailService
{
    private readonly IEmailProvider _provider;
    private readonly MailSettings _mailSettings;
    private readonly EmailProviderType _providerType;
    private readonly ILogger<EmailService> _logger;
    private readonly string? _siteUrl;

    public EmailService(
        IEnumerable<IEmailProvider> providers,
        IOptions<EmailOptions> emailOptions,
        IOptions<MailSettings> mailSettings,
        IOptions<AppUrlOptions> appUrls,
        ILogger<EmailService> logger)
    {
        _logger = logger;
        _siteUrl = appUrls.Value.ClientBaseUrl?.Trim().TrimEnd('/');
        _mailSettings = mailSettings.Value;
        _providerType = emailOptions.Value.Provider;

        _provider = providers.FirstOrDefault(p => p.ProviderType == _providerType)
            ?? throw new InvalidOperationException($"No email provider registered for type: {_providerType}");

        _logger.LogInformation("EmailService initialized with provider: {Provider}", _providerType);
    }

    public Task<bool> SendEmailAsync(
        string toEmail,
        string subject,
        string htmlBody,
        string? textBody = null,
        CancellationToken cancellationToken = default) =>
        SendEmailAsync(toEmail, subject, htmlBody, textBody, [], cancellationToken);

    public async Task<bool> SendEmailAsync(
        string toEmail,
        string subject,
        string htmlBody,
        string? textBody,
        IReadOnlyList<EmailFileAttachment> attachments,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(toEmail) || string.IsNullOrWhiteSpace(_mailSettings.EffectiveFromAddress))
        {
            _logger.LogWarning(
                "Email skipped because configuration is incomplete. HasFrom: {HasFrom}, HasRecipient: {HasRecipient}",
                !string.IsNullOrWhiteSpace(_mailSettings.EffectiveFromAddress),
                !string.IsNullOrWhiteSpace(toEmail));
            return false;
        }

        (htmlBody, textBody) = WithSiteLink(htmlBody, textBody);

        var message = new EmailMessage
        {
            From = new EmailContact
            {
                Name = _mailSettings.DisplayName,
                Email = _mailSettings.EffectiveFromAddress
            },
            To = [new EmailContact { Email = toEmail }],
            Subject = subject,
            HtmlContent = htmlBody,
            TextContent = string.IsNullOrWhiteSpace(textBody) ? StripHtml(htmlBody) : textBody,
            Attachments = attachments.Count == 0
                ? null
                : attachments
                    .Select(a => new EmailAttachment { Name = a.FileName, Content = a.Content, ContentType = a.ContentType })
                    .ToList(),
        };

        var result = await _provider.SendAsync(message, cancellationToken);

        if (result.IsSuccess)
        {
            _logger.LogInformation("Email sent to {Recipient} via {Provider} (subject: {Subject}).",
                toEmail, _providerType, subject);
        }
        else
        {
            _logger.LogError("Failed to send email to {Recipient} via {Provider}. Status: {Status}. Error: {Error}",
                toEmail, _providerType, result.StatusCode, result.ErrorMessage);
        }

        return result.IsSuccess;
    }

    /// <summary>
    /// Every message gets a button back to the site, so a recipient told to "log in
    /// and take action" can click straight through. Skipped when the body already
    /// carries the site's address (the invite and reset-password emails link to
    /// their own page there), so those are not given a second, vaguer link.
    /// </summary>
    private (string Html, string? Text) WithSiteLink(string htmlBody, string? textBody)
    {
        var placed = htmlBody.Contains(EmailSiteLink.Placeholder, StringComparison.Ordinal);
        if (string.IsNullOrWhiteSpace(_siteUrl)
            || htmlBody.Contains(_siteUrl, StringComparison.OrdinalIgnoreCase))
        {
            // Nothing to add, but never let the marker reach a recipient's source.
            return (placed ? htmlBody.Replace(EmailSiteLink.Placeholder, string.Empty, StringComparison.Ordinal) : htmlBody, textBody);
        }

        var safeUrl = System.Net.WebUtility.HtmlEncode(_siteUrl);
        // A button in a table cell with inline styles: the one shape Outlook, Gmail and
        // Apple Mail all draw the same way.
        var button = $"<table role=\"presentation\" width=\"100%\" style=\"border-collapse:collapse\"><tr><td align=\"center\" style=\"padding:16px 0\">"
            + $"<a href=\"{safeUrl}\" style=\"display:inline-block;background:#0F766E;color:#FFFFFF;font-family:Segoe UI,Arial,sans-serif;font-size:13px;font-weight:bold;text-decoration:none;padding:10px 24px;border-radius:8px\">Open Jenus People</a>"
            + "</td></tr></table>";
        var html = placed
            ? htmlBody.Replace(EmailSiteLink.Placeholder, button, StringComparison.Ordinal)
            : $"{htmlBody}\n{button}";
        var text = string.IsNullOrWhiteSpace(textBody) ? null : $"{textBody}\n\nOpen Jenus People: {_siteUrl}";
        return (html, text);
    }

    private static string StripHtml(string htmlBody)
    {
        var withoutTags = Regex.Replace(htmlBody, "<.*?>", string.Empty);
        return System.Net.WebUtility.HtmlDecode(withoutTags);
    }
}
