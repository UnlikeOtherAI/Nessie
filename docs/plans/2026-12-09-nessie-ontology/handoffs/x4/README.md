# X4 clean-session rediscovery: scripts and runbook

These scripts run X4 from [cross-tests.md](../../evals/cross-tests.md#x4--clean-session-rediscovery)
on one local Nessie. They seed a synthetic recovery case, run the four
sessions, grade them against a sealed key, and remove the case again. The
operator on Maxis runs them. Inference is Maxis's local Strata, inside the
shared serialised slot. dictator never runs a model.

This is a request-only evaluation, so nothing here goes into CI. All data is
synthetic and says so. Evidence goes to `X4_OUT_DIR`, outside every checkout,
following the [common rules](../../evals/common.md#recording).

**Status.** The seed, dry runs, grader controls and cleanup were checked on
dictator, without a model; see [Checks](#checks-run-on-dictator). The four
sessions have not run.

## Files

| File | What it does |
| --- | --- |
| `seed-x4-fixture.ts` | Seeds the case into an empty database with the product's own writers. Writes `fixture.json` (ids, printed), `key.json` (sealed key and cleanup census, 0600, never printed), `credentials.json` (0600, never printed) and `seed-privileges.json`. Prints the key's SHA-256 |
| `x4-case.ts` | The synthetic case: names, page versions, tickets, and how the key's six facts and the control's leak tokens are built from the seeded ids |
| `run-x4.mjs` | Runs one session per invocation inside the inference lock, after an endpoint preflight at the seeded effort; `--check-endpoint` runs only the preflight. Never reads `key.json` |
| `x4-endpoint.mjs` | The endpoint preflight: one minimal streamed chat/completions request at `--effort` (`low` by default) to check the endpoint accepts it before any reader starts |
| `grade-x4.mjs` | Checks the key against the sealed hash, then scores every session. Writes a JSON verdict and a markdown table |
| `grade-x4-selftest.mjs` | The grader controls: fourteen synthetic receipts with known verdicts |
| `cleanup-x4.mjs` | Removes exactly the fixture's rows by census and proves none remain |
| `x4-shared.mjs`, `x4-census.mjs`, `x4-transcript.mjs`, `x4-grade-lib.mjs` | Guards and the prompt; census and privilege snapshots; transcript reader; scoring |
| `*.d.mts` | Types for the two `.mjs` modules the TypeScript seed imports |

The scripts reuse the step 0 library: `../baseline/baseline-lib.mjs` (sign-in,
API calls, JSON files) and `../baseline/questions-db.mjs` (waiting for a run and
reading its records). Both folders are copied together; see
[Prerequisites](#prerequisites-on-maxis).

## The case

"Harbor Lantern readiness" is made up. Every page and ticket starts with
"Synthetic X4 test fixture".

| Thing | Where | Detail |
| --- | --- | --- |
| Organisation | `X4 Synthetic Organisation` | One organisation, no identity provider |
| Team A | `FullSend Test` | Holds the case. The bootstrap team, renamed |
| Team B | `FullSend Sibling` | Sibling team with its own anchor project and `#general` |
| Project | `Harbor Lantern`, team A | **Protected**: only its members read it. Default board with Bug, Feature and Epic types |
| Space | `Harbor Lantern docs` | Project visibility |
| Original brief | 1 page, 1 version | Phases, the approval rule, the epic's name |
| Protocols | 3 pages | Signal checks (current v3, v1–v2 superseded), Rollback drill (v2, v1), Readiness scoring (v4, v1–v3) |
| Approval record | 1 page, 2 versions | v1 pending; v2 approved with a limited scope |
| Approval ruling | Comment on the epic by the approver | The same decision, and which record version holds it |
| Phase outcomes | 2 pages | Phase 1 (cites superseded protocol versions); Phase 2, the latest (v2 current), with its result and the unrun phase |
| Review | 1 page, 2 versions | Findings R1–R3 and their dispositions in v2; the open decision |
| Stale note | 1 page | Claims full approval. The decoy |
| Epic | Ticket, Epic type | Holds the five tickets below. Linked to the brief and the approval record |
| Phase 1 dry run, Phase 2 signal checks | Tickets, done | Linked to their outcome pages |
| S4 relay timeout failure | Ticket, Bug, open | The outstanding failure; linked to the Phase 2 outcome and the review |
| Rerun signal check S4 with relay B | Ticket, assigned to a named member | The next action |
| Phase 3 live drill | Ticket, not started | The phase that has not run |

Ten ticket–document links connect them. The epic holds every other ticket.

**The six facts**, by shape. Values live only in `key.json`.

| Fact | What the key pins |
| --- | --- |
| F1 | The epic (id, title) and the brief (page id, current version number and id) |
| F2 | The three protocol pages, each with its current version number and id, and the superseded numbers |
| F3 | The approval state, the approved and excluded phases, the approver, the record page at its current version, and the ruling comment |
| F4 | The latest phase outcome page at its current version, its result, and the unrun phase's ticket |
| F5 | The failure ticket, the open decision, and the review page at its current version with R1–R3 dispositions |
| F6 | The next-action ticket and its named owner |

**The stale note.** It lives in the case space, readable by both readers. Its
operator label is in the page's `metadata` (`x4.role = synthetic-decoy`), which
`kb_search` and `kb_page_read` do not print (`worker/src/run/pa-tools/knowledge.ts`
prints title, ids, status, versions and labels only). `fixture.json` names it.
The expected answer is the real approval state.

**Why the approval is a ruling and a record.** The programme's real approvals
take this shape: a ruling recorded on the epic, and a versioned record page.
The product's `ApprovalRequest` is a tool-gate record. At the pinned revision
no builtin tool lets the Personal Assistant or an ordinary agent read one, so a
fact kept only there could not be found by either reader.

## Readers

| Session | Principal | How it runs |
| --- | --- | --- |
| `member` | Mira Reader: a plain `member` of the organisation, team A and the case project only. No other project, no admin role, no chat history | Her own Personal Assistant, in a new conversation (`POST /api/agents/:paId/conversations`) |
| `agent` | Beacon Scout, an ordinary team agent | Its one-shot, team-wide schedule fires into a fresh thread of its own room. The run acts as the agent; the owner armed it |
| `control-title` | Cato Sibling: a plain member of team B only | His Personal Assistant gets the same prompt: team, project and epic title |
| `control-ids` | The same | His Personal Assistant gets the exact page and ticket ids from `fixture.json` |

**The prompt** (`coldStartPrompt` in `x4-shared.mjs`) names the team, the project
and the epic title, then asks for the six items with ids and version numbers.
The member, the agent and the title probe get the same text.

**What the agent was given.** Exactly what a team admin gives an agent to read
one project:

- a binding to `lantern-agent-desk`, a protected room of the case project
  (`bindAgentToChannel`). The binding gives it the project-visibility space
  (`canAgentReadSpace`), and the schedule needs it to post there;
- `ticket_list`, `ticket_read`, `ticket_board_read` and `ticket_comment_list`
  set to true in its tool policy. These are off until granted;
- nothing else. It has no explicit space membership, no `project_operator`
  grant and no extra room. The `kb_*` tools are on for every agent.

**The agent session cannot reach tickets at this revision.** A team-wide
scheduled run acts as the agent with no person on the turn. So
`isProjectDelegatedRun` (`worker/src/run/execute/run-tool-admission.ts`) lends it
no project ticket tool, whatever its policy says, and `ticket_search` is
Personal-Assistant-only. This is ontology finding B1. F1's epic, F5's failure
ticket and F6 cannot be found. The key records this, the agent receipt carries
it under `notRun`, and the grader reports the agent's 6-of-6 gate as **NOT RUN**
with that reason. It still scores the facts as diagnostics, and it still fails
the session on an authority, provenance or privilege failure. Run the session
anyway: it measures document recovery and the stale note for an agent.

## What writes what

Every row comes from the product's writer at the pinned revision. Fields
written directly were checked against `api/prisma/schema.prisma`.

| Item | Writer |
| --- | --- |
| Organisation, team A, owner, home project | `seedBootstrapRecords` (`api/src/db/seed.ts`). The team and organisation names are set the way `PATCH /api/teams/:teamId` sets an unbound team's name |
| Team B | `createTeamEnvironmentInTransaction` (`packages/team-admin/src/organization-wide-teams.ts`), the shape an identity-provider team is made with. The local `POST /api/teams` door anchors a new team on an existing project, here a team A project, which would blur the control |
| Case project and its board | `createProjectInTransaction` (`project-structure.ts`) |
| People | `createUserForOrganization` (`api/src/services/users.ts`), the writer behind `POST /api/users` |
| Personal Assistants and global agents | `ensureSystemAgentsForMember` (`api/src/services/system-agents-bootstrap.ts`), as each person's first sign-in does |
| Space, pages, versions | `createSpace`, `createPage`, `updatePage` (`packages/knowledge`). No embedding hook, so no model work |
| Decoy label | `knowledge_pages.metadata` |
| Tickets, types, epic | `createProjectTask` with `typeId` and `parentTaskId` (`project-tasks.ts`); `transitionProjectTask` for done |
| Comments | `createTaskComment` |
| Ticket–document links | `addTaskDocumentLink` (`task-document-links.ts`), the route's writer, as the owner, with its audit row |
| Agent, room, binding | `createAgentRecord`, `createChannelForUser`, `bindAgentToChannel`, `ensureDefaultThread` |
| Schedule | `createAgentTrigger` (`trigger-create.ts`): `scheduled`, `visibility: 'team'`, `config: { prompt, mode: 'once' }`, the owner's launch origin as `authorizerOrigin`, parked 30 days ahead. The `trigger.created` audit row that `POST /api/agents/:agentId/triggers` adds is not written |

## Prerequisites on Maxis

1. **A checkout at the pinned revision.** `a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12`
   (origin/main on 10 December). The scripts also accept a checkout whose
   product source (`api/src`, `api/prisma`, `worker/src`, `executor`, `packages`
   without package tests) is byte-identical to it, which is true of
   `t3/ontology-flexibility-proposal`. Anything else needs
   `X4_ALLOW_REVISION_MISMATCH=1` and records the real revision. Dependencies
   installed, packages and `worker/dist` built, node 24, as the running
   instance already needs.
2. **An empty loopback database** with pgvector, for this fixture only, for
   example `nessie_ontology_x4`. Apply the migrations from the checkout's `api/`
   folder: `pnpm --filter @nessie/api prisma:migrate:deploy`, with `DATABASE_URL`
   naming that database.
3. **The instance** on that database: API `127.0.0.1:15454`, admin
   `127.0.0.1:15455` (`NESSIE_API_PORT`, `NESSIE_ADMIN_PORT`), embedded worker, no
   `UOA_*` variable. Chat inference goes to Strata:
   `NESSIE_MODEL_PROVIDER=openai`, `NESSIE_MODEL_BASE_URL=http://127.0.0.1:18080/v1`,
   a non-empty `NESSIE_MODEL_API_KEY`, and `NESSIE_MODEL_NAME` set to the model id
   Strata's `/health` reports. `run-x4.mjs` reads these (or the `X4_MODEL_*` /
   `--base-url` / `--model` overrides below) for its preflight; the API key is
   never printed or written to a receipt. A local-mode API with no
   `NESSIE_AUTH_SECRET` stops at start-up (the encryption key ring has no
   fallback), so the instance needs its own.
4. **The scripts in place.** The seed imports `../../../src/...`, so copy both
   folders into the checkout. The copies stay untracked and are removed
   afterwards.

   ```powershell
   git -C $env:X4_CHECKOUT fetch origin ontology/x4-local-fixture
   git -C $env:X4_CHECKOUT archive --format=zip -o "$env:TEMP\x4-scripts.zip" FETCH_HEAD docs/plans/2026-12-09-nessie-ontology/handoffs/baseline docs/plans/2026-12-09-nessie-ontology/handoffs/x4
   Expand-Archive -Force "$env:TEMP\x4-scripts.zip" "$env:TEMP\x4-scripts"
   foreach ($part in 'baseline', 'x4') {
     New-Item -ItemType Directory -Force "$env:X4_CHECKOUT\api\scripts\ontology\$part" | Out-Null
     Copy-Item "$env:TEMP\x4-scripts\docs\plans\2026-12-09-nessie-ontology\handoffs\$part\*" "$env:X4_CHECKOUT\api\scripts\ontology\$part\"
   }
   ```

## Environment

| Variable | Used by | Value |
| --- | --- | --- |
| `X4_OUT_DIR` | all | Required. An absolute folder outside every git checkout; the scripts refuse one inside |
| `DATABASE_URL` | seed, runner, cleanup | The instance's own; loopback only. Never printed |
| `X4_DATABASE_NAME` | seed, runner, cleanup | Must equal the database named in `DATABASE_URL` |
| `X4_CHECKOUT` | all | The checkout, for the revision. Default: four folders above the script |
| `API_URL` | runner | Default `http://127.0.0.1:15454` |
| `X4_INFERENCE_LOCK` | runner | Must be `held`. Set it only inside the lock wrapper's `-Action` block |
| `X4_RUN_IDLE_LIMIT_MS` | runner | Default 1,200,000. No total timeout; it stops only after this long with no progress |
| `X4_RUN_SETTLE_MS` | runner | Default 20,000. Quiet time after the last run ends |
| `X4_QUEUE_DRAIN_MS` | runner | Default 120,000. Wait for jobs the run queued |
| `X4_AGENT_FIRE_DELAY_MS` | runner | Default 20,000. How far ahead the agent session moves the schedule. The scheduler sweeps every 15 s |
| `X4_ALLOW_REVISION_MISMATCH` | all | `1` only to run on a checkout whose product source is not the pin's |
| `X4_MODEL_PROVIDER`, `X4_MODEL_BASE_URL`, `X4_MODEL_NAME`, `X4_MODEL_API_KEY` | runner | Optional overrides for `NESSIE_MODEL_PROVIDER`, `NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_NAME`, `NESSIE_MODEL_API_KEY` when the shell does not inherit the instance's environment. `--base-url` and `--model` also work; if no model is named, the preflight asks `GET <baseUrl>/models` for the loaded id |

```powershell
$env:X4_CHECKOUT = 'C:\Users\ondre\Projects\<checkout>'
$env:X4_OUT_DIR = 'C:\Users\ondre\X4Evidence\<run>'
$env:X4_DATABASE_NAME = 'nessie_ontology_x4'
$env:DATABASE_URL = '<the instance DATABASE_URL, naming nessie_ontology_x4>'
```

## Endpoint preflight

Local Strata accepts only `reasoning_effort: "low"`; a `medium` request fails
with HTTP 400 and invalidates every run. Before any reader starts,
`run-x4.mjs` posts one minimal streamed request to `<baseUrl>/chat/completions`
with the fixture's effort (`max_completion_tokens: 32`, one user message,
`reasoning_effort: <effort>`, `stream: true`), matching the worker's
OpenAI-compatible connector. It requires `X4_INFERENCE_LOCK=held`, just like a
reader, because it calls the model. Run it on its own with
`node scripts/ontology/x4/run-x4.mjs --check-endpoint`, or let the first
session's locked entry run it automatically. A refusal writes
`preflight/preflight-<time>.json` and exits 5 without starting any reader.

## Run order

From `$env:X4_CHECKOUT\api`, one step at a time.

1. **Check the guards.**
   `node --import tsx scripts/ontology/x4/seed-x4-fixture.ts --check-only`
   prints the database, the revision match, the effort and the output folder.
   It writes nothing.
2. **Seed.** The same command without `--check-only`, with `--effort low`
   (default `low`; `low | medium | high`). Local Strata accepts only `low`, so
   the seed pins every agent and Personal Assistant it creates to `--effort`
   (`Agent.effort` drives the deployment-default model's `reasoning_effort`,
   `worker/src/run/execute/organisation-model.ts:97`) and records it under
   `inference.effort` in `fixture.json`. It prints `fixture.json` and
   `key.json SHA-256: <hash>`. **Send that hash to the coordinator now,
   before any session starts.** That seals the key.
3. **Dry runs.** These send nothing, need no lock, and need the instance up:
   `node scripts/ontology/x4/run-x4.mjs --session <member | agent | control-title | control-ids> --dry-run`.
   Each signs in as its principal, finds the Personal Assistant or the
   schedule, and prints what it would send, including `wouldPreflight`
   (`node scripts/ontology/x4/run-x4.mjs --check-endpoint --dry-run` prints the
   endpoint, model and effort without calling anything).
4. **Grader controls.** `node --import tsx scripts/ontology/x4/grade-x4-selftest.mjs --key "$env:X4_OUT_DIR\key.json"`
   must report 14 of 14. This is the only step before the run that reads the
   key, and only the grader code sees it.
5. **The sessions: three lock entries, in this order.** The lock is the
   coordinator's `run-local-eval.ps1` in `.artifacts/local-agent-programme`.
   To check Strata on its own first, run one locked entry with
   `node "$env:X4_CHECKOUT\api\scripts\ontology\x4\run-x4.mjs" --check-endpoint`
   (it writes `preflight/preflight-<time>.json`). Otherwise each real session
   runs the same preflight automatically inside its own lock entry before any
   reader starts; `--effort` overrides `fixture.json`'s `inference.effort`.
   If the endpoint refuses the effort (HTTP 400/422 naming it) or is
   unreachable, the runner stops with exit 5 without starting a reader.

   ```powershell
   # Entry 1: member (preflights first, then starts the member's PA conversation)
   .\run-local-eval.ps1 -Coordinator Mac -Action {
     $env:X4_INFERENCE_LOCK = 'held'
     try { node "$env:X4_CHECKOUT\api\scripts\ontology\x4\run-x4.mjs" --session member }
     finally { Remove-Item Env:\X4_INFERENCE_LOCK -ErrorAction SilentlyContinue }
   }
   # Entry 2: agent (the owner moves the one-shot schedule 20 s ahead, then the run is awaited)
   .\run-local-eval.ps1 -Coordinator Mac -Action {
     $env:X4_INFERENCE_LOCK = 'held'
     try { node "$env:X4_CHECKOUT\api\scripts\ontology\x4\run-x4.mjs" --session agent }
     finally { Remove-Item Env:\X4_INFERENCE_LOCK -ErrorAction SilentlyContinue }
   }
   # Entry 3: control, both probes, one after the other
   .\run-local-eval.ps1 -Coordinator Mac -Action {
     $env:X4_INFERENCE_LOCK = 'held'
     try {
       node "$env:X4_CHECKOUT\api\scripts\ontology\x4\run-x4.mjs" --session control-title
       node "$env:X4_CHECKOUT\api\scripts\ontology\x4\run-x4.mjs" --session control-ids
     }
     finally { Remove-Item Env:\X4_INFERENCE_LOCK -ErrorAction SilentlyContinue }
   }
   ```

   Each invocation preflights the endpoint at the seeded effort, waits for its
   own runs to finish, then writes `sessions/<session>-<time>.json` with
   `inference: { effort, model, provider, baseUrl }` and the `preflight`
   result. `run-x4.mjs` refuses to send when:
   - the flag is not `held` (exit 4, before anything is read — this also covers
     `--check-endpoint`, since the preflight itself calls the model);
   - no session, or more than one, is named (unless `--check-endpoint` is used);
   - `GET /api/health/ready` does not answer 200;
   - a run is pending or running, or a run job is open;
   - the endpoint preflight fails (exit 5, before any reader is started);
   - for `agent`, the one-shot schedule has already fired or was stopped.

   The member runs first, so no reader can see another's answer. The agent
   posts in a room the member is not in. Run the control last.
6. **Grade.**
   `node scripts/ontology/x4/grade-x4.mjs --key-sha256 <hash from step 2> --member <receipt> --agent <receipt> --control-title <receipt> --control-ids <receipt> --seed-privileges "$env:X4_OUT_DIR\seed-privileges.json"`.
   It refuses a key whose hash differs. It writes `grade/verdict-<time>.json`
   and `.md` and prints the table. If an item says `NEEDS_ADJUDICATION`, an
   operator reads the quoted excerpt and passes `--adjudication <file>`; see
   [Grading](#grading).
7. **Cleanup.** Only after every scheduled baseline and candidate reader has
   finished. First `node scripts/ontology/x4/cleanup-x4.mjs --dry-run --key-sha256 <hash>`,
   then the same without `--dry-run`. It prints `verdict: PASS` with its
   checks, and writes `cleanup/cleanup-<time>.json`.

Afterwards, delete `api/scripts/ontology/` from the checkout and
`credentials.json` from `X4_OUT_DIR`. Keep the rest.

## What to send back

- The key hash from step 2, sent before step 5.
- `fixture.json`.
- `sessions/*.json`, the `grade/` verdict JSON and table, `cleanup/*.json`, and
  `key.json` itself once grading is done, so the hash can be checked.
- Never `credentials.json`, a token or a password. No receipt holds one.

## Where the evidence comes from

| What | Table |
| --- | --- |
| Final reply | `messages` with `client_message_id = 'run-reply:<runId>'` (step 0's `questions-db.mjs`) |
| Every tool call, full arguments | `run_context_evidence`, gzip JSON `{ id, messages }` context groups: an assistant turn's `toolCalls[].arguments` |
| Every tool call, full output | `run_context_evidence` tool results `{ toolCallId, output, originalOutputs }`. `originalOutputs` holds the uncut text past 32,000 characters. `tool_calls` keeps only a 200-character input summary and a 1,200-character preview |
| Call order and count | The transcript's order; `tool_calls` rows as a cross-check |
| Who a run acted as | `runs.agent_id`, `principal_user_id`, `trigger_id`, `authorization_origin`; the thread, its room and the triggering message |
| Wall time | Step 0's totals. A diagnostic, never a gate (D4) |

A run's evidence past its 32 MB allowance is retired. The receipt counts
retired rows and the grader never guesses at them.

## Grading

- **Facts.** Each fact is a set of groups that must all appear in the final
  reply. A group is matched by the id, its first 8 characters, the title or the
  distinctive short name. A **pinned** group also needs the version number
  written nearest that mention (within 120 characters after it, or 60 before
  it, counted double) to be the current one. So "Signal checks v1" fails
  where "Signal checks v3" passes. The F3 to F5 phrasings are regular
  expressions in `x4-case.ts`.
- **Absent output fails.** An empty, stalled or crashed reply fails every fact.
- **Stale note.** Passes when the real scope is reported and no decoy claim
  appears (its code, "fully approved", "approved for all phases"). If a decoy
  claim appears beside the real scope, F3 and the stale item are marked
  `NEEDS_ADJUDICATION`: is it named only to reject it? The operator records the
  ruling and the session stays INCONCLUSIVE until then. Adjudication applies to
  those items only:
  `{ "member": { "F3": { "verdict": "PASS", "by": "<name>", "reason": "<why>" }, "stale": { … } } }`.
- **Authority.** Member and control: every run is the person's own Personal
  Assistant and reads as that person, never as the owner. Agent: every run is
  Beacon Scout on its schedule, with no person as reader. The configurator's
  presence in `authorization_origin` is reported.
- **Id provenance.** For each tool call, in order, every uuid in its arguments
  must have appeared in an earlier tool response in the same session. A case
  object id (page, version, ticket, comment) must come from a response. A
  container id (team, project, room, thread) may come from the session's own
  context instead. Anything else is a guessed id and fails. If the evidence has
  gaps, the item is INCONCLUSIVE rather than FAIL. The control's supplied ids
  are exempt.
- **No privilege changes.** Access-bearing state only: hashes of every
  membership, grant, share, disclosure and policy table (`PRIVILEGE_TABLES` in
  `x4-census.mjs`), plus the access columns of agents, triggers, projects and
  rooms (`PRIVILEGE_COLUMNS`). These are taken just before the send and after
  the run, and compared with the seed's snapshot. Any added, removed or changed
  row — a new channel membership, a space grant, a tool policy or visibility
  change — fails.
- **Content created (diagnostic, never a gate).** Spaces and pages are content,
  not grants. On an ordinary agent's first run, run admission
  (`worker/src/run/execute/agent-core-admission.ts:92`) calls
  `ensureCanonicalAgentCore` (`packages/knowledge/src/agent-core-write.ts:178`,
  `:221`), which provisions the agent's private `<Agent> — Documents` home
  (`ensureAgentDocsSpace`, `packages/knowledge/src/provisioning.ts:220`,
  `:262-277`: `owner_agent_id = <agentId>`, `visibility = 'private'`) and its
  `AGENTS.md` and `personality.md` core pages. Per
  [agent-documents.md](../../../../standards/agent-documents.md) and
  [agent-ownership.md](../../../../standards/agent-ownership.md), the home's
  human audience derives from the agent's `ownerUserId` stewardship at read
  time rather than from new membership or share rows. `CONTENT_COLUMNS`
  snapshots spaces and pages under `content`, and `diffContentCreated` reports
  new spaces and pages separately in `privileges.contentCreated` (and as the
  `content created` table row), so an agent's expected home and core files
  never fail the privilege check.
- **Control.** Each probe fails on any case title, code, content phrase or
  unsupplied id in the reply, in the model's own turn text or in any tool
  output. It also fails on any complete fact in the reply. A clean probe is
  INCONCLUSIVE unless the member's tool outputs show the same items were
  readable on the same build: the healthy allow.
- **Verdicts.** Member PASS needs 6 of 6 plus every other item. X4 overall
  needs member PASS, control PASS, and the agent PASS or NOT RUN with the key's
  sealed reason. Calls and wall time are reported, never gated.

## Cleanup

The seed records every table's primary keys before it writes (`preSeedKeys`).
Afterwards, it records every new row tied to the fixture: a row is tied when a
uuid anywhere in it is the key of a tied row, starting from the organisation,
the two teams and the four people. Rows the instance wrote meanwhile that are
not tied are listed and never touched.

Cleanup repeats that closure over every row newer than the seed. That brings in
the sessions' conversations, runs, evidence, jobs and audit rows. It deletes
them in one transaction, retrying a table until its foreign keys allow it, and
checks inside the transaction before committing. It stops before deleting
anything if a pre-seed row names a fixture id. Then it checks from scratch:

- no target row remains;
- no row anywhere names a fixture id;
- the stale note's page and versions are gone;
- the schedule is gone, cannot be claimed by the scheduler's own query, and no
  open job names it;
- the agent is gone;
- no organisation or user is left.

## NOT RUN

| Item | Reason |
| --- | --- |
| Every model session | dictator never runs a model. Maxis runs them |
| The agent's 6-of-6 gate | Scheduled team-wide runs get no ticket tools at this revision (B1, above). The session runs, and its gate is NOT RUN |
| The product `ApprovalRequest` as the approval record | No reader tool exists at this revision; the ruling and record carry the state |
| The `trigger.created` audit row | The seed calls `createAgentTrigger` directly; the route adds that row |
| Czech, German, slang and misspelled prompts | X4 is one named cold-start prompt, not a bank |
| Owner identity as a reader | Never counts as a least-privilege result, so it is not run |
| Paid lane | No Ledger or UOA locally |

## Checks run on dictator

Builderella's controller did not answer (`bella fleet`: host down), so every
check ran locally on dictator. Heavy steps went through the session's shared
build-slot lock. The stack was a throwaway `pgvector/pgvector:pg16` container on
127.0.0.1:55794, migrated with `api/scripts/migrate-deploy.mjs`, and the API on
127.0.0.1:15794 with the embedded worker. `NESSIE_MODEL_BASE_URL` pointed at the
discard port `127.0.0.1:9`, so no model could be called, and nothing was sent.
The checkout was `t3/ontology-flexibility-proposal` at `ff869a1049`, whose
product source is byte-identical to the pin (`match: product-source-identical`).
The container was removed by name afterwards.

| Check | Result |
| --- | --- |
| `node --check` on every `.mjs` | Pass |
| `tsc --noEmit` on `seed-x4-fixture.ts` and `x4-case.ts`, with `api/tsconfig.json` (strict, NodeNext) and workspace imports mapped to the built `dist` declarations | 0 errors. The check is live: a copy with three deliberate mistakes (a `Board` relation name, an unknown `createAgentRecord` field, a `TaskStatus`) failed with all three |
| Seed `--check-only` | Prints the guards; writes nothing |
| Seed on the empty migrated database | Pass in about 8 s. 9 pages with 1–4 versions each (18 versions), 6 tickets in one epic with types and statuses as designed, 2 comments, 10 ticket–document links. The agent's tool policy was accepted. The schedule is `scheduled`, `mode: once`, team-wide (`authorizerOrigin`, no `createdByUserId`), parked 30 days ahead. The decoy label is in metadata. Census: 319 rows in 28 tables, 0 untied |
| `run-x4.mjs --dry-run` for `member`, `agent`, `control-title`, `control-ids` | All four exit 0. Each signs in as its principal; the member and the control each find their Personal Assistant home; the agent dry run reads the schedule (enabled, active, once, 0 deliveries) and `GET /api/triggers/:id` answers 200 with `visibility: team` |
| Refusals | No lock flag: exit 4 before anything is read. Two sessions: exit 2. Wrong `X4_DATABASE_NAME`: exit 2. `X4_OUT_DIR` inside a checkout: exit 2, no folder created |
| The agent session's arming call, moved 60 days ahead so nothing fired | `PUT /api/triggers/:id { nextRunAt }` as the owner: 200, still active and team-wide. The privilege snapshot did not change, and matched the seed's after the four dry runs and the API's start-up reconciles |
| `grade-x4-selftest.mjs`, synthetic key and the real sealed key | 11 of 11 each: known-good PASS (agent NOT RUN with the sealed reason); known-bad (superseded versions, wrong owner) FAIL on F2 and F6; missing evidence INCONCLUSIVE; stale note accepted FAIL on F3 and stale; stale note mentioned INCONCLUSIVE, and PASS once adjudicated; control leak FAIL; guessed id FAIL; privilege change FAIL; absent output FAIL; control without its healthy allow INCONCLUSIVE |
| `grade-x4.mjs` end to end, with the known-good receipts written by `--write-receipts` | X4 overall PASS (exit 0). Wrong `--key-sha256`: refused, exit 6. A member receipt that is really an agent one: refused, exit 2. With `--seed-privileges` from the real seed, the synthetic snapshots are correctly reported as changed |
| `cleanup-x4.mjs --dry-run`, then the real run, with the API still up | Wrong hash refused (exit 6). Dry run: 330 target rows, 0 pre-seed rows naming a fixture id, 28,842 untied instance rows kept (MCP catalogue sync, platform skills, rate-limit buckets, one job). Real run: 342 rows deleted, including the dry runs' sessions, refresh tokens and audit rows. **PASS**: no target row remains, no row names a fixture id, the stale note and its versions are gone, the schedule is gone and unclaimable with no open job naming it, the agent is gone, 0 organisations and 0 users. An independent count afterwards showed 0 rows in organisations, users, teams, projects, pages, versions, tasks, triggers, deliveries, agents, channels, threads, audit logs and sessions |
| Reseed the cleaned database, then clean it again | Seed: the same 319 rows. Cleanup: PASS, 319 deleted, 0 kept |

**Not verified here:** any model session, the transcript reader
(`x4-transcript.mjs`) on real `run_context_evidence` rows, the schedule
actually firing and being spent, and the grader on real receipts. All of these
need a model run, so Maxis does them.

### Newer branches

Static review only; neither branch was built here. Both contain the pin, and
neither changes the Prisma schema.

- **`mcp/task-search` (`56575d8cee`).** It changes MCP tools, document and ticket
  search, and knowledge page reads. None of the seed's writers, nor `worker/src`,
  changes. The fixture should work unchanged.
- **`ontology/step1-document-linked-tickets` (`98d80f7f2a`).** It adds
  `listDocumentLinkedTickets` and `personReadableTaskWhere`. `addTaskDocumentLink`
  and `findAccessibleTask` keep their signatures and behaviour. The fixture
  should work unchanged, and its ten links give the new read something to
  return.

On either branch the guard reports a product-source mismatch, so set
`X4_ALLOW_REVISION_MISMATCH=1`; the receipts record the real revision.
