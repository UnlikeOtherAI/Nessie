# Permissions cross-test: reconciliation

The Mac track's receipts for the permissions revision that Minis owns. This
document covers cross-testing only. It starts no ontology implementation.

- Baseline: `a8aa75e0ba` (origin/main). Full inventory:
  [permissions-baseline-inventory.md](permissions-baseline-inventory.md).
- Protocol: permissions v2, page `6b1f9530`, version `efa9f470`.
- Ontology cross-tests: [evals/cross-tests.md](../evals/cross-tests.md).

## Component `e048fd8082` (t3/weekly-projection-consent): superseded

**Superseded for phase scoring.** Minis has confirmed R1 and is correcting
the release producer:
- it will use destination-owned access for the authorized projection;
- it will omit private Trigger metadata from the post (R4);
- the consent screen and the stored consent will bind the destination's
  audience class;
- it will count only native events that exist: hard-deleted events are not
  counted, and the native schema has no cancelled state.

Removal (Cy leaves) must be tested on a membership-bounded standard
destination, because public standard channels stay searchable by
non-members. The common rules now say so. The successor and integration SHAs
will be reconciled when they arrive.

This is a reachable component, not the integrated candidate. Its merge base
is the baseline. Apart from translations, it changes these files:

| Change | Kind | Where | Candidate or design |
| --- | --- | --- | --- |
| Weekly projection grant: read and consent | Route, new | `api/src/routes/trigger-weekly-projection.ts` (GET and POST `/api/triggers/:triggerId/weekly-projection`) | Candidate |
| `WeeklyProjectionGrant` table | Schema, new | `api/prisma/schema.prisma`, migration | Candidate |
| Grant helpers: cadence, destination | Code, new | `packages/team-admin/src/weekly-projection.ts` | Candidate |
| Scheduled delivery of the count | Verb, new | `worker/src/control/weekly-projection.ts`, hooked into `worker/src/control/trigger-run.ts` before the scheduled-message path | Candidate |
| Consent control on the trigger page | Screen, new | `admin/.../triggers/WeeklyProjectionPermission.tsx`, `TriggerDetail.tsx` | Candidate |
| Trigger visibility standard | Docs | `docs/standards/trigger-visibility.md` | Candidate |

Unchanged in this component:
- Every discovery surface in the inventory: search, feeds, cards, realtime and memory.
- The run viewer: `disclosure-viewer.ts` and `run-setup.ts`.
- The MCP tools.

The ontology design (the MCP refactor, the search sweep, Related) is not in
it. No row here counts a design item as a candidate change.

### What the component does, as read

- **Source read.** One `count` of `nessie_calendar_events` in the grant's
  personal calendar, inside the delivery transaction. The window is events
  starting in [scheduled time − 168 h, scheduled time), with the calendar row
  locked `FOR SHARE`. No agent run, model, tool or sink is involved. This is a
  deterministic, output-only event, as permissions v2 classifies it. Private
  titles, notes and locations never leave the database.
- **Admission.** The post is skipped, with reason
  `weekly_projection_not_authorized`, unless the grant is live and every one of
  these matches: subject, user, organisation, team, trigger launch revision,
  operation, cron, time zone, channel, thread, the dedupe key for this
  occurrence, the exact cron occurrence, and destination eligibility
  (`projectionDestination`: a standard, unarchived channel where the authorizer
  is a member).
- **Post.** `deliverScheduledMessage` writes an agent-authored message. Its
  content is the decimal count, `basis` is `[{scopeType: 'channel', scopeId:
  <destination>}]`, `privateSources` is empty, and its metadata is
  `{ scheduledTriggerId }`.
- **Grant route.** It requires a session: an agent credential or a delegated
  user gets 403. It serves only the private trigger's owner, and anyone else
  gets the same `unavailable` answer. That is the gate-before-lookup shape
  X-P3 asks for, though it has not been run yet. The owner sees the calendar
  id, channel id, channel label and cadence.

### Findings for the X-P rows

