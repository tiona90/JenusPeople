using Domain;

namespace Application.Holidays.DTOs;

/// <summary>
/// One row of the holiday calendar as the System Administrator edits it: removed
/// official dates included (<see cref="IsExcluded"/>), so they can be restored.
/// </summary>
public class ManagedHolidayDto
{
    public int Id { get; set; }
    public DateTime Date { get; set; }
    public string LocalName { get; set; } = string.Empty;
    public string EnglishName { get; set; } = string.Empty;
    public bool IsCustom { get; set; }
    public bool IsExcluded { get; set; }

    public static ManagedHolidayDto From(PublicHoliday h) => new()
    {
        Id = h.Id,
        Date = h.Date,
        LocalName = h.LocalName,
        EnglishName = h.EnglishName,
        IsCustom = h.IsCustom,
        IsExcluded = h.IsExcluded,
    };
}
