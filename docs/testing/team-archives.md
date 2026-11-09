# Team archive

**Admin → Advanced → Danger** is a tab alongside the tool views. Only an admin
of the selected team or organisation sees it; organisation owners retain access.
An organisation owner/admin can delete the selected
team through two confirmations: **Are you sure?** and **Are you really really
sure?!**. This archives the shared UOA team across every connected product.
Permanent deletion is held. No erasure job or purge timer is created.

## Authority and effects

UOA owns the team's lifecycle, membership, billing and retained archive intent.
Nessie relays the operation using the person's original UOA assurance and a
fresh assertion of the exact selected organisation and team. It stores no
second team lifecycle or membership authority. Backend-only and MCP agent
credentials cannot initiate the human confirmation flow.

Danger uses `/admin/advanced/tools?source=danger`. Its standalone route is
removed. The tab's display verdict comes from `GET /api/teams/:teamId/archive/access`;
both archive mutations independently recheck live UOA organisation administration
and exact-team session authority. The signed-out receipt has no authenticated helper route.

The upstream contract is
[`UnlikeOtherAuthenticator`'s shared team archive](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/Docs/Auth/team-archive.md):

- `POST /org/organisations/:orgId/teams/:teamId/archive` accepts a stable
  `request_id` and requires `deletion_held: true`.
- UOA sets `Team.lifecycleStatus=ARCHIVED`, denies new authentication and scoped
  credentials, hides the team from active directories and choosers, revokes
  refresh families and assurances across observed consumer products, and emits
  the existing revocation outbox events.
- It disables team automatic top-up, closes seat evidence and reconciles future
  team billing. Subscriptions cancel immediately without a final invoice or
  proration. Checkouts expire and automatic invoice collection stops. Existing
  cancellation-recovery jobs cannot resume archived-team collection.
- Organisation-wide subscriptions and sibling teams remain independent. Accepted
  payments, balances, immutable consent revisions and legal evidence remain.
- A default or last team can be archived without erasing its organisation or
  people. Database holds prevent reactivation and permanent deletion.
- `GET /domain/team-archives/:id` returns only a no-store receipt to the initiating
  product. `STOPPING_BILLING` is pending; `ARCHIVED` confirms the billing stop.
  Failed provider calls retain the original operation and retry through leased
  reconciliation. Receipt reads also advance due work on request-driven hosts.

Products keep their existing live UOA admission and revocation-consumer
contracts. Offline JWT acceptance must use introspection/revocation or bounded
expiry; an archive cannot rewrite an offline product's token cache.

Nessie consumes authoritative archive receipts through its existing exact-proof
withdrawal. This ends captured user, MCP, voice and device credentials and
withdraws computer commands, bindings and sessions in committed batches. Other
teams and another person's grants on a shared computer remain usable.

## Browser flow and recovery

Both dialogs start on **Keep team**. A 500 ms guard prevents the first Yes's
double-click from accepting the second question. Cancel, Escape and Back have
no lifecycle effects before submission. Pending submissions disable duplicate
actions and dismissal. A team switch retires the confirmation.

After the second Yes, authenticated
`POST /api/teams/:teamId/archive/prepare` issues a signed, seven-day receipt ticket
bound to the request UUID, person and exact UOA/local scope references. It has no
lifecycle effect. The browser saves the ticket and display label in session
storage, then opens `/team-archived` outside tenant and authentication admission.

The receipt page submits authenticated `POST /api/teams/:teamId/archive` using the
original person's live exact-team bearer. The ticket alone cannot authorize
that mutation. It reads the outcome through public
`POST /api/team-archive/receipt`, which verifies the ticket and obtains the UOA
receipt using Nessie's product credential. Mismatched, expired and forged
receipts cannot certify completion or withdraw another team's sources.

The independent screen survives session revocation and reload. It shows billing
success only after a validated `ARCHIVED` receipt and local source withdrawal.
Lost receipt reads recover automatically. Refused mutations repeat only after
**Try again**, using the same request UUID. Leaving an unconfirmed operation for
sign-in retains its receipt. Confirmed completion clears that browser receipt.
The failed page says **Archive not confirmed** and **Leave without confirming**;
it never presents an unconfirmed archive as still running or complete. Pending
headings name the team.
Hosted browsers return to the shared sign-in origin rather than the archived
team's route prefix; native shells use their existing sign-in route.

## Focused checks

Use an isolated PostgreSQL database and export `DATABASE_URL`; never archive a
real team to test this feature. Run the backend checks through Turbo:

```powershell
$env:DATABASE_URL = '<isolated local PostgreSQL URL>'
$env:TURBO_CONCURRENCY = '2'
pnpm exec turbo run typecheck test:team-archive test:mcp-team-admission test:native-withdrawal --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/runtime --concurrency=2
pnpm --filter @nessie/admin test:ui:team-danger
pnpm lint:translations
pnpm lint:navigation-surfaces
```

The API checks exercise preparation without effects, fresh UOA assertions,
source-bound signed-out receipts, role/team/agent refusals, forged or mismatched
proofs and upstream failure. The existing MCP and computer-source withdrawal
suites cover the reused admission and revocation machinery. No native app build
or installation is required for these API/admin changes.
The admin archive gate also checks destination visibility, route catalogues,
standalone-window composition and the page-assistant route allowlist.

The explicit development fixture runs the real Danger tab, tenant gate and
receipt page against fixture authority:

```powershell
pnpm exec turbo run build --filter=@nessie/executor-protocol --concurrency=1
$env:NESSIE_API_PORT = '6154'
$env:NESSIE_ADMIN_PORT = '6155'
pnpm --filter @nessie/admin test:e2e:team-danger
```

It refuses an occupied server, checks `@vite/client`, runs headless Chromium at
1280 and 390 px and covers all seven locales. Checks include both cancellations,
double-click protection, refusal, processing, session retirement, reload,
automatic receipt recovery, stable retry IDs and return to sign-in. Provider
effects are fixtures, not real billing or production product sessions.
Use `TEAM_DANGER_LANGUAGES=en-GB` for a focused language run and
`TEAM_DANGER_CAPTURE_SCREENSHOTS=0` when unchanged dialogs need no captures.

Screenshots stay outside the checkout at `~/.nessie/testing/team-danger`, or
`TEAM_DANGER_SCREENSHOTS`. Pair Advanced navigation with the actual base revision
using the same theme, fixture state and viewport. Danger, its confirmations and
receipt states have no prior equivalents. Embed those pairs directly in the PR;
do not track screenshots. UOA's archive operation must be deployed before the
Nessie doorway is merged and made available.
