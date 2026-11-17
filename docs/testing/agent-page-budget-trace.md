# Agent page statement budget on Minis

## Run 6: grant audience parity

Merged integration `9cbc39e874` with merge commit `810395a2d6`. Its SQL compiler,
DB export and explicit closure-type fixes are retained unchanged.

The reviewed defect is real: `knowledge-user-read-facts.ts:36,57` limits channel
memberships to material IDs, while the ordinary disclosure viewer reads all
selected-team memberships (`disclosure-viewer.ts:137`). The grant reader matches
channel audiences against that viewer's channel scopes
(`disclosure-access.ts:74,479`). A grant to an otherwise unnamed private channel
was therefore missed by the prepared path.

`canReadAgentMessage` now keeps the bounded viewer for direct access and an exact
grant-absence proof only. If the basis is not directly held and a live candidate
exists (or absence cannot be proved for this exact subject), it calls the same
live disclosure check as `/status`, without the narrower prepared facts. No grant
issuer, audience, freshness or team check changes.

The PostgreSQL parity test adds a user-scoped latest message, a channel-addressed
message grant and a private audience channel not named by the material. It checks
withholding without audience membership, equality after joining that audience,
and withholding after revocation. Each case logs its actual page SQL count when
the orchestrator runs it. The original four-reader twelve/four assertions remain.

For the granted reader, the source-derived count changes from **12** (incorrectly
withheld) to **30**: base 9, grant absence 1, reader channel/project/team lookup 3,
reader scopes 4, grant ledgers 2, issuer channel/project/team lookup 3, issuer org
mode 1, issuer local proof 3, issuer scopes 4. The two project/team lookups each
include Prisma's selected `Project.teams` relation statement. No-membership and
revoked cases are expected at **19** and **10** respectively. These are source
counts, not measurements; the live-grant budget exception below remains open.

Run 6 checks on Minis: focused ESLint exit **0**, two-file TypeScript syntax check
exit **0**, and `git diff --check` exit **0**. No typecheck, package/database test,
Turbo task, build or browser was run. The new parity result and counts remain
unverified until integrated qualification.

The request context owns all page facts. The table is the allocation for the
joined implementation. Each entry is one emitted SQL statement, including its
nested relations. Counts below are source-derived, not a database test result.
The orchestrator runs qualification on Maxis; Minis runs no package tests.

| # | Reader (statement call site) | Facts | Members fed |
| --- | --- | --- | --- |
| 1 | `packages/runtime/src/uoa-live-entitlements.ts:151` | Local organisation identity mode | Reader proof, all members |
| 2 | `packages/runtime/src/uoa-live-entitlements.ts:160` | Local reader's stable principal binding | Reader proof, all members |
| 3 | `packages/runtime/src/uoa-live-entitlements.ts:162` | Active local organisation membership | Reader proof, all members |
| 4 | `packages/team-admin/src/agent-page-entity.ts:38` | Entitled agent, owner principal/membership, visible bindings; canonical reachability, mailbox, PA-author and home-conversation visibility predicates | Record; authority for every optional member |
| 5 | `api/src/services/agent-page-activity-facts.ts:49` | Indexed latest record message/run/tool; latest status message/active run/root tool; latest task per child via lateral LIMIT 1, exact child source, trigger/run provenance and mailbox/agent authority facts | Record, status; bounds the viewer's required material |
| 6 | `packages/knowledge/src/agent-page-document-facts.ts:15` | Existing document home/members, migration marker, source mappings/pages/spaces/versions/basis/lineage and attachment metadata | Instructions, core documents, publication standing |
| 7 | `packages/runtime/src/knowledge-user-read-facts.ts:43` | Reader's local standing, selected-team membership, only referenced projects/agents/channels, exact required project content and mailbox audiences | Documents, publication standing, status provenance, mailbox and PA attention authority |
| 8 | `api/src/services/agent-page-account-facts.ts:16` | Current funding grant/bindings/residency/tier plan; exact mailbox/signature/display references; grouped failure and stopped-trigger counts | Current model label/funding, mailbox line, attention |
| 9 | `packages/team-admin/src/local-inference-page-facts.ts:28` | Referenced binding/host/computer/share/policy, owner and custody source facts | Availability |
| 10 | `packages/runtime/src/disclosure-grant-absence.ts:18` (only when a status subject is withheld) | One grouped EXISTS against both live grant ledgers for all status subjects; absence only, never authority to release data | Status, including child provenance |
| 11–12 | `packages/runtime/src/uoa-human-admission.ts:217,238` (only configured inference owners needing saved originals) | Two canonical batched source/custody reads around the existing admission decision | Availability |