| # | X-P row | Finding | Severity | Evidence |
| --- | --- | --- | --- | --- |
| R1 | X-P2 row 1: Cy and Fern find the count by search | **Expected FAIL as built.** The post carries one `message_basis_scopes` row (channel scope). Human search and agent `message_search` exclude every message with any basis row. | High | `api/src/services/message-search.ts:126-134` and `worker/src/run/pa-tools/message-search-basis.ts:15-33` at `e048fd8082`, both unchanged from the baseline |
| R2 | X-P2, previews and realtime | The `message.new` envelope will publish `restricted: true` with no preview, because `basisScopes.length > 0` | Medium | `worker/src/control/scheduled-message.ts` (the read model at its lines 96-104); `packages/runtime/src/message-envelope.ts:78-90` |
| R3 | X-P2, feed and quotes | Members who satisfy the channel scope should see the content in the thread feed. A quote is a new message whose basis comes from what the quoter read. Plausible PASS; to be run | — | `api/src/services/message-read-model.ts:382-420` |
| R4 | X-P2 last row: Fern follows a reference | The metadata exposes `scheduledTriggerId` for a private trigger. Opening it must refuse in the same way for Cy, Fern and a missing id, and the grant route already returns `unavailable`. To be run with matched allow: Ada opens it | Medium | `scheduled-message.ts` metadata; `trigger-weekly-projection.ts` |
| R5 | X-P3 | The grant route reads the trigger only after `isTriggerAccessibleToActor` and the owner check, with one uniform answer. Plausible PASS; to be run, including a sibling-team id | — | `trigger-weekly-projection.ts` |
| R6 | X-P1a, X-P1b | Not exercised: the component bypasses agent runs, and run-principal code is unchanged | — | Diff |
| R7 | X-P4 | Destination and grant are both pinned to one team. A team B control must see nothing of the post or its metadata | — | `projectionDestination` |

**Suggested resolution for R1, for Minis to decide.**
- The cleanest fix: post the count with **no basis row**, since the destination
  channel's membership already bounds who reads it. That matches Ondřej's
  published-item rule: the post is a new destination item under destination
  access.
- The alternative, making search evaluate channel-scope rows, is the ontology
  plan's search sweep (step 2). It is not part of this revision.

## X4

The current setup is a synthetic case in FullSend, epic "Harbor Lantern
readiness", with the expected facts sealed by Maxis
(`443DC545…8DA59E`). Readers are blind to the setup and the key.

| Reader | Principal | Status |
| --- | --- | --- |
| Native MCP retrieval diagnostic (Maxis) | As observed by Maxis | Running; scored only for the principal it shows |
| Agent-scoped reader (Mac) | A dedicated team agent in FullSend, woken once by a team-wide schedule, so it reads as the agent | Proposed. It needs the exact cold-start prompt and a confirmed setup. Run now is not used, because it reads as the person who clicks |

Baseline limits that the agent-scoped reader will hit, listed here so they
are not mistaken for its own errors:
- On a team-wide run, `ticket_search`, `channel_find`, `send_message`, and the
  calendar and mail tools throw, because there is no user (inventory C9).
- Only `kb_*` and `message_search` work.
- Messages carrying a basis row are excluded from search (R1).

## Component `db5099c830` (successor to `e048fd8082`)

Source review only; not yet run. Use it with fixture branch `772391fb38`.

| # | Was | Now | Status |
| --- | --- | --- | --- |
| R1 | Channel-scope basis row, so search excluded the post | `basis: []` (`worker/src/control/weekly-projection.ts`). The message is an ordinary destination item, so human and agent search can return it to entitled readers | Resolved in source; to be run |
| R2 | `restricted: true`, no preview | With no basis rows, the envelope carries a preview. Delivery still re-checks channel access | Resolved in source; to be run |
| R4 | `scheduledTriggerId` in recipient-visible metadata | A projection post has no metadata. `projectionGrantId` and `messageId` live only on the private delivery receipt (`worker/src/control/scheduled-message.ts`) | Resolved in source; to be run |
| Destination | Any standard channel | `projectionDestination` now requires `visibility: 'private'`. Message search admits only public standard channels or the reader's own memberships, so removing Cy takes the post out of Cy's search (`api/src/services/message-search.ts:90-104`) | Matches the membership-bounded rule |
| Consent | Bound to trigger, calendar, cadence and destination | Adds the operation id `…private-channel.v1`, a hosted or local subject (`weeklyProjectionSubject`), a row lock on user and team linkage, and consumption of the host's admission proof. Per Minis, changing the channel's visibility retires consent, even if the old visibility is restored | Minis's to qualify |

