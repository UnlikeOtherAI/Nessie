# Team destination selector audit

The shell team is the destination for team-local setup. A second picker must
not restore an older team or silently choose the first entitled team. Lists
and deliberate organization administration continue to use their own scope.

## Changed surfaces and doorways

- Clients → Channels → CRM settings configures `me.context.teamId`. The same
  page is linked from the client creation and agent-access setup doorways.
  Its exact team must exist in the entitled authority read; an unavailable
  team exposes no provider form. Switching the shell team or authenticated
  account/organization resets its edits, token and save feedback. The API
  continues to authorize each save.
- Clients → Channels → Add channel → Facebook & Instagram completes in
  `me.context.teamId`, checked against the connect session's entitled teams.
  Its draft retains account ticks and the reply switch, but no destination.
  An unavailable active team cannot complete, even when another team is listed.
- Company connections → shared mailbox and the chat email-connect card reuse
  one dialog. It inherits the explicit Company connections `team:<id>` scope,
  or the authenticated active team for chat. The repeated mailbox team field
  is removed from discovery, server and advanced steps. Scope or authenticated
  account/organization changes reset the form and password, and a missing
  shared destination cannot submit.

## Purposeful selectors retained

| Surface | Decision the selector enables |
| --- | --- |
| Shell team menu and organization portal | Switch the authenticated team itself. |
| Clients dashboard, contact directory and lifecycle | Explicitly filter entitled cross-team results; the list is never silently reduced to ambient context. |
| Dashboard team-members card | Choose the team whose workload is shown when no page-wide team filter is set. |
| Saved replies directory | Browse entitled teams and their canonical Knowledge spaces, as its saved-replies contract requires; composer actions use the outbound endpoint's team. |
| Company connections, People, Models, Keys, Overview and Team administration | Manage a named entitled organization/team scope without changing the authenticated team. |
| Budget and audit controls | Choose a budget policy target or narrow an audit query, including organization/project scopes. |
| Membership, invitations and automatic membership rules | Select which actual UOA teams receive or lose membership, or which teams a policy authorizes. |
| Agent tools, computer sharing, assignee and internal responsibility groups | Grant access or allocate work; these are not a new object's placement in the ambient team. |
| APNs Team ID | Apple's signing-team identifier, unrelated to a UOA team. |

Project creation already uses the authenticated active team. Executor pairing
already requires the server's single team and tells the person to select a
shell team when it cannot resolve one. No additional changes were needed there.

## Durable browser evaluation

Run `pnpm --filter @nessie/admin test:e2e:team-destinations` headlessly.
`NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` set the worktree's fixed pair through
the canonical port resolver. It starts and verifies only this worktree's Vite
server, intercepts every API boundary, and stops the owned server at the end.
No provider or database records are written.

The evaluation walks 1280px and 390px layouts, places another entitled team
before the active one, verifies exact CRM/Meta mutation destinations, verifies
an unavailable/unauthorized active team cannot fall back, and proves Company
connections retains an intentionally chosen different team's mailbox scope.
It reconciles another authenticated account in the same team while the page
stays open and checks that CRM credentials and mailbox drafts are cleared.
Screenshots live outside the worktree under
`~/.nessie/testing/team-destinations/screenshots` or `TEAM_DESTINATION_SHOTS_DIR`.
The existing `test:e2e:comms-meta` evaluation also pins account-draft restoration,
refusals, completion payloads, and the absence of a second team picker.

The Comms HTTP fixture now authenticates in its own Support team instead of
inheriting the unrelated connected-mail fixture's team. This makes placement
proof meaningful without changing the connected-mail fixture or product code.
