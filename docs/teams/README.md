# Jenus People in Microsoft Teams

People check in, take a break, come back and check out from a personal chat with
the **Jenus People** bot, by typing (`check in`, `break`, `back`, `check out`,
`status`) or with the buttons on its card. Their check-in and check-out reminders
arrive there as a card with the button on it, instead of by email.

The bot does nothing until it is configured: with no `Teams` section the endpoint
answers 404 and every reminder stays on email.

## How it works

- Teams posts every message and button press to `POST /api/teams/messages`.
  The request carries a Bot Framework token; anything without a valid one for
  this bot's App ID gets a 401 (`BotFrameworkRequestAuthenticator`).
- The bot answers only in a **personal chat**, only for the **configured tenant**.
  Anything from another tenant is ignored without a reply.
- **Linking is automatic.** The first time someone messages the bot (or installs
  it), the bot asks Teams for their directory email and matches it to the email on
  their Jenus People account. Nobody types anything. No match means "I couldn't
  find a Jenus People account…", a deactivated account is refused, and the two
  administrator roles are told attendance is not recorded for them.
- Every action runs the same command the app's Check in button runs, so the rules
  and the refusals ("Already checked in.") are the app's own.
- **Reminders:** at the check-in and check-out reminder times, anyone with a linked
  personal chat gets the card; everyone else gets the email as before. If Teams
  refuses a card, that person gets the email instead. Teams cards are sent even
  when email notifications are switched off in Notification Settings, because
  that switch is about email.

## Setup (once)

You need someone who can create app registrations in the company's Entra ID, an
Azure subscription for the Azure Bot resource (the F0 tier is free), and a Teams
administrator.

### 1. Create the Azure Bot

1. Azure portal → **Create a resource** → **Azure Bot**.
2. **Type of App: Single Tenant**, and let it create a new Microsoft App ID.
3. Once created, open the bot → **Configuration**:
   - **Messaging endpoint:** `https://<your host>/api/teams/messages`
   - Note the **Microsoft App ID** and the **App Tenant ID**.
4. **Manage Password** (opens the app registration) → **Certificates & secrets** →
   **New client secret**. Copy the value now; it is shown once. Note its expiry
   date, because the bot stops when it expires.
5. Back on the bot → **Channels** → add **Microsoft Teams** and accept the terms.

### 2. Configure the API

Add to `API/appsettings.Production.json` on the server (never to source control):

```json
"Teams": {
  "AppId": "<Microsoft App ID>",
  "AppPassword": "<client secret value>",
  "TenantId": "<App Tenant ID>"
}
```

Restart the site. The `TeamsUserLinks` table comes from migration
`AddTeamsUserLinks`, applied on startup like every other migration.

### 3. Let Microsoft through Cloudflare Access

The site sits behind a Cloudflare Access email-code gate that Microsoft cannot
pass. In Cloudflare Zero Trust → **Access → Applications**, add a
**self-hosted** application for exactly the path `<your host>/api/teams/messages`
with a single policy: **Action: Bypass**, **Include: Everyone**. The bypass covers
that one path only, and the API still refuses any request without a Bot Framework
token.

Outbound calls (to `login.microsoftonline.com`, `login.botframework.com` and
`smba.trafficmanager.net`) need nothing.

### 4. Build and publish the Teams app

```powershell
./teams-app/build-package.ps1 -BotAppId <Microsoft App ID> -HostName <your host>
```

This writes `teams-app/out/jenus-people-teams-1.0.0.zip`. In the **Teams admin
center** → **Teams apps → Manage apps** → **Upload new app**, upload the zip.
Then, under **Setup policies**, add it to **Installed apps** (and optionally
**Pinned apps**) for everyone. A policy install is what lets the morning card
reach people who never opened the bot themselves.

To ship a change to the manifest, run the script with a higher `-Version` and
upload it as an update.

### 5. Check it

Open the bot in Teams and type `status`. You should get a card saying whether
you are checked in, with a button. In the API log, look for "Teams messaging
endpoint: unauthenticated request refused" (token or App ID wrong) or "Teams
activity ignored" (tenant id wrong).

## Trying it locally

Teams needs a public HTTPS URL. Run a tunnel to port 5000 (`devtunnel host -p 5000
--allow-anonymous`, or ngrok), point a **separate** Azure Bot's messaging endpoint
at `<tunnel>/api/teams/messages`, and put that bot's three values in the local
`API/appsettings.json`. Upload a package built with that bot's App ID through
**Teams → Apps → Manage your apps → Upload a custom app**, if your tenant
allows it.

## Code

| Piece | Where |
|---|---|
| Endpoint | `API/Controllers/TeamsController.cs` |
| Conversation logic, card, linking, reminder cards | `Application/Teams/` |
| Token check, connector client, options | `Infrastructure/Services/Teams/` |
| Link table | `Domain/TeamsUserLink.cs`, migration `AddTeamsUserLinks` |
| Teams app manifest and icons | `teams-app/` |
| Tests | `Tests/WorkTrack.Tests/Teams/TeamsBotTests.cs` |
