# Microsoft 365 scopes, tools and approvals

The rule for every Microsoft 365 capability a person's agents use: Outlook
mail and calendar, Teams, OneDrive, SharePoint and Excel, all on the person's
one Microsoft connection. It mirrors [Google](google-workspace.md); where the
two differ, this file says so. The calendar's own rules — the shared calendar
tools, the team calendar and what teammates see — are in
[Microsoft calendar](microsoft-calendar.md); both files describe the one catalog
below.

## One catalog, checked at one chokepoint

- **A Graph permission is a capability in one catalog.** Microsoft's delegated
  permissions live in `packages/schemas/src/microsoft-capabilities.ts` and
  nowhere else: the API builds the authorize address from it
  (`microsoftScopesForCapabilities`), the worker checks every tool against it,
  the admin draws the permission picker from it, and the account's
  Permissions rows are serialized from it. The adapter keeps no scope list of
  its own.
- **Granted, never requested.** A connection's capabilities are read from the
  token response's `scope`, as Microsoft returned it; a response without one is
  refused at connect. Graph spells a scope short (`Calendars.Read`) or
  resource-qualified (`https://graph.microsoft.com/Calendars.Read`), in any
  case, so `normalizeMicrosoftScope` compares both, and refuses a scope of
  another resource. The check is all-of: `teams.teams.read` needs
  `Team.ReadBasic.All` and `Channel.ReadBasic.All`. The only widenings are the
  two Microsoft documents: `Calendars.ReadWrite` satisfies `calendar.read` and
  `Mail.ReadWrite` satisfies `mail.read`; `Files.ReadWrite` is not read as
  `onedrive.read`.
- **Every check fails closed at one place.** `selectUserMicrosoftConnection`
  (`packages/team-admin/src/comms-account-selection.ts`) is the selection every
  Microsoft 365 tool, the Teams call link and Check access make; the calendar
  tools and the team calendar use `selectUserCalendarConnection`
  (`calendar-connections.ts`), which asks the same catalog and honours the same
  blocks. It shares
  `selectOwnedCommsConnection` with Google: the caller's own connections in the
  selected team, the capability granted, not blocked here, exactly one active
  account. No account is `CONNECTION_NOT_FOUND`, a missing permission
  `SCOPE_MISSING`, a local block `CAPABILITY_BLOCKED`, two accounts
  `AMBIGUOUS_ACCOUNT`, a dead grant `NEEDS_REAUTHORIZATION`.
  `loadUserMicrosoftCommsCredential` then decrypts and refreshes only that row
  through the shared compare-and-swap.
- **A local block is not a revocation.** Microsoft cannot hand back one
  permission of a grant, so the account page's Block switch is enforced at the
  chokepoint and the copy says so. Mail sync honours a block on `mail.read`
  (`commsMailSyncEnabled`), and the calendar a block on `calendar.read` or
  `calendar.write` (`calendarCapabilityUsable`).

## The capabilities

| Capability | Graph delegated permission | Admin consent (Microsoft default) | Work or school only | What uses it |
| --- | --- | --- | --- | --- |
| `mail.read` | `Mail.Read` | No | No | Mail import (unchanged) |
| `calendar.read` | `Calendars.Read` | No | No | `calendar_list`, `calendar_events_list`, `calendar_freebusy`, the team calendar ([Microsoft calendar](microsoft-calendar.md)) |
| `calendar.write` | `Calendars.ReadWrite` | No | No | `calendar_event_create`, `calendar_event_update`, `calendar_event_cancel`, `calendar_event_respond` |
| `teams.teams.read` | `Team.ReadBasic.All`, `Channel.ReadBasic.All` | No | Yes | `teams_teams_list`, `teams_channels_list` |
| `teams.channels.read` | `ChannelMessage.Read.All` | **Yes** | Yes | `teams_channel_messages_read` |
| `teams.channels.send` | `ChannelMessage.Send` | No | Yes | `teams_channel_message_send` |
| `teams.chats.read` | `Chat.Read` | No | Yes | `teams_chats_list`, `teams_chat_messages_read` |
| `teams.chats.send` | `ChatMessage.Send` | No | Yes | `teams_chat_message_send` |
| `teams.meetings.create` | `OnlineMeetings.ReadWrite` | No | Yes | `meeting_link_create` and `call_start` with `microsoft_teams` |
| `onedrive.read` | `Files.Read` | No | No (Excel: yes) | `onedrive_search`, `onedrive_list`, `onedrive_file_read`, `excel_range_read` on OneDrive |
| `sharepoint.read` | `Sites.Read.All` | No | Yes | `sharepoint_*`, `excel_range_read` with a `driveId` |
| `excel.write` | `Files.ReadWrite` | No | Yes | `excel_rows_append`, `excel_range_update` |

