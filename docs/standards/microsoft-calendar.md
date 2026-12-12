# Microsoft scopes and the Microsoft calendar

The sibling of [Google scopes and capabilities](google-workspace.md), with the
same rule: **a provider scope is a capability in one catalog, and every check
on it fails closed.** Calendar is one capability of the one Microsoft
connection, beside mail import, Teams, OneDrive, SharePoint and Excel. This
file covers the calendar; [Microsoft 365](microsoft-365.md) covers the whole
catalog, administrator consent, the Entra registration and the other apps'
tools.

## The catalog

`packages/schemas/src/microsoft-capabilities.ts` is the only place a Graph
scope is named. Its mail and calendar rows:

| Capability | Graph scope | What it allows |
| --- | --- | --- |
| `mail.read` | `Mail.Read` | Mail import, as before (the default) |
| `calendar.read` | `Calendars.Read` | Calendars and event details |
| `calendar.write` | `Calendars.ReadWrite` | Create, update, cancel, answer invitations |

Identity scopes (`User.Read`, `openid`, `profile`, `email`,
`offline_access`) are asked for on every connect, so a calendar-only
connection still proves its account through Graph `/me`. The calendar ids
are the Google catalog's own, because they name the same permission. The
Teams, OneDrive, SharePoint and Excel rows are listed in
[Microsoft 365](microsoft-365.md#the-capabilities).

- **Granted, not requested.** `microsoftCapabilityIsGranted` reads the scopes
  Microsoft returned. It accepts the bare (`Calendars.Read`) and
  resource-qualified (`https://graph.microsoft.com/Calendars.Read`) forms,
  case-insensitively, and nothing qualified by another resource.
  `Calendars.ReadBasic` does not satisfy `calendar.read`. The one widening is
  written down: `Calendars.ReadWrite` and `Mail.ReadWrite` satisfy their read
  capability, as Microsoft documents. Mail sync's check
  (`commsMailSyncEnabled`) now asks the same catalog.
- **Consent.** `POST /api/v1/comms/connections/microsoft/start` takes
  `capabilities` from this catalog (Google's are refused for Microsoft, and the
  other way round). Without them, the authorize URL asks for
  `DEFAULT_MICROSOFT_CAPABILITIES`, mail only, exactly as before. With a
  `connectionId` it asks for the union of what the connection holds and what
  is named, and the callback still refuses a different account.
- **The step for an existing connection.** A Microsoft account connected for
  mail shows "Allow calendar" in Settings › Connected accounts › Email
  (`CalendarSharingPanel`) and, in a family, on its owner's Calendar. A
  calendar connected for reading shows "Allow changes" in the same panel; it
  is the in-context step; the Microsoft 365 page's picker and the account
  page's Permissions (`ConnectionPermissions`) grant the same two
  capabilities through the same consent (`useAuthorizeCommsConnection`).
  Neither path asks for write unless the person chooses it.
- **A local block.** The account page's Block switch on `calendar.read` or
  `calendar.write` is honoured by `calendarCapabilityUsable`, so the calendar
  tools and the team calendar treat a blocked calendar as one without that
  permission. Microsoft cannot revoke one permission of a grant.

## Reading and the calendar tools

`@nessie/comms-microsoft` `calendar.ts` calls Graph `v1.0` on the fixed host,
always with `Prefer: outlook.timezone="UTC"`, and refuses an event time in any
other zone rather than read it wrongly. `calendarView` is followed through
`@odata.nextLink` only on `graph.microsoft.com`, at most ten pages of a
hundred; a longer range is refused, never cut short. Write calls follow
Microsoft's documented bodies: `transactionId` on create, `204` on delete,
`202` on accept, decline and tentativelyAccept.

One account per call: `selectUserCalendarConnection` (`@nessie/team-admin`
`calendar-connections.ts`) keeps Google's own selection and refusals and adds
a usable Microsoft calendar beside it; two usable calendars of any providers
are `AMBIGUOUS_ACCOUNT`. Microsoft refusals are a typed
`MicrosoftCalendarConnectionError` (`SCOPE_MISSING`, `CAPABILITY_BLOCKED`,
`NEEDS_REAUTHORIZATION`), so the words name Microsoft and the panel above; a
blocked calendar names its account page's switch instead, because a granted
calendar shows no Allow calendar step.

The worker's calendar tools (`worker/src/run/pa-tools/calendar-tools.ts`,
credentials in `calendar-credential.ts`) keep their Google shapes and work on
a Microsoft calendar where the shape allows. They are the only calendar
tools: Outlook Calendar on Apps is these tools on a Microsoft account, not a
second set.

| Tool | Microsoft |
| --- | --- |
| `calendar_list` | `GET /me/calendars` |
| `calendar_events_list` | `calendarView`; an open range is the coming week; `query` matches title, place and preview |
| `calendar_freebusy` | The owner's busy time from their events; another person's is refused, because Graph `getSchedule` does not serve personal accounts |
| `calendar_event_create` | `POST /me/events`; `addMeet` is refused in words (Meet is Google's) |
| `calendar_event_update`, `calendar_event_cancel` | `PATCH`, `DELETE /me/events/{id}` |
| `calendar_event_respond` | accept / decline / tentativelyAccept, then the event read back |

Every read still stamps the owner's `user` basis before the result returns.

**Not exercised against a real Microsoft account.** No Microsoft app
credentials were available when this was built: the provider calls are proved
against the request and response shapes in Microsoft Graph's v1.0
documentation (`packages/comms-microsoft/test/calendar.test.ts`).

Gates: [family calendar](../testing/focused-gates/family-calendar.md); the rest of the catalog: [Microsoft 365](microsoft-365.md#verification).