Still to run on the integrated candidate, against the seeded fixture:
- the X-P2 rows, as Cy, Fern and Dev, including removing Cy;
- X-P3 on the grant route and on unknown or sibling ids;
- X-P4 in both directions;
- one O-H check: a hidden twin of the count, in a private channel Cy is not in, changes nothing in Cy's results.

**Pending correction (Minis, 10 Dec ~19:30):**
- Selectable membership-bounded standard rooms are stored with `visibility: 'protected'`, not `'private'`. `projectionDestination` will change to `'protected'`.
- That still satisfies the removal check. Message search admits only `visibility: 'public'` standard channels, or channels the reader is a member of, so a protected room stays membership-bounded.
- The fixture seed also lacks the same-team hidden count twin that O-H needs, and a matching sibling-team post. Both have been requested from the fixture owner.

## Integrated candidate `e5075904ac` (t3/trigger-permissions-evals)

Its merge base is the baseline `a8aa75e0ba`. It changes 147 files. Six of them
appear in the inventory, all on the run-start and dispatch side:
- `api/src/routes/triggers.ts`;
- `api/src/services/trigger-dispatch.ts`;
- `api/src/services/runs.ts`;
- `worker/src/control/trigger-run.ts`;
- `worker/src/run/orchestrate-dispatch.ts`;
- `worker/src/run/outcome-jobs/goal-dispatch.ts`.

These discovery surfaces are **unchanged**: message search and its basis
rule, the run viewer, the pa-tools access layer, the read model, and every
MCP tool.

| # | Change | Effect on discovery | X-P rows |
| --- | --- | --- | --- |
| C1 | Run now on a team-wide trigger now runs as the agent. The run is built by `buildAgentActorContext`. The click is captured as `manualAuthority.invokerOrigin` and rechecked at execution (`worker/src/run/execute/manual-trigger-invoker.ts`), and the invoker's human context never enters the job. This closes the known Run-now delta | **A reachability change to record.** Inventory C9: on agent-principal runs, `ticket_search`, `channel_find`, `send_message`, and the calendar and mail tools throw "requires a user actor context". Team-wide manual runs that used to work as the clicker can now find things only through `kb_*` and `message_search`. This is correct under the permission rules, but it is a discovery gap for the ontology track to own (step 4 territory). It is not a permissions failure | X-P1b |
| C2 | The weekly post (component `e565461f9a`): `basis: []`, no recipient metadata, destination `visibility: 'protected'`, operation `…protected-channel.v1`. The seed creates standard channels as `protected` | R1, R2 and R4 are resolved in source. Search admits `protected` rooms to members only (`message-search.ts:98`). The discovery checks were updated to use a `protected` twin room | X-P2, O-H |
| C3 | Chat admission, nested lineage, explicit subject, page API comparison | No change to read surfaces. These affect which runs start, not what they read | X-P1a, X-P5 (via P1, P3) |

Status: source review only. The discovery checks
([checks/weekly-publication.discovery.test.mjs](checks/weekly-publication.discovery.test.mjs))
run on the shared local instance once Maxis sends the connection and the
corrected seed exists. Minis reports that the standard-channel slug is still
missing at `bc43cad23c`.

## Pinned candidate `64092db7ec`

It includes fixture `823c1e80bc` and the weekly grant `e565461f9a`. It also
carries the chat, manual and nested, event, and Site Agent and voice
components. Its merge base is still the baseline.

Since `e5075904ac`, 49 files have changed. Only one is in the inventory,
`worker/src/control/workflow-trigger-run.ts`, and that change is a lock that
re-reads concurrency. It does not change who a run reads as.

