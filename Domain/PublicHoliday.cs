namespace Domain;

public class PublicHoliday
{
    public int Id { get; set; }
    public string CountryCode { get; set; } = string.Empty;
    public int Year { get; set; }
    public DateTime Date { get; set; }
    public string LocalName { get; set; } = string.Empty;
    public string EnglishName { get; set; } = string.Empty;
    public DateTime CachedAt { get; set; }

    /// <summary>A date the System Administrator added; not from the provider.</summary>
    public bool IsCustom { get; set; }

    /// <summary>
    /// An official date the System Administrator removed. Kept as a row rather than
    /// deleted so the year still reads as downloaded and the date never comes back;
    /// every reader of the calendar skips it.
    /// </summary>
    public bool IsExcluded { get; set; }
}