Every connection also asks for `User.Read` (Graph `/me` proves the account),
`openid`, `profile`, `email` (the id_token's tenant and nonce are checked) and
`offline_access` (the refresh token).

- **Admin consent.** Microsoft marks only `ChannelMessage.Read.All` as needing
  a tenant administrator among the delegated permissions above
  (`adminConsent: true`). `Sites.Read.All` does not need one as a delegated
  permission; it does as an application permission, which Nessie never uses.
  A tenant's own consent policy can still require approval for any of them —
  many organisations allow user consent only for verified publishers or
  low-impact permissions, and Microsoft's managed default policy may come to
  require it for Teams scopes. Where it does, Microsoft stops the sign-in and
  the callback answers `provider_access_blocked`.
- **Narrowest scope.** `Files.Read` reaches only the person's own OneDrive,
  not files shared with them. Graph has no workbook-only write permission, so
  `excel.write` is `Files.ReadWrite`; Nessie writes only workbook cells, each
  after an approval, and the consent copy says what Microsoft grants with it.
  Microsoft has no free/busy permission, so availability is read from the
  person's own events under `calendar.read`; `Calendars.ReadBasic` would leave
  out the details the calendar tools read.
- **Account types.** Teams, SharePoint and the Excel workbook API answer only
  work or school accounts. A personal account's refusal
  reaches the person as words, never Graph's own text.

## Where a person grants it

The Microsoft 365 integration page (`/admin/apps/integrations/microsoft-365`)
is the one authorization home, as Personal → Google is Google's. With no
Microsoft account it shows the catalog's permission picker (the shared
`CapabilityPicker`): **Grant all you can grant yourself** asks for every
capability without `adminConsent`, and **Grant selected permissions** for the
switched-on ones; administrator-only permissions are marked and start off, so
the obvious path never ends on Microsoft's "Need admin approval" screen. Once
an account exists the page says to open it; the account page
(`/settings/accounts/comms:<id>`) shows the same catalog as Permissions rows to
grant, ask again or block, through the shared `ConnectionPermissions`. A grant
on an existing account asks Microsoft for the union of what it holds and the
new capability, and the callback refuses a different account
(`account_mismatch`). The in-chat `microsoft_scope_request` card, the call
dialog's Teams failures and the tools' words all point at the integration page.
The calendar has one more doorway where a person meets it: Settings › Connected
accounts › Email and a family's Calendar show **Allow calendar** and **Allow
changes** for a Microsoft account (`CalendarSharingPanel`), and the calendar
tools' words point there. Every doorway starts the same consent
(`useAuthorizeCommsConnection`, `POST /api/v1/comms/connections/microsoft/start`
with `capabilities` and `connectionId`).

## Tools, approvals and disclosure

- **Requester rule.** Every tool acts as `effectiveUserId` — the person asking,
  or a schedule's captured owner — with their own account, as Google's tools
  do. Every tool is `requiresExplicitGrant`: the Personal Assistant holds them,
  any other agent only when granted. Ids carry their product's prefix, never
  `calendar_`, so the calendar's standing grants never apply to them. The
  calendar is the exception: an Outlook calendar answers the shared
  `calendar_*` tools, with their approvals and standing grants, and has no
  tools of its own ([Microsoft calendar](microsoft-calendar.md)).
- **Every write is an exact approval.** `teams_chat_message_send`,
  `teams_channel_message_send`,
  `excel_rows_append` and `excel_range_update` declare `requiresApproval`.
  `resolveStandingConsentForToolCall` has no standing grant for them, so each
  call parks the run for its owner's approval
  (`requiredApproverUserId` is the person it acts as). The approval stores the
  exact arguments and their hash; the resumed run executes those arguments
  and nothing else. The card shows those arguments in full and open — the
  whole message, every cell — under a per-tool headline, from the one
  provider-write table Google's and Slack's writes use too
  (`describeProviderWrite`, `worker/src/run/execute/provider-write-approval.ts`).