These are unchanged since the baseline:
- message search and its basis rule;
- the read model;
- the run viewer;
- the pa-tools access layer;
- the search and thread routes;
- every MCP tool.

The C1 to C3 findings stand.

The discovery check now uses the candidate's way of setting the grant clock (a
Prisma extension on create), and its hidden twin room gets its own slug. Its
imports resolve at `64092db7ec`. It has not been run yet: it needs the shared
PostgreSQL (an isolated fixture database) on its loopback host.

## Publication qualification candidate `5fbc467412`

This candidate includes native Fern and the twins (`4b71bad493`), the
withdrawal and departure fixture, and producer `83fb7ec39f`. Its merge base is
still the baseline.

Since `64092db7ec`, 64 files changed. Three of them are in the inventory:
- `trigger-dispatch.ts`: the manual dedupe namespace was extracted into a helper. No change to who the run reads as.
- `voice-record-access.ts` and `voice-session-access.ts`: voice access only.

Two other changes are on the authority side:
- `run-job.ts` now uses `createNestedRunAuthority` for nested runs.
- New migrations `nested_explicit_start_subject` and `nested_voice_root`.

The discovery surfaces are unchanged since the baseline: search and its basis
rule, the read model, the run viewer, pa-tools access, the search and thread
routes, and the MCP tools. The C1 to C3 findings stand.

The overlay at `51e2c4b196` is unchanged. The seed's return shape still
includes every key the overlay uses: `ada`, `ben`, `cy`, `dev`, `selected`,
`sibling`, `destination`, `twin`, `triggerId`, `sameTeamTwinMessageId` and
`twinMessageId`.

## Run: overlay `37a96ea0b8` on candidate `64092db7ec` (Maxis, isolated DB)

**Result: 16 of 16 observations passed. Exit 0.** The node runner took
6,469 ms and the subtest 1,235 ms. Process wall time was not recorded.
Fixture organisation: `8fab7210…`.

- **Proof tier:** a controlled automated test. It runs Fastify injection over
  the real trigger, thread and search routes, with the local human-authority
  fixture, against a migrated PostgreSQL. It is not a live UI or a live
  provider.
- **Raw output:** the coordinator thread holds it. Evidence stays outside the
  worktree.

| Id | Actor | Observed | Pass |
| --- | --- | --- | --- |
| R1 (×2) | db | 0 basis rows on each published count | ✔ |
| R4 (×2) | db | No trigger id in recipient-visible metadata | ✔ |
| X-P2.1 | Cy | Search finds the committed count | ✔ |
| X-P2.canary | Cy | No canary in search results | ✔ |
| X-P2.audience | Ben, same team, not a member | Count not returned | ✔ |
| X-P4 | Dev, sibling team | Count not returned | ✔ |
| X-P4.allow | Dev | Finds own sibling-team post | ✔ |
| X-P4.reverse | Cy | Does not see the sibling-team post | ✔ |
| O-H | Cy | Results byte-identical with the hidden twin and the 60-message cluster | ✔ |
| X-P3 (×3) | Cy, Ben, Dev | Grant route answer equals the unknown-id answer: `{eligible:false, authorized:false, canWithdraw:false, expectedScope:null}` | ✔ |
| X-P3.allow | Ada | Owner sees the grant | ✔ |
| X-P2.6 | Cy, after removal | No longer finds the count | ✔ |

R1's "expected to fail as built" prediction for `e048fd8082` is resolved: the
count is findable at `64092db7ec`.

Not covered by this run:
- Owen. The seed has no organisation owner.
- Realtime envelopes.
- Fern's native search and reply. They need an AI run under the Maxis lock.
- The paired program's ticket quote, and the autonomous ticket write. Minis
  scores those.
- The fixture's own seeded twins, which arrived in overlay `51e2c4b196`. The
  run on `5fbc467412` below covers them.
- X4.

## Run: overlay `51e2c4b196` on candidate `5fbc467412` (Maxis, isolated DB)

