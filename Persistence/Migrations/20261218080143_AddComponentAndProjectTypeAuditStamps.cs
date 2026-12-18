using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddComponentAndProjectTypeAuditStamps : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "CreatedAt",
                table: "ProjectTypes",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CreatedById",
                table: "ProjectTypes",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "UpdatedAt",
                table: "ProjectTypes",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "UpdatedById",
                table: "ProjectTypes",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "CreatedAt",
                table: "ProjectComponents",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CreatedById",
                table: "ProjectComponents",
                type: "nvarchar(max)",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "UpdatedAt",
                table: "ProjectComponents",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "UpdatedById",
                table: "ProjectComponents",
                type: "nvarchar(max)",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CreatedAt",
                table: "ProjectTypes");

            migrationBuilder.DropColumn(
                name: "CreatedById",
                table: "ProjectTypes");

            migrationBuilder.DropColumn(
                name: "UpdatedAt",
                table: "ProjectTypes");

            migrationBuilder.DropColumn(
                name: "UpdatedById",
                table: "ProjectTypes");

            migrationBuilder.DropColumn(
                name: "CreatedAt",
                table: "ProjectComponents");

            migrationBuilder.DropColumn(
                name: "CreatedById",
                table: "ProjectComponents");

            migrationBuilder.DropColumn(
                name: "UpdatedAt",
                table: "ProjectComponents");

            migrationBuilder.DropColumn(
                name: "UpdatedById",
                table: "ProjectComponents");
        }
    }
}
