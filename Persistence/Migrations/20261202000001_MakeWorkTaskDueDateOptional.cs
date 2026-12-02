using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Persistence.Migrations
{
    /// <inheritdoc />
    [Migration("20261202000001_MakeWorkTaskDueDateOptional")]
    public partial class MakeWorkTaskDueDateOptional : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.UpdateData(
                table: "WorkTaskSettings",
                keyColumn: "Id",
                keyValue: 1,
                column: "DueDateRequirement",
                value: 0);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.UpdateData(
                table: "WorkTaskSettings",
                keyColumn: "Id",
                keyValue: 1,
                column: "DueDateRequirement",
                value: 1);
        }
    }
}