The local four-reader fixture has an existing canonical document pair, no
histories, mailbox, listing or inference binding. Its expected statements are:
owner **9**, admin **9**, read-only member **9**, denied reader **4**. The denied
reader stops before optional members. The strict assertions remain twelve and
four, respectively. Named parity subtests run before the final budget assertions.

For ordinary channel histories with no live grant candidates, any number of
children shares statement 5, and a withheld subject adds statement 10 once:
**10**. Configured inference authority may add at most two batched statements:
**12** in this allocation. A carried admitted UOA proof replaces statements 1–3
in the handler; real GET admission has its own budget of at most three statements.
These admission statements must be included when measuring the whole HTTP request.

## Deferred member

Full publication state (listing/version/store origin) loads when its existing
About section enters the viewport. The header's Publish verdict remains in the
page as `publicationStanding`, from the same canonical operation and facts.
This removes four standalone publication reads in the local source trace;
the joined design was **15** with them, **11** after deferral, then **9** after
sharing the account/attention statement. Publication standing adds zero.
No other member moved. The original `/store`
endpoint and facade key still own refreshes and mutations. The browser fixture
asserts one page request on open, no About read on tab return, one deferred store
read when scrolled into view, and no repeat on a later return.

## Exceptions still requiring canonical checks

This allocation is not a claimed universal bound for these independently revalidated originals:

- A live grant candidate enters the existing grant-policy, audience and original
  issuer revalidation in `packages/runtime/src/disclosure-access.ts` and
  `packages/runtime/src/disclosure-granters.ts:17`. These currently add
  data-dependent statements. On a cold UOA process, a grant by another person
  calls `prepareSavedActorAuthority` (`disclosure-granters.ts:33`): that person's
  current original is independent of the reader's admission. Reusing the
  reader's proof, a roster or a display cache would weaken this check. The new
  absence read avoids those calls only when neither ledger has a live candidate.
- Configured local inference's saved editor/host original may belong to someone
  other than the reader. `readMany` batches its two source/custody statements,
  but its cold admission can still call UOA for that independent human. This is
  existing availability authority, not the removed funding display lookup.

Therefore the universal twelve-statement/no-extra-UOA requirement remains open
for independent saved originals. No assertion, freshness window, grant policy or mailbox check
has been weakened to conceal them.

Child tasks sourced from agent email now pass statement 5's mailbox/agent facts
and statement 7's exact reader facts through `canReadAgentMailbox`. The original
principal, selected-team, parent-agent, active-mailbox and visibility checks
remain. Valid prepared rows need no per-child mailbox statements; mismatched
scope facts retain the canonical lookup. Tests cover principal, team membership
and visibility denials without IO.

## Read-only document behavior

Opening the page never provisions a home, migrates legacy sources, repairs empty
bytes or writes document rows. Missing sources are reported as missing. Core
validation still checks both canonical roles, source hashes, archive state and
version authority; prepared file metadata only removes duplicate attachment reads.
The standalone publication reader also passes its resolved proof through the
document-home viewer, instead of admitting the same reader a second time.

The standalone `/docs` doorway retains its historical provisioning/migration and
provably-empty-source repair, as documented in `docs/standards/agent-documents.md`.
Creation, cloning, Finder repair and run admission also use the provisioner. The
page read does not depend on their side effects.

## Previous measurements

Maxis at `198d9ee0af`, before the joined redesign: owner **54**, admin **46**,
read-only member **53**, UOA calls **0**. These are measured values for the old
revision. They are not measurements of this branch's new table.

## Qualification handoff