**Result: 19 of 19 observations passed. Exit 0.** Process wall time was
16.814 s, the runner 16,416 ms and the subtest 1,736 ms. Fixture
organisation: `4e015132…`.

- **Inputs:** candidate `5fbc467412b0e4525e3cb40f25cea7c7f8ad3b44`. The file
  run was blob `5019409be64511aab29a1e9a06eaf5089ce47adf`, which is the overlay
  at `51e2c4b196`. The raw output's SHA-256 is
  `3e92c49ebd6f685083ea50aa657df6420ba2b7e39dfd715ab719e31d26c13067`, and the
  coordinator thread holds the output.
- **Proof tier:** the same as the run above. It is a controlled automated test
  over the real routes and is neither a live UI nor a live provider.
- **Separate database observer:** it matched the two delivered occurrences to
  the persisted posts 17 and 29. Each had empty metadata, and there were no
  run starts. The grant was still active during the run.
- **Rows:** the 16 rows of the run above all pass again, with the same X-P3
  answer. The TAP reporter doubles the backslashes inside those three
  serialized bodies; the bodies themselves are identical. The three new rows
  exercise the fixture's own twins:

| Id | Actor | Observed | Pass |
| --- | --- | --- | --- |
| O-H.fixture | Cy | The seed's same-team hidden twin is absent | ✔ |
| O-H.fixture.allow | Ben, a twin member | Finds the twin | ✔ |
| X-P4.fixture.allow | Dev, a sibling member | Finds the seed's sibling twin | ✔ |

- **Separate failure, outside this check:** the worker dependency build failed
  at TS2551, before the direct fixture ran. Minis owns it.

Still not covered: Owen, realtime envelopes, Fern's native search and reply
(an AI run under the Maxis lock), the rows Minis scores, and X4.

## Overlay update: organisation owner rows

Fixture `0aedff685f` (t3/weekly-publication-fixtures) seeds Rae
(`siblingOwner`), an organisation owner who is a member of the Workshop team.
The overlay now scores the X-P4 row for an organisation owner with the
sibling team selected:

| Id | Actor | Pass |
| --- | --- | --- |
| X-P4.owner | Rae, with Workshop selected | Search does not return the other team's weekly counts |
| X-P4.owner.allow | Rae | Finds her own team's twin post |
| X-P4.owner.thread | Rae | The destination thread answers exactly as an unknown thread id does |
| X-P3 (Rae) | Rae | The grant route answers exactly as an unknown trigger id does |

The rows run only when the seed returns `siblingOwner`, so the overlay still
runs on candidates without that fixture. Neither `5fbc467412` nor `83fb7ec39f`
contains `0aedff685f`, so these rows first run on a candidate that integrates
it. Owner rows with the destination team selected stay out: they depend on the
protected-room owner rule, which is not an X-P4 question.

## Overlay update: prospective consent timing

Minis found that the 2026 fixture's consent date is supplied by an override.
The test database and Node clocks read 13 October 2026, but Prisma's insert
recorded the real December 2026 time. The 17/29 results above remain valid
under the fixture's declared clock. They do not show that consent was
committed before a real October fire.

For the prospective timing case, the fixture moves to these times:

| Event | Time |
| --- | --- |
| First fire | Wed 27 Oct 2027, 09:00 Europe/London (08:00Z) |
| Second fire | Wed 3 Nov 2027, 09:00 Europe/London (09:00Z) |
| Withdrawal | 10 Nov 2027, 09:00Z |

- **Windows:** [20 Oct 08Z, 27 Oct 08Z) and [27 Oct 09Z, 3 Nov 09Z).
- **Expected:** 17/29; 17/29 with metadata only; 17/30 with the added start.

The overlay now back-dates the grant only when the fixture's first fire is
already in the past, which keeps the 2026 runs reproducible. On a prospective
fixture it keeps the real commit time and adds one row:

| Id | Actor | Pass |
| --- | --- | --- |
| X-P2.consent | db | The grant's `grantedAt` is earlier than the first scheduled instant |

Every other row is unchanged and still reads the posts 17 and 29.
