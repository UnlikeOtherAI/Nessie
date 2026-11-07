# Team Danger: archive now, retain data

Status: UI preparation only. This branch does not expose a production doorway,
change billing, archive a team, revoke access or schedule deletion. The end-to-end
fixture simulates those outcomes. The lifecycle implementation and PR are held
pending the scope decision below.

## Intended home and doorways

The home is **Admin → Advanced → Danger**, the last Advanced destination, in red.
It offers **Delete team** for the selected team to an organisation owner or admin.
It reuses the existing Admin destination registry and link row; it must not add a
second navigation system. The operation is exposed only after the server-side
lifecycle is implemented and verified.

The first dialog asks **Are you sure?** and names the team. Its Yes action opens
a second dialog asking **Are you really really sure?!**. Only the second Yes
submits, after a 500 ms guard that rejects the first question's double-click.
Both dialogs initially focus **Keep team**. Escape, Back and Cancel
must leave billing and access untouched before submission. During submission,
duplicate submits and dismiss paths are disabled. A team switch retires the
confirmation. A failed or ambiguous request cannot display the completion screen;
retries of the same operation must retain its idempotency key.

On verified completion, an independent screen must remain reachable after the
session is revoked and explain that all team billing has stopped, the team is
archived, all people/computer/MCP access has ended, and deletion is scheduled but
held. Reload and subsequent sign-in must not restore access to that team.

## Scope decision and authority

The user was asked whether archiving should affect the shared UOA team across all
connected products, or only retire its Nessie product access. This changes the
authority and the billing effects; no cross-product mutation is made while the
answer is pending.

UOA owns team identity and membership. Nessie must not create a duplicate local
identity/lifecycle authority to conceal an active UOA team. The existing hierarchy
and profile projection debt in [the team standard](../standards/team-model.md)
is not a pattern to extend. Use an API-backed lifecycle operation at UOA; any
product-specific retained state must be tied only to its stable references.

Inspection of `UnlikeOtherAI/UnlikeOtherAuthenticator` at
`4ddbd87e7bd4ab1472071c493baf4a01e38c4e78` found no product-facing held archive
endpoint. Its ordinary team DELETE returns
`409 ENTITY_DELETION_WORKFLOW_REQUIRED`. The platform-admin lifecycle endpoint
supports ACTIVE/DISABLED, and the separate deletion job workflow can perform
erasure and cascade a last team's deletion to its organisation. None of these
is the requested product-facing operation. Do not invoke the deletion workflow.

The upstream implementation must preserve exact actor/organisation/team standing,
use its existing lifecycle locks and revocation outbox, and make retries safe.
It must durably reconcile partial billing/access failures rather than report
success early or rely on a browser remaining open. Billing scope includes
subscriptions, recurring add-ons, metered charges and automatic top-ups within
the chosen scope. Existing financial evidence must remain retained. Other teams,
members' identities, and shared computers' access to other teams remain intact.

Permanent data deletion is expressly excluded. Record the held deletion intent;
add no purge worker, automatic execution time or call that starts erasure.

## Local UI verification

`pnpm --filter @nessie/admin test:e2e:team-danger` runs headless Chromium against
the worktree's Vite development server. Use the ordinary `NESSIE_API_PORT` and
`NESSIE_ADMIN_PORT` environment variables for an unused worktree pair. The runner
refuses to adopt an existing server, checks `@vite/client`, enables the explicit
development fixture, and stops its own server afterward. The fixture uses the
UI catalog's source aliases; a fresh checkout also needs the lightweight shared
protocol declarations:

```powershell
pnpm exec turbo run build --filter=@nessie/executor-protocol --concurrency=1
$env:NESSIE_API_PORT = '6154'
$env:NESSIE_ADMIN_PORT = '6155'
pnpm --filter @nessie/admin test:e2e:team-danger
```

The local fixture checks 1280 px and 390 px layouts, both confirmations,
cancellation, refusal, pending dismissal/duplicate protection and the simulated
completion screen. Screenshots go outside the checkout to
`~/.nessie/testing/team-danger` (`TEAM_DANGER_SCREENSHOTS` overrides it).
All new copy has seven locale variants. Run `pnpm lint:translations`.

`pnpm --filter @nessie/admin test:ui:team-danger` also runs the shared confirm
and dialog-shell rendering/interaction regressions locally. Pending dialogs
visibly disable their close control. The archive prompts opt into stacked phone
actions; the other confirmation layouts are unchanged.

On 7 November 2026, Maxis (Windows, Node 24.19.0) exercised the working tree
based on Nessie `66d6ddcc2bc9e56330808fe82d160ea97d077f75`, using Vite on
6155 and headless Chromium. Both widths passed the main, cancel, pending and
refusal paths. The final prompt focused Keep team; an uncertain-result retry
retained the original request id. All seven locales rendered without horizontal
overflow and with the final action inside the viewport. The translation lint,
focused ESLint and runner syntax checks also passed. No API server, database,
real UOA account, billing provider or native app was exercised.

## Screenshot review follow-up

The Opus screenshot review identified a possible double-click through both
questions, long French actions crowding the phone dialog, uncertain failure
wording, a misleading enabled-looking close control while pending, and ambiguity
between a deletion schedule and its hold. Those findings are addressed in the
presentation code and regression journey. The copy now calls deletion a marked
intent and says it stays on hold; it does not imply a date or an automatic purge.
The first question states that everyone loses access, and the final English
question describes the consequences rather than using an imperative.

The suggestion to introduce a filled red final button was not adopted: the shared
`.admin-button-danger` rule intentionally tints text rather than filling the
control. The new flow retains that shared treatment instead of creating a second
destructive-button style. This decision does not change the requested red Danger
destination.

The follow-up passed on the same Maxis environment, exercising `b0ffbb08aa`
plus the review corrections before commit: all 19 shared dialog tests, the
headless journey at both widths, double-click rejection, translated button
bounds in all seven locales, pending close-button state, ESLint and translation
lint. The updated French, pending, refusal and completion phone screenshots were
also visually inspected. Lifecycle effects remain unimplemented and unverified.

These are UI-only checks, not evidence of billing cancellation, persisted
archival, login hiding, computer disconnects or MCP revocation. Keep the browser
suite out of CI. The eventual integration needs server/database regressions and
real supported-interface checks for current and refreshed human/MCP credentials,
live sockets, computer access, pending/queued work, billing recovery and team
chooser admission. The final PR needs matched screenshots for each changed
desktop/phone state and must not be opened until that implementation is complete.
