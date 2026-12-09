using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddParentalLeaveType : Migration
    {
        /// <summary>
        /// Adds Parental Leave, the Cyprus right of both parents to 18 weeks per child
        /// (90 business days), at most 5 weeks (25 business days) a year, until the
        /// child turns 15. A per-child type like Paternity Leave, but offered to both
        /// genders and approved by the manager and then HR.
        ///
        /// A migration rather than a DbInitializer change on purpose: Seed:Enabled is
        /// false in Production, and SeedLeaveTypes returns early once any type exists,
        /// so the seeder would never add it to a deployed database.
        ///
        /// Idempotent: a row an admin already created under this name is brought onto
        /// the same policy rather than duplicated (the name is unique).
        /// </summary>
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                IF EXISTS (SELECT 1 FROM [LeaveTypes] WHERE [Name] = 'Parental Leave')
                BEGIN
                    UPDATE [LeaveTypes]
                    SET [RequiresManagerApproval] = 1,
                        [RequiresHrApproval]      = 1,
                        [AffectsBalance]          = 0,
                        [ProRateFirstYear]        = 0,
                        [AttachmentPolicy]        = 2,
                        [AvailableTo]             = 0,
                        [PerChildEntitlement]     = 1,
                        [PerChildTotalWeeks]      = 18,
                        [PerChildTotalWeeksSecondChild]      = NULL,
                        [PerChildTotalWeeksThirdChildOnwards] = NULL,
                        [PerChildWeeksPerYear]    = 5,
                        [ChildEligibleUntilAge]   = 15,
                        [DefaultAllowance]        = 0,
                        [AllowanceUnit]           = 'weeks/child',
                        [MinNoticeDays]           = 21,
                        [MaxConsecutiveDays]      = 25,
                        [MinServiceMonths]        = 6,
                        [HalfDayAllowed]          = 0
                    WHERE [Name] = 'Parental Leave';
                END
                ELSE
                BEGIN
                    -- N-prefixed: the emoji and the '·' are non-ASCII, and an unprefixed
                    -- literal is varchar, converted through the database collation.
                    INSERT INTO [LeaveTypes]
                        ([Name], [Icon], [ColorKey], [Description], [Paid],
                         [RequiresManagerApproval], [RequiresHrApproval], [IsActive], [AffectsBalance],
                         [ProRateFirstYear], [AttachmentPolicy], [AvailableTo],
                         [DefaultAllowance], [AllowanceUnit], [AccrualNotes],
                         [PerChildEntitlement], [PerChildTotalWeeks], [PerChildWeeksPerYear], [ChildEligibleUntilAge],
                         [MinNoticeDays], [MaxConsecutiveDays], [MinServiceMonths], [HalfDayAllowed])
                    VALUES
                        (N'Parental Leave', N'👪', N'parental',
                         N'Time off for either parent to care for a child, after maternity or paternity leave, until the child turns 15.', 0,
                         1, 1, 1, 0,
                         0, 2, 0,
                         0, N'weeks/child', N'18 weeks per child · Max 5 weeks per year · Until age 15',
                         1, 18, 5, 15,
                         21, 25, 6, 0);
                END
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Only when nothing was ever requested against it: the FK from AnnualLeaves
            // is Restrict, and deleting a type would erase the record of leave taken.
            migrationBuilder.Sql("""
                DELETE FROM [LeaveTypes]
                WHERE [Name] = 'Parental Leave'
                  AND NOT EXISTS (SELECT 1 FROM [AnnualLeaves] WHERE [LeaveTypeId] = [LeaveTypes].[Id]);
                """);
        }
    }
}
