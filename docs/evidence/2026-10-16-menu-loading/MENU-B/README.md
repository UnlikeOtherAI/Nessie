# MENU-B — Clients loading evidence

The current integrated People navigation proof is in
[people-integration/README.md](people-integration/README.md). The evidence below
records the earlier Clients baseline before main moved lifecycle links to People.

Clients stage links and row labels now read CRM definitions independently of
customer counts. Inbox enrichment starts independent CRM and database reads
together. Visible lists retain permitted rows through transient refresh failures
and expose Retry; access refusals remove cached stage choices.

## Revisions and environment

- Review correction product revision: `a027297f4`; focused admin verification:
  `97cb5305c`; final browser fixtures and screenshot source:
  `2a60ee33a59c12f26d0f2d5ad5e76f24b6d7cb39`. The latter two commits change
  browser fixtures only. The correction passed 35 focused admin tests with
  zero skips, admin typecheck, scoped TypeScript/MJS lint and seven-locale
  translation lint. The baseline API/schema checks below were not repeated
  because the correction changes no server or schema code.
- Final loading journeys passed at both widths. Long-list refresh notices stay
  visible above retained Inbox/Contacts rows and explicitly say refresh failed.
  Metadata 401/403/404 clears stage choices and gives a refusal without Retry;
  cold failures keep their distinct loading-error wording. Four new strings
  have translations in all seven supported locales.
- Earlier correction attempts failed on invalid Contact fixture fields and
  generated row-label expectations; those fixture errors were corrected before
  the final passing loading run. They are not application regression evidence.
  At worker handoff the prior exec session was unavailable and its processes
  had exited after loading passed; the incomplete lifecycle run was restarted
  alone on the same fixed ports.

- Baseline browser journeys and synthetic provider profile:
  `18e272d63d1968fb76ce6346716ccf8aa2b0a4f0`.
- Baseline focused Turbo tests, typechecks, ESLint and translations:
  `dad573105e1b1f2a3418fabe99caf7f04a97d27b`. The later commits only correct
  browser assertions/navigation setup; product code is identical.
- Host: Windows 11 MINIS, direct local agent session. Maxis had no ready
  dependencies/database and its Fedora SSH trust check failed, so the lead
  approved local focused verification. No heavy jobs were sent remotely to MINIS.
- Fixed worktree ports: API `5884`, admin `5885`. Headless Chromium loads the
  actual Vite admin shell; the harness verifies its worktree and HMR boundary.
- Database suites: existing `nessie-local-postgres` container on `127.0.0.1:55432`,
  isolated task database `nessie_menu_loading_20261016` with all 618 migrations.
  Each test owns random fixture organisations. The shared `nessie_shared` schema
  was behind (`P2022`, `organization_wide`); it was not migrated or altered.

## Browser journeys

`scenarios.json` maps each of the 26 loading screenshots to its route and width.
Loading viewports use height 844: desktop `1280 × 844`, phone `390 × 844`.
`manifest.json` records both suites' routes, dimensions, tested revision and
SHA-256 hashes for all 34 retained screenshots.

```powershell
$env:NESSIE_API_PORT = '5884'
$env:NESSIE_ADMIN_PORT = '5885'
$env:NAV_E2E_ADMIN_PORT = '5885'
$env:COMMS_SHOTS_DIR = Join-Path (Get-Location) '.nessie/clients-loading'
pnpm --filter @nessie/admin test:e2e:clients-loading
```

Passed at both widths:

- Cold pending stage definitions show loading, never a false empty state.
- Stage labels appear while lifecycle totals and Inbox counts remain held.
  Contacts Records also exposes labels before its counts complete.
- Collapsing the Inbox/Contacts parents stops their nested work. A persisted
  collapsed Lifecycle remains reachable and can reopen after reload.
- A stage link opens the correct URL and sends the requested stage parameter.
- Inbox rows remain visible during a held refresh and a 503 refresh failure;
  retry recovers. Conversation detail opens with message/assignment context.
