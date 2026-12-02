using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddTimesheetEntryActivityTypes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Create the junction table first so data can be copied into it.
            migrationBuilder.CreateTable(
                name: "TimesheetEntryActivityTypes",
                columns: table => new
                {
                    EntryId = table.Column<string>(type: "nvarchar(450)", nullable: false),
                    ActivityTypeId = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TimesheetEntryActivityTypes", x => new { x.EntryId, x.ActivityTypeId });
                    table.ForeignKey(
                        name: "FK_TimesheetEntryActivityTypes_ProjectActivityTypes_ActivityTypeId",
                        column: x => x.ActivityTypeId,
                        principalTable: "ProjectActivityTypes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_TimesheetEntryActivityTypes_TimesheetEntries_EntryId",
                        column: x => x.EntryId,
                        principalTable: "TimesheetEntries",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            // Copy existing single-activity rows into the new junction table.
            migrationBuilder.Sql(
                "INSERT INTO TimesheetEntryActivityTypes (EntryId, ActivityTypeId) " +
                "SELECT Id, ActivityTypeId FROM TimesheetEntries WHERE ActivityTypeId IS NOT NULL");

            migrationBuilder.DropForeignKey(
                name: "FK_TimesheetEntries_ProjectActivityTypes_ActivityTypeId",
                table: "TimesheetEntries");

            migrationBuilder.DropIndex(
                name: "IX_TimesheetEntries_ActivityTypeId",
                table: "TimesheetEntries");

            migrationBuilder.DropColumn(
                name: "ActivityTypeId",
                table: "TimesheetEntries");

            migrationBuilder.CreateIndex(
                name: "IX_TimesheetEntryActivityTypes_ActivityTypeId",
                table: "TimesheetEntryActivityTypes",
                column: "ActivityTypeId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ActivityTypeId",
                table: "TimesheetEntries",
                type: "int",
                nullable: true);

            // One column holds one activity: keep the lowest id of each entry's set.
            // EXEC defers compiling the UPDATE until the column it names exists.
            migrationBuilder.Sql(
                "EXEC('UPDATE e SET ActivityTypeId = (SELECT MIN(j.ActivityTypeId) FROM TimesheetEntryActivityTypes j WHERE j.EntryId = e.Id) " +
                "FROM TimesheetEntries e')");

            migrationBuilder.DropTable(
                name: "TimesheetEntryActivityTypes");

            migrationBuilder.CreateIndex(
                name: "IX_TimesheetEntries_ActivityTypeId",
                table: "TimesheetEntries",
                column: "ActivityTypeId");

            migrationBuilder.AddForeignKey(
                name: "FK_TimesheetEntries_ProjectActivityTypes_ActivityTypeId",
                table: "TimesheetEntries",
                column: "ActivityTypeId",
                principalTable: "ProjectActivityTypes",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }
    }
}