- **Every read feeds the disclosure sink first.** Each tool stamps the owner's
  `user` scope (`recordMicrosoftRead`) after the credential is selected and
  before Graph answers, so a refused or failed read still restricts the reply
  ([disclosure boundaries](disclosure-boundaries.md)).
- **Files are read, never kept.** OneDrive and SharePoint reads take the item's
  metadata first, refuse a folder, a binary file or one over the 20 MiB direct
  read limit before downloading, fetch the bytes from Graph's pre-authenticated
  download address without the bearer token, and turn them into bounded text
  through the shared document readers (`readDocumentBytesAsText`, the same
  path `attachment_read` uses).
- **Transport.** Graph calls go through `graphFetch`
  (`packages/team-admin/src/microsoft-graph-transport.ts`): pinned egress, a
  15-second deadline, 60 seconds and a byte bound for downloads. A 401 marks
  the connection for signing in again; Graph's error text never reaches the
  model.
- **Teams call links.** `createCallLinkForTeamUser` creates a Teams meeting
  (`POST /me/onlineMeetings`, one hour, subject "Nessie call") with the
  caller's own `teams.meetings.create` permission, so a team whose call
  provider is Microsoft Teams works wherever Microsoft sign-in is configured
  ([calls](calls.md)). A Teams meeting link is the calls flow's tool, not a
  separate Teams tool.

## What the Entra registration needs

Nessie's Microsoft sign-in is the one Entra app registration whose client id is
`NESSIE_COMMS_MICROSOFT_CLIENT_ID` (and secret
`NESSIE_COMMS_MICROSOFT_CLIENT_SECRET` for a confidential client). It already
signs in with `/common`, PKCE and a nonce. The registration must list every
delegated Microsoft Graph permission in the table above under **API
permissions**: `User.Read`, `Mail.Read`, `Calendars.Read`,
`Calendars.ReadWrite`, `Team.ReadBasic.All`, `Channel.ReadBasic.All`,
`ChannelMessage.Read.All`, `ChannelMessage.Send`, `Chat.Read`,
`ChatMessage.Send`, `OnlineMeetings.ReadWrite`, `Files.Read`, `Sites.Read.All`
and `Files.ReadWrite`, plus `openid`, `profile`, `email` and `offline_access`.
Dynamic consent lets the authorize request ask for permissions not listed, but
an organisation's administrator can only pre-approve what the registration
lists, and publisher verification keeps user consent open in tenants that
allow it only for verified publishers. The app must stay multi-tenant
("Accounts in any organizational directory and personal Microsoft accounts"),
and its web redirect URI stays
`https://api.nessie.works/api/comms/connections/microsoft/callback`. Until a
permission is granted for an account, every tool that needs it refuses at the
chokepoint.

## Verification

The focused checks are `packages/schemas` `microsoft-capabilities.test.ts`,
`packages/comms-microsoft` `graph-tools.test.ts` (Graph stand-ins answering the
documented v1.0 shapes), `packages/team-admin`
`microsoft-account-selection.test.ts` and `call-links.test.ts`,
`worker/src/run/pa-tools/microsoft-tools.test.ts` (fail-closed selection,
approval gate, disclosure sink) and `api/test/comms-microsoft-start.test.ts`;
the calendar's are listed in [Microsoft calendar](microsoft-calendar.md) and
its [focused gates](../testing/focused-gates/family-calendar.md). None calls
Microsoft. The local headless `test:e2e:microsoft-permissions`
journey draws the Microsoft 365 page and its picker, an account's Permissions,
Apps searched for Microsoft and the in-chat cards over a fixture, at 1440 and
390 wide; `MS_E2E_MODE=before` photographs the same states on a base checkout.
The first desktop visit holds the synthetic session responses in one context
handler, checks that no picker appears and verifies the returned team on release.
The runner then checks the exact permissions sent to the local consent page for
both a new and an existing account.