- Previously loaded stage choices remain through both HTTP 503 and HTTP 200
  `{ state: 'unavailable' }` refreshes, with a Retry action. Metadata 401/403/404
  removes stage choices. Cold unavailable state also retries successfully.
- Contacts retain their rows through a transient refresh failure and recover.
- No browser page errors or horizontal overflow.

The metadata-denial fixture refuses only the metadata endpoint; its independent
conversation endpoint remains permitted. A remaining stage caption on a
conversation row is therefore expected. Full selected-team refusal and provider
authority isolation are covered by the server tests.

The existing lifecycle editor regression also passed for DeepCRM and HubSpot at
both `1280 × 900` and `390 × 900`. It checks stage selection, rename, icons,
colour, add/remove, autosave, persistence after reload, preservation of contact
assignments/filter selection, and refusal to save an empty stage list. The
`*-autosaved.png` and `*-saved.png` frames show the edited and reopened states.
No page errors or horizontal overflow occurred.

```powershell
$env:CRM_SHOTS_DIR = Join-Path (Get-Location) '.nessie/clients-lifecycle'
pnpm --filter @nessie/admin test:e2e:clients-lifecycle
```

## Focused automated verification

Export `DATABASE_URL` using the documented local database connection before
running the Turbo gate; credentials are deliberately omitted here.

```powershell
pnpm exec turbo run test:clients-lifecycle --filter=@nessie/api --filter=@nessie/schemas --filter=@nessie/admin --concurrency=2
pnpm --filter @nessie/api typecheck
pnpm --filter @nessie/admin typecheck
pnpm lint:translations
```

- Turbo: **40/40 tasks passed** (37 reused prerequisite/cache tasks).
- Feature tests: **66 passed, 0 failed, 0 skipped**: API 30, admin 34, schemas 2.
  API tests ran against PostgreSQL, including the existing Inbox/overview
  filters, previews, unread and assignment checks. A held Prisma assignee query
  proves metadata enrichment starts independently.
- Provider tests exercise the actual HubSpot HTTP and DeepCRM MCP adapters,
  including count-free metadata, viewer authority and profile option styles.
  Cache tests cover caller separation, pending coalescing, authority revision,
  retry and membership revocation. Counted Dashboard results remain covered.
- Query-cache tests cover retained data on unavailable refresh, refusal removal,
  and configuration/needs-team replacement. Menu tests cover pending/error and
  collapse/reopen structure.
- API/admin typechecks and ESLint over all changed TypeScript files passed.
  Each compiler used the repository's bounded 5 GiB heap, sequentially.
- Translation lint passed for en-GB, en-US, cs, de, fr, it and es; no new copy.

## Provider work profile

```powershell
pnpm exec tsx api/scripts/profile-comms-stage-reads.ts .nessie/stage-profile-final.json
```

`stage-provider-profile.json` contains 10 samples per operation/provider with 10
stages and a requested 5 ms synthetic transport delay. It runs the real provider
adapters with synthetic HTTP/MCP responses. For each provider, the previous
label-read path made 10 metadata calls plus 100 count calls across 10 reads; the
new path made 10 metadata calls and **zero** count calls. Thus an uncached label
read needs **1 provider call instead of 11** for this 10-stage fixture.

Synthetic median milliseconds were HubSpot 320.185/37.58 and DeepCRM
280.66/27.135 for counted/definition reads. Windows timer scheduling and shared
host contention affect these measurements. They establish removed provider
work, not production latency or an end-to-end speed guarantee.

## Limits

No live CRM calls, production timings, authentication benchmark, native bundle
or unrelated full-workspace build was performed. Browser responses are held
HTTP fixtures; database/provider adapter checks above test the server seams
separately. These screenshots demonstrate the listed flows, not every Clients
feature or the separately owned Channels, Projects and Documents changes.
