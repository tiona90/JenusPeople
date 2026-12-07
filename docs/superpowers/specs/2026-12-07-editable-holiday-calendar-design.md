# Editable holiday calendar — design

**Why:** date.nager.at's list is wrong for us — it lists 24 December as a Cyprus
public holiday, and Easter Tuesday (a bank holiday) is counted too. The System
Administrator must be able to see the year's dates and add or remove them.

**Goals:** list a year's holidays under Organization → Public holidays; add a
date with a name; remove any date; restore a removed official date. Every
working-day rule (leave day counts, reminders, attendance, timesheet match)
follows the edited calendar.

**Non-goals:** rewriting leave already filed (a request keeps the `TotalDays`
it was filed with — though the balance check recounts approved leave against the
calendar as it stands, so every edit re-syncs the stored `LeaveBalance`); a
second company calendar.

**Anti-goal:** an edit the next download silently undoes.

## Approaches
1. **Overlay on the cache (chosen).** Keep downloaded rows; `IsCustom` marks a
   date the admin added, `IsExcluded` marks an official date removed (a
   tombstone, so the year is not re-downloaded and the date does not return).
2. Delete rows outright — rejected: a year with no rows is re-downloaded, and a
   partial delete cannot be told apart from "not downloaded".
3. Separate company calendar table — rejected: two lists that can disagree.

## Design
- `PublicHoliday.IsCustom`, `PublicHoliday.IsExcluded` (bool, default false), one migration.
- Every reader of `PublicHolidays` skips `IsExcluded`.
- `PublicHolidayCache.EnsureYearAsync` treats a year as downloaded when it holds
  any **non-custom** row (excluded included).
- `UpdateAppSettings` no longer empties the table on a country change — rows are
  keyed by country, so edits survive switching away and back.
- API, System Administrator only: `GET /api/holidays/manage/{year}` (excluded
  included), `POST /api/holidays` (date, name), `DELETE /api/holidays/{id}`
  (custom → delete row; official → mark excluded), `PUT /api/holidays/{id}/restore`.
  Adding a date that already exists is refused; adding one that is excluded
  restores it under the new name.
- UI: a year list under Holiday calendar in Organization settings, changes saved
  immediately (not via Save Changes); removed official dates shown struck through
  with Restore.

## Left to the builder
Exact component layout, test names.
