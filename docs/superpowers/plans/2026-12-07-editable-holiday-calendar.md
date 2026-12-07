# Editable Holiday Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The System Administrator sees the year's public holidays under Organization → Public holidays and can add, remove and restore dates. Every working-day rule follows the edited calendar.

**Architecture:** Admin edits are stored on top of the date.nager.at cache in `PublicHolidays`. `IsCustom` marks a date the admin added. `IsExcluded` marks an official date the admin removed, kept so the year is not downloaded again. Readers skip excluded rows. A country change no longer empties the table.

**Tech Stack:** ASP.NET Core 10, EF Core, MediatR, xUnit; React 19, MUI, React Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-editable-holiday-calendar-design.md`

## Global Constraints
- New write endpoints are `[Authorize(Roles = AppRoles.SystemAdministrator)]` and added to `SystemAdministrationSurfaceTests`.
- Handlers return `Result<T>` and inject `AppDbContext` (no repositories).
- Filed leave is not re-charged.

## Review Focus
- Removing every official date of a year must not trigger a re-download → test in Task 1 (`A_year_whose_official_dates_are_all_excluded_is_not_fetched_again`).
- A custom date added to a year that was never downloaded must not stop the official download → Task 1 (`A_year_holding_only_custom_dates_is_still_fetched`).
- Adding a date that is already a holiday → refused with 400 (Task 3 test).
- Adding a date that was excluded → restores the row with the new name (Task 3 test).
- Switching country away and back keeps the edits → Task 2 test.

---

### Task 1: Schema + readers + cache honour the flags

**Files:**
- Modify: `Domain/PublicHoliday.cs` (add `bool IsCustom`, `bool IsExcluded`)
- Create: migration `AddPublicHolidayOverrides` (`dotnet ef migrations add AddPublicHolidayOverrides --project Persistence --startup-project API`; if the API is running, use the `-c Migrate` route from memory)
- Modify: `Application/Settings/Support/WorkingWeek.cs:80`, `Application/AnnualLeaves/Commands/LeaveYearQueries.cs:33`, `Application/Holidays/Queries/GetHolidays.cs:37` — add `&& !h.IsExcluded`
- Modify: `Application/Holidays/Support/PublicHolidayCache.cs:34` — "already cached" = any row with `!h.IsCustom`
- Test: `Tests/WorkTrack.Tests/PublicHolidayCacheTests.cs`

- [ ] Tests: `An_excluded_holiday_is_a_working_day` (seed an excluded CY 2026-12-24 row → `IsWorkingDayAsync` true; `LeaveYearQueries` holiday set lacks it); `A_year_whose_official_dates_are_all_excluded_is_not_fetched_again` (handler.Calls == 0); `A_year_holding_only_custom_dates_is_still_fetched` (custom 2026-07-01 row, Ensure → handler.Calls == 1, the 2 official rows added).
- [ ] Run `dotnet test --filter PublicHolidayCacheTests` → fail; implement; pass.
- [ ] Commit `feat: public holidays can be marked custom or excluded`.

### Task 2: Country change keeps the table

**Files:** `Application/Settings/Commands/UpdateAppSettings.cs:138-143` (delete the wipe; rows are keyed by country). Test: new `Tests/WorkTrack.Tests/HolidayCalendarEditTests.cs`.

- [ ] Test `Switching_country_away_and_back_keeps_the_edits`: seed CY custom + excluded rows, send `UpdateAppSettings` to GR then back to CY → both rows still present.
- [ ] Fail → remove the wipe block → pass. Commit.

### Task 3: Manage commands + endpoints

**Files:**
- Create: `Application/Holidays/DTOs/ManagedHolidayDto.cs` — `int Id, DateTime Date, string LocalName, string EnglishName, bool IsCustom, bool IsExcluded`
- Create: `Application/Holidays/Queries/GetManagedHolidays.cs` — `Query { int Year }` → `Result<IReadOnlyList<ManagedHolidayDto>>`; ensures the year (as `GetHolidays`), returns all rows for the configured country incl. excluded, ordered by date. No country → empty list.
- Create: `Application/Holidays/Commands/AddHoliday.cs` — `Command { DateOnly Date; string Name }` → `Result<ManagedHolidayDto>`. Validator: Name required, ≤ 100 chars. No configured country → failure "Choose a holiday calendar first." Date already a non-excluded holiday → failure "{date} is already a holiday." Excluded row on that date → un-exclude it and set both names to Name. Otherwise insert `IsCustom = true`, `Year = Date.Year`, `LocalName = EnglishName = Name`.
- Create: `Application/Holidays/Commands/RemoveHoliday.cs` — `Command { int Id }` → `Result<Unit>`; custom → delete, official → `IsExcluded = true`; unknown id → `Result.Failure` mapped to 404 like other handlers.
- Create: `Application/Holidays/Commands/RestoreHoliday.cs` — `Command { int Id }`; sets `IsExcluded = false`.
- Modify: `API/Controllers/HolidaysController.cs` — `GET manage/{year:int}`, `POST` (body `{ date, name }`), `DELETE {id:int}`, `PUT {id:int}/restore`, all System Administrator only.
- Modify: `Tests/WorkTrack.Tests/SystemAdministrationSurfaceTests.cs` — the four actions.
- Test: `HolidayCalendarEditTests.cs`: `Removing_an_official_date_excludes_it`, `Removing_a_custom_date_deletes_it`, `Adding_an_existing_holiday_is_refused`, `Adding_an_excluded_date_restores_it_under_the_new_name`, `Restore_brings_an_excluded_date_back`.

- [ ] Tests → fail → implement → pass. Commit `feat: System Administrator edits the holiday calendar`.

### Task 4: Client list under Holiday calendar

**Files:**
- Modify: `client/src/lib/types/holiday.ts` — `ManagedHoliday { id; date; localName; englishName; isCustom; isExcluded }`
- Modify: `client/src/lib/api/holidays.ts` — `getManagedHolidays(year)`, `addHoliday(date, name)`, `removeHoliday(id)`, `restoreHoliday(id)`
- Create: `client/src/components/admin/HolidayCalendarEditor.tsx` — props `{ countryCode: string | null }`. Year stepper (‹ year ›, starts at current year); list of rows: weekday + date, English name (local name below if different), chip "Official"/"Added"; Remove button, or for an excluded row strike-through + "Removed" chip + Restore; "Add holiday" opens inline date + name fields. Query key `['holidays', 'manage', year]`; every mutation invalidates `['holidays']` (also refreshes the leave calendars). With no saved country: "Choose a holiday calendar and save to see its dates."
- Modify: `AppSettingsPanel.tsx:906` — render `<HolidayCalendarEditor countryCode={saved settings' holidayCountryCode} />` below the Field (saved value, not the unsaved form); update hint to "Fetched from date.nager.at. Add or remove dates below — your changes are kept."
- Test: `client/src/components/admin/HolidayCalendarEditor.test.tsx` — lists dates for the year; Remove calls `removeHoliday(id)`; excluded row shows Restore; Add posts date + name.

- [ ] Tests (`client/node_modules/.bin/vitest run src/components/admin/HolidayCalendarEditor.test.tsx`) → fail → implement → pass; `npm run lint`, `npx tsc -b`.
- [ ] Commit `feat: holiday calendar list on Organization settings`.

### Task 5: Docs
- [ ] Add a short "Holiday calendar is editable" bullet to CLAUDE.md Key Configuration; commit.