Integration merges on this branch: `87285e1e12` (base `158a28d44e`) and
`b4cc5e531a` (base `704baae542`). A final fetch still finds `704baae542` at the
integration tip. All implementation remains on `t3/agents-fast-e`.

Checks run on Minis, without Turbo or dependency builds:

| Check | Exit | Result |
| --- | ---: | --- |
| ESLint, changed TypeScript/TSX/MJS files, `--max-warnings 0` | 0 | Passed |
| TypeScript transpile syntax check, 80 changed TS/TSX files | 0 | No syntax diagnostics; not a typecheck |
| `node --check`, five changed MJS files | 0 | Passed, including the agent-detail browser runner |
| Schemas own `tsc --noEmit -p tsconfig.json` | 0 | Passed |
| Runtime own `tsc --noEmit -p tsconfig.json` (5 GiB cap) | 0 | Passed after fixing the required-project visibility type |
| Team-admin `tsc --noEmit -p tsconfig.json` | 1 | Wrong config selected; exhausted the 5 GiB heap |
| Team-admin declared `tsc --noEmit -p tsconfig.typecheck.json` | 1 | Existing declarations/Prisma client are stale: missing new schema/db/runtime exports and integrated Prisma fields. No dependency build or generation attempted |
| `git diff --check` | 0 | Passed after normalising two files' line endings |

API typecheck was not run: declarations are missing for `@nessie/t3-session-source`,
`@nessie/site-agent-browser` and `@nessie/website-chat`. Package tests, database
tests, browser suites, production builds and screenshots were not run, per the
orchestrator's central qualification rule. There are no claimed new measurements
or manual browser results. No server, tunnel or slot was started for these checks.

Run `test:agent-page-queries` through Turbo with `DATABASE_URL` set, including
`@nessie/api`, `@nessie/team-admin`, **`@nessie/runtime`** (new focused task) and
the existing worker leg. Runtime covers reader/agent/team/proof mismatches, denied
proofs and grant absence that can only withhold. API covers each joined statement
and four-reader field parity before the final query assertion. Team-admin covers
PA author scope and publication's document-viewer proof reuse.

The timed-out worker test has an indirect dependency on E's shared bounded
activity loader: `agent_conversations_list` → `listAgentsForUser` → activity.
No communication-directory reader, conversation-summary implementation or worker
task list was directly edited. The new prepared status path is opt-in for the
API page; ordinary worker calls retain the original readers.

Browser commands for the orchestrator on Maxis (none run by E):

```powershell
$env:NAV_E2E_API_PORT = '5651'
$env:NAV_E2E_ADMIN_PORT = '5652'
$env:NAV_E2E_ADMIN_MODE = 'dev'
$env:NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
$env:AGENT_PAGE_PHASE = 'after'
$env:AGENT_PAGE_ONLY = 'about'
$env:AGENT_PAGE_EVIDENCE = Join-Path $env:TEMP 'fast-e-page-after'
pnpm --filter @nessie/admin test:e2e:agent-page
$env:AGENT_SETUP_SCREENSHOTS = Join-Path $env:TEMP 'fast-e-setup'
pnpm --filter @nessie/admin test:e2e:agent-setup
$env:AGENT_TABS_EVIDENCE_DIR = Join-Path $env:TEMP 'fast-e-tabs'
pnpm --filter @nessie/admin test:e2e:agent-tabs
$env:AGENT_DETAIL_EVIDENCE = Join-Path $env:TEMP 'fast-e-detail'
pnpm --filter @nessie/admin test:e2e:agent-detail
$env:AGENT_STORE_SHOTS_DIR = Join-Path $env:TEMP 'fast-e-store'
pnpm --filter @nessie/admin test:e2e:agent-store
```

`CHROMIUM_PATH` is optional if Chromium's installed path needs an override.
These are browser fixtures; no database or UOA credentials are required.
The page runner asserts one per-agent request on open, no About reads on return,
and deferred option/publication reads. It captures both 1280 and 390 px. For
matching Before pictures, run the page runner on the chosen base revision with
`AGENT_PAGE_PHASE=before` and a separate `AGENT_PAGE_EVIDENCE` directory.
