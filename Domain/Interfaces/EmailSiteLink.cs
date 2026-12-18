namespace Domain.Interfaces;

/// <summary>
/// Where an email wants its "Open Jenus People" button. <c>EmailService</c> swaps the
/// marker for the styled link; a body without one gets the link appended, so only a
/// message with its own footer needs to place it.
/// </summary>
public static class EmailSiteLink
{
    public const string Placeholder = "<!--site-link-->";
}
