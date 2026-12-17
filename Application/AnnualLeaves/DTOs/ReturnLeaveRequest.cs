using System.ComponentModel.DataAnnotations;

namespace Application.AnnualLeaves.DTOs;

/// <summary>HR's Return: the dates HR proposes (inside the request's own) and why.</summary>
public class ReturnLeaveRequest
{
    [Required]
    public DateTime StartDate { get; set; }

    [Required]
    public DateTime EndDate { get; set; }

    [StringLength(500)]
    public string Comment { get; set; } = string.Empty;
}
