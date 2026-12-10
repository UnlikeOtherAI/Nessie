# Step 0 baseline: scripts and runbook

These scripts record the numbers that ontology step 0 asks for
([phases.md](../../phases.md#0--baseline-s)). They run against one local Nessie
at the baseline revision `a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12`:

- `/api/` reads to open the five screens in
  [F §4.5](../../research/f-extensibility-links-search-ui.md#45-requests-to-open-five-screens-counted-from-the-code);
- reads and server time for one message search and one Docs search;
- characters returned to an MCP client for discovery and two reads;
- for the three questions in
  [retrieval](../../retrieval.md#the-three-questions-before-and-after): tool
  calls, model requests, tokens and time to an answer, each from a cold
  conversation.

Another session runs the scripts on Maxis. Nothing here has been run yet: the
scripts were only syntax-checked and type-checked (see [Checks](#checks)). All
data is synthetic. Evidence goes to `BASELINE_OUT_DIR` outside every checkout,
following [common rules](../../evals/common.md#recording). This is a
request-only evaluation, so nothing here goes into CI.

## Files

| File | What it does |
| --- | --- |
| `seed-baseline-fixture.ts` | Seeds the fixture into an empty database with the baseline's own writers. Writes `fixture.json` (ids, printed) and `credentials.json` (mode 0600, never printed) |
| `ui-capture.mjs` | Counts `/api/` reads per screen. Takes the "Before" pictures of document Y's backlinks panel |
| `search-reads.mjs` | Counts the reads and Server-Timing of one search typed in the top bar and one search on the results page |
| `mcp-size-probe.mjs` | Pairs through the device grant, then measures the characters returned by six MCP calls |
| `questions.mjs`, `questions-db.mjs` | Ask one question per invocation inside the inference lock, then read the run's records from the database |
| `baseline-lib.mjs` | Shared guards, sign-in, request tracking and Server-Timing parsing |

## Signing in on a local install

**Route:** `POST /api/auth/session` with `{ email, password }`
(`api/src/routes/auth-login.ts:59`; the password branch is at `:523`). It
calls `authenticateLocalPassword`
(`api/src/services/local-password-login.ts:27-107`). That function refuses in
four cases:

- the mode is not `local` (`:34`); `local` is the default mode
  (`packages/config/src/config-loader.ts:250`, `NESSIE_MODE` at `:20`);
- the person has a UOA subject (`:48`);
- the password does not match the scrypt hash (`:52`, `api/src/auth/password.ts:9-36`);
- the first organisation is bound to UOA (`:61-68`).

The session's team and project are the person's oldest `TeamMember` and
`ProjectMember` rows (`api/src/services/local-session-scope.ts:23-60`).

The admin shows this form only when `/api/auth/providers` lists
`local-bootstrap`, which local mode always adds
(`api/src/services/auth.ts:45-51`, `:73`). The form is at
`admin/src/pages/LoginPage.tsx:397-435`: `#local-login-email`,
`#local-login-password` and the submit button. After sign-in the page goes to
`/channels` (`:98-99`, `:224-226`). The access token is stored under
`nessie.admin.token` in localStorage (`admin/src/lib/storage.ts:4-5`), and the
refresh cookie is `nessie_refresh`.

Nothing is minted on the host. The seed creates the member with
`createUserForOrganization` (`api/src/services/users.ts:257`), the writer
behind `POST /api/users` (`api/src/routes/users.ts:183`). The password is
hashed with the product's `hashPassword`, generated at random, and written only
to `credentials.json`.

To sign in by hand, open `BASE_URL/login`, enter the member's email and
password from `credentials.json`, and press **Sign in**.

The other local routes do not fit this baseline:

| Route | Why it is not used |
| --- | --- |
| `GET /api/auth/dev-login` (`api/src/routes/auth-core.ts:348-389`) | Local mode and loopback only, and it signs in the oldest user, which is the owner, not a member |
| `POST /api/auth/bootstrap` (`auth-core.ts:270`) | Creates the owner once, using the token the API prints. The seed calls the same writer, `seedBootstrapRecords` (`api/src/db/seed.ts:172`) |
| `POST /api/auth/debug-login/*` (`api/src/routes/auth-debug-login.ts:94-164`) | UOA login codes only; refused without UOA |

## The fixture

The seed is not one transaction. It refuses a database that already has an
organisation or a user. The bootstrap writer has the same rule
(`api/src/db/seed.ts:185-191`).

| Item | Writer at a8aa75e0ba |
| --- | --- |
| Organisation, team, home project, owner "Olive Baseline" | `seedBootstrapRecords` (`api/src/db/seed.ts:172`) |
| Member "Mina Baseline" | `createUserForOrganization` (`api/src/services/users.ts:257`) |
| Project "Invoice Export" and its default board | `createProjectInTransaction` (`packages/team-admin/src/project-structure.ts:346`), which seeds the board at `:387` |
| Protected channel `invoice-export`, both people, 4 messages | `createChannelForUser` (`packages/team-admin/src/channel-create.ts:243`); `ensureDefaultThread` (`channel-records.ts:216`); `ChannelMember` and `Message` rows (schema `:3423`, `:4185`) |
| Ticket X "Fix rounding drift in the invoice export": not an epic, assigned to the owner | `createProjectTask` (`packages/team-admin/src/project-tasks.ts:181`) |
| 2 comments, by the member and the owner | `createTaskComment` (`packages/team-admin/src/task-comments.ts:243`) |
| 1 file, `rounding-examples.csv` | `FileService.store` (`packages/runtime/src/files/index.ts:79`) with the API's storage config, then `linkTaskAttachments` (`packages/team-admin/src/task-attachments.ts:270`) |
| 2 linked documents, Y and W | `TaskDocumentLink` rows (schema `:10530`) |
| Space "Invoice Export docs", project visibility | `createSpace` (`packages/knowledge/src/native-space-operations.ts:101`) |
| Document Y "Invoice export reconciliation guide": 3 versions this month by member, owner, member | `createPage` and twice `updatePage` (`packages/knowledge/src/native-provider.ts:305`, `:328`) |
| Document Z "December release checklist" with one wikilink to Y, so Y has 1 backlink | `createPage`; the link row is written in the same save (`packages/knowledge/src/native-links.ts:3-8`), as `<a data-kb-page-id>` |
| Ordinary agent "Ledger Lark", owned by the member, bound to the channel | `createAgentRecord` (`packages/team-admin/src/agent-create.ts:250`); `bindAgentToChannel` (`agent-bindings.ts:32`) |
| Clients website chat, one conversation with a promise, and the agent added with `read` | `createWebsiteChat` (`api/src/services/comms/website-chat/lifecycle.ts:39`); `intakeCommsWebMessage` twice (`packages/team-admin/src/comms-web-intake.ts:329`); the team's reply as a `CommsMessage` row (schema `:16052`); `setCommsEndpointAgentAccess` (`packages/team-admin/src/comms-endpoint-agents.ts:113`) |

The seed starts no model work. The knowledge provider is built without an
embedding hook (`packages/knowledge/src/version-events.ts:57-91`). No ticket
embedding is claimed. Chat messages are written as rows, so they wake no
agent. The website-chat intake queues an agent wake and screening, but both do
nothing while no agent answers that channel automatically
(`worker/src/control/comms-message-screening.ts:36-39`).

Every field the seed writes directly was checked against
`api/prisma/schema.prisma` at a8aa75e0ba.

## Substitutions

| Planned | What runs instead | Why |
| --- | --- | --- |
| Question D: "State of deal D and what was promised" | "State of the Kettleby Test Bakery conversation and what was promised", asked about the seeded website-chat conversation. In that conversation the team promised a fixed export by Friday 18 December and a credit note. The agent can read that channel (`read` access) | A deal cannot exist locally. The schema has no CRM record model, only `CommsCrm*` pointers (`schema.prisma:16582` onwards). DeepCRM is the only CRM store ([AGENTS.md](../../../../../AGENTS.md)). A team's CRM authority is created only for a UOA-linked team (`packages/team-admin/src/comms-deepcrm-team-link.ts:20-36`) |
| Docs search through "the Docs search box" | `POST /api/knowledge-base/search`, reached through the global search | At a8aa75e0ba the Docs section has no search box. The browser reaches the route from the global search (`admin/src/facades/search/hooks.ts:228-237`), from `[[` autocomplete (`facades/knowledge/wikilink-hooks.ts:18`) and from saved replies (`facades/comms-saved-replies/hooks.ts:43`) |
| Ticket–document links through their route | `TaskDocumentLink` rows written directly | The route's writer, `addTaskDocumentLink` (`packages/team-admin/src/task-document-links.ts:100`), needs the API's knowledge viewer. The direct write skips its audit row, `kb.page.ticket_linked`. Reads are unaffected |
| The team's Clients reply sent through the reply path | A `CommsMessage` row with `kind: 'outbound'` and `deliveryState: 'sent'` | The fixture does not need a send. The conversation reads the same either way |

## Prerequisites on Maxis

1. A checkout of the baseline, with `git rev-parse HEAD` equal to
   `a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12`. Dependencies must be installed
   (`pnpm install --frozen-lockfile`). Packages and the worker `dist` must be
   built, as the running instance already requires. `node` must be 24.
2. PostgreSQL with pgvector on loopback, with a new, empty database for this
   fixture only, for example `nessie_ontology_baseline`. Apply the migrations
   from the checkout's `api/` folder:
   `pnpm --filter @nessie/api prisma:migrate:deploy`, with `DATABASE_URL`
   naming that database.
3. The instance runs against that database: API on `127.0.0.1:15454`, admin on
   `127.0.0.1:15455`, embedded worker, `NESSIE_API_PORT=15454`,
   `NESSIE_ADMIN_PORT=15455`. The API trusts both loopback spellings of the
   admin port as browser origins (`packages/config/src/local-admin.ts:20-27`).
   Chat inference goes to Strata through the variables the baseline reads
   (`packages/config/src/config-loader.ts:58-65`, `:486-510`):
   `NESSIE_MODEL_PROVIDER=openai`,
   `NESSIE_MODEL_BASE_URL=http://127.0.0.1:18080/v1`, a non-empty
   `NESSIE_MODEL_API_KEY`, and `NESSIE_MODEL_NAME` set to the model id that
   Strata's `/health` reports. The instance's own configuration is
   authoritative; the scripts never read these variables. Set no `UOA_*`
   variable.
4. A Chromium for `playwright-core`, a root dev dependency. Set
   `CHROMIUM_PATH`, for example to Edge or Chrome, as the existing headless
   journeys do (`admin/e2e/navigation/lib/browser.mjs:13-25`).
5. Copy this folder into the checkout at `api/scripts/ontology-baseline/`. The
   seed imports `../../src/...`, so the folder must sit there. The copies stay
   untracked and are removed afterwards.

   ```powershell
   git -C $env:BASELINE_CHECKOUT fetch origin ontology/step0-baseline-scripts
   git -C $env:BASELINE_CHECKOUT archive --format=zip -o "$env:TEMP\baseline-scripts.zip" FETCH_HEAD docs/plans/2026-12-09-nessie-ontology/handoffs/baseline
   Expand-Archive -Force "$env:TEMP\baseline-scripts.zip" "$env:TEMP\baseline-scripts"
   New-Item -ItemType Directory -Force "$env:BASELINE_CHECKOUT\api\scripts\ontology-baseline" | Out-Null
   Copy-Item "$env:TEMP\baseline-scripts\docs\plans\2026-12-09-nessie-ontology\handoffs\baseline\*" "$env:BASELINE_CHECKOUT\api\scripts\ontology-baseline\"
   ```

## Environment

| Variable | Used by | Value |
| --- | --- | --- |
| `BASELINE_OUT_DIR` | all | Required. An absolute folder outside every git checkout. The scripts refuse a path inside one |
| `DATABASE_URL` | seed, questions, UI | Required for the seed and the questions. Optional for the UI capture, which then reads the realtime backlog (read-only). The same value the instance uses; the host must be loopback. Never printed |
| `BASELINE_DATABASE_NAME` | seed, questions, UI | Required with `DATABASE_URL`. Must equal the database name in it |
| `BASELINE_CHECKOUT` | all | The baseline checkout, used to read its revision. The default is three folders above the script |
| `API_URL` | questions, search fallback, MCP | Default `http://127.0.0.1:15454` |
| `BASE_URL` | UI, search, MCP approval | Default `http://localhost:15455` |
| `CHROMIUM_PATH` | UI, search, MCP | Path to a Chromium-based browser |
| `BASELINE_THEME` | UI | Default `nessie`, the product default. The step-1 "After" pictures must use the same value |
| `BASELINE_NEUTRAL_PATH` | UI, search | Default `/settings/appearance`. This is where the shell settles before a screen opens |
| `BASELINE_SETTLE_MS` | UI | Default 5,000. The counting window closes this long after the screen's marker appears, unless non-periodic requests went quiet first |
| `BASELINE_QUIET_MS` | UI | Default 1,500. Non-periodic quiet that closes the window early, measured from the marker at the earliest |
| `BASELINE_SAMPLES` | UI | Default 3. Valid samples per screen and mode |
| `BASELINE_MAX_ATTEMPTS` | UI | Default 3 × `BASELINE_SAMPLES`. Attempts per screen and mode, rejected ones included |
| `BASELINE_SCREENS` | UI | Optional comma list of screen ids (`ticket,document,channel,clientConversation,agent`) |
| `BASELINE_ADMIN_SERVE` | UI | Optional free text recorded in the receipt: how the admin was served |
| `ONTOLOGY_BASELINE_INFERENCE_LOCK` | questions | Must be `held`. Set it only inside the lock wrapper's `-Action` block |
| `BASELINE_RUN_IDLE_LIMIT_MS` | questions | Default 1,200,000. There is no total timeout; the script stops only after this long with no progress |
| `BASELINE_QUEUE_DRAIN_MS` | questions | Default 120,000. How long to wait for jobs the run queued |
| `BASELINE_ALLOW_REVISION_MISMATCH` | seed | Set to `1` only to seed from a checkout that is not a8aa75e0ba |

```powershell
$env:BASELINE_CHECKOUT = 'C:\Users\ondre\Projects\<baseline checkout>'
$env:BASELINE_OUT_DIR = 'C:\Users\ondre\BaselineEvidence\ontology-step0'
$env:BASELINE_DATABASE_NAME = 'nessie_ontology_baseline'
$env:DATABASE_URL = '<the instance DATABASE_URL, naming nessie_ontology_baseline>'
$env:CHROMIUM_PATH = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

## Run order

Run everything on Maxis, one step at a time. Steps 3 to 6 run from
`$env:BASELINE_CHECKOUT`.

1. **Check the guards.** From `$env:BASELINE_CHECKOUT\api`:
   `node --env-file-if-exists=../.env --import tsx scripts/ontology-baseline/seed-baseline-fixture.ts --check-only`.
   This prints the database host, port and name, the revision and the output
   folder. It writes nothing.
2. **Seed.** Run the same command without `--check-only`. The ids are printed
   as JSON and written to `fixture.json`. The passwords go only to
   `credentials.json`. Run it in the same calendar month as the questions,
   because document Y's versions must fall "this month".
3. **UI reads and pictures.** Serve a built admin, not the Vite dev server:
   `pnpm --filter @nessie/admin build`, then `pnpm --filter @nessie/admin preview`
   with the same `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`, so `/api` reaches
   the API. A dev server reload is rejected as it happens, but it costs a retake.
   Run `node api/scripts/ontology-baseline/ui-capture.mjs`.
   This writes `ui/screens.json` and six PNGs:
   `backlinks-{desktop-1440x900,phone-390x844}-{collapsed,expanded,expanded-viewport}.png`.
4. **Search reads.** Run `node api/scripts/ontology-baseline/search-reads.mjs`;
   add `--direct` for the plain HTTP pair as well. This writes
   `search/search-reads.json`.
5. **MCP sizes.** Run `node api/scripts/ontology-baseline/mcp-size-probe.mjs`.
   This writes `mcp/mcp-size-probe.json` and one file per call. A refusal ends
   the run as `BLOCKED` with its route, status and code.
6. **Plan check.** Run `node api/scripts/ontology-baseline/questions.mjs --dry-run`.
   It sends nothing.
7. **The three questions, one per lock entry, in this order: `ticket`,
   `document`, `deal`.** The shared Maxis inference lock is the coordinator's
   `run-local-eval.ps1`. It is in `.artifacts/local-agent-programme` in the
   coordinator's own worktree on Maxis, with its README. The form is:

   `.\run-local-eval.ps1 -Coordinator Mac -Action { <run one question and wait for that run to finish> }`

   For example, from that folder:

   ```powershell
   .\run-local-eval.ps1 -Coordinator Mac -Action {
     $env:ONTOLOGY_BASELINE_INFERENCE_LOCK = 'held'
     try { node "$env:BASELINE_CHECKOUT\api\scripts\ontology-baseline\questions.mjs" --question ticket }
     finally { Remove-Item Env:\ONTOLOGY_BASELINE_INFERENCE_LOCK -ErrorAction SilentlyContinue }
   }
   ```

   Repeat with `--question document`, then `--question deal`. Each run waits
   for its own run to finish before it exits, then writes
   `questions/<id>-<timestamp>.json`.

   The lock is exclusive and is released when the wrapper exits. No token or
   secret goes to the Mac. `questions.mjs` refuses to send when:
   - the flag is not `held`;
   - no question, or more than one, is named;
   - `GET /api/health/ready` does not answer 200;
   - a run is pending or running, or an `orchestrate.decide` or `run.execute`
     job is open.

   Steps 1 to 6 make no model request: search runs in full-text and keyword
   mode, and the MCP calls read data only. If the coordinator wants them inside
   the lock anyway, wrapping them does no harm.

The scripts accept `BASE_URL` pointing at an SSH forward of 15455. Forward the
same port number, because the API trusts only its own admin port as an origin.
That route needs the synthetic member's password on the Mac, which the
no-secrets-to-Mac rule rules out unless the coordinator allows it. Without that
permission, run steps 3 to 5 on Maxis.

## What each output holds

- **`ui/screens.json`**, per screen. The first harness (`8bd1621d5b`) took one
  sample per mode and waited for full idle; the open document never reached
  it. This one (`harness: ui-capture/v2`) changes the following and keeps every
  field the first one wrote:
  - **Periodic requests are counted apart.** Every `POST` to
    `/api/knowledge-base/pages/:id/presence`, `/api/push-surfaces/heartbeat`
    and `/api/presence/heartbeat` is periodic, and so is every repeat of a
    request that starts at least four times, every gap at least 1 s and within
    20% of the median gap (its first occurrence still counts). Three starts
    were not enough: boot-time refetches and retries looked steady by chance.
    `periodicRule` in the receipt states the rule.
    Periodic requests never hold the window open. `total` still counts them;
    `totalExcludingPeriodic` does not; `periodic` gives their counts per path.
  - **Event streams are also known by their response.** A `text/event-stream`
    response is a stream even when the request had no `/stream` URL and no
    `Accept` header. The document live lane
    (`GET /api/knowledge-base/pages/:id/live`, read through `fetch()`) is one.
    The first harness counted it in `total` and waited on it forever.
    `streamBy` says how each stream was known, and
    `streamsByResponseContentType` counts the new kind, so the first harness's
    `total` is `total + streamsByResponseContentType`.
  - **The window settles.** It closes `BASELINE_QUIET_MS` (1.5 s) after the
    last non-periodic request, measured from the marker at the earliest, or
    `BASELINE_SETTLE_MS` (5 s) after the marker, whichever is first.
    `window.end` is `quiet`, `settle` or `no-marker`; `idle` is
    `window.end === 'quiet'`.
  - **The realtime backlog is recorded.** A fresh tab opens
    `/api/events/stream` without `Last-Event-ID`, so the server replays every
    retained realtime event the member may receive (24 h retention,
    `listRealtimeEventsAfter` in `packages/runtime/src/realtime.ts`). Opening
    the channel writes a `thread.read` event each time, and each replayed one
    makes a direct load re-read `GET /api/channels` and
    `GET /api/threads/activity`. Direct counts therefore depend on what ran
    before. In-app samples absorb the replay while the shell settles. With
    `DATABASE_URL` set, each sample records `realtimeBacklogAtStart` (events by
    type), and `median.realtimeBacklogEvents` lists them. Compare direct counts
    only at equal backlogs: on a fresh fixture, in the script's order, ticket
    and document see 0, the channel's direct samples see 3 to 5, and Clients
    and the agent see 6.
  - **Reloads are rejected, and each mode has three valid samples.** A sample
    is invalid when the page loads a new document after its own first load
    (CDP `Page.frameNavigated` on the main frame, or a changed
    `performance.timeOrigin`), when the console prints `[vite]`, when the
    marker never appears, or, in-app, when the shell never settled. An invalid
    sample is kept under `rejected` with its reasons and retaken.

  Per mode:
  - `inApp`: reads made while the app's own router opens the screen from the
    settled neutral route. `direct`: the same screen loaded directly, with the
    shell included. Each request has its method, path template (ids become
    `:id`), query, status, client milliseconds, Server-Timing
    (`api/src/lib/request-timing.ts:25-30`) and `periodic`.
  - The mode's top-level fields are the representative sample's: the valid
    sample whose `totalExcludingPeriodic` is the median.
  - `median`: the median of each count over the valid samples, `periodic`
    per path, and each sample's `window.end`.
  - `samples`: every valid sample in full. `rejected`: every invalid one.
  - `totalExcludingPreWindowTemplates` (in-app): the count without request
    templates that also fired during a 3-second quiet window before
    navigation, which is shell polling.
  - `complete: false` means fewer valid samples than wanted, and the screen's
    count is INCONCLUSIVE.
- **`search/search-reads.json`**: one entry each for the top bar and the
  results page. Each lists every read of the fan-out, with
  `messageSearch` and `docsSearch` picked out, and server total milliseconds.
  Direct HTTP entries are labelled `direct-http`.
- **`mcp/mcp-size-probe.json`**: the pairing steps with their statuses. For
  each call: HTTP body characters, result JSON characters, content text
  characters, structured content characters and `isError`.
  `nessie_board_get` and `nessie_doc_list` run through `nessie_tool_run_read`,
  the documented runner (`api/src/mcp/server.ts:230-239`).
- **`questions/<id>-<time>.json`**, one receipt per question:
  - what was sent: the thread, the message, and the HTTP status;
  - `outcome`: `answered`, `finished_without_reply`, `parked`, `no_run`,
    `idle_limit_reached` or `not_sent`;
  - every run in the family, with its timestamps;
  - tool calls in order;
  - every model request, with tokens and latency;
  - `run.timing` events;
  - the answer text;
  - totals: runs, tool calls, model requests (and how many are run-bound),
    input, output and cached tokens, model and tool milliseconds,
    `wallMsToAnswer`, and the models used;
  - the jobs the run queued.

  An empty answer or a crash counts as absent output under
  [common rules](../../evals/common.md#rules-for-every-evaluation). The
  scripts record what happened and do not score answers.

## Where the numbers come from

`questions-db.mjs` reads these tables. Its header gives the writer for each
one.

| What | Table and columns at a8aa75e0ba |
| --- | --- |
| Run, status, wall time | `runs` (`Run`, `schema.prisma:5388-5631`): `status`, `created_at`, `started_at`, `finished_at`, `decided_at`, `trigger_message_id`, `continuation_of_run_id`, `delegation_root_run_id` |
| Tool calls, in order | `tool_calls` (`ToolCall`, `:8123-8152`): `tool_name`, `input_summary`, `success`, `started_at`, `duration_ms`, ordered by `started_at` |
| Model requests and tokens | `token_ledger_events` (`TokenLedgerEvent`, `:9987-10062`), one row per invocation: `model`, `input_tokens`, `output_tokens`, `cached_input_tokens`, `total_tokens`, `metadata.latencyMs` (`packages/runtime/src/ledger.ts:352-354`). Selected by `run_id`, or by `thread_id` for calls outside a run |
| Per-run timing summary | `task_events` (`:8110-8121`), `event_type = 'run.timing'` (`worker/src/run/execute/run-timing.ts:81-101`) |
| Final answer | `messages` (`:4185-4259`) with `client_message_id = 'run-reply:<runId>'` (`worker/src/run/execute/completion.ts:185`) |
| Decide hop and queued work | `queue_jobs` (`:8156-8189`): `orchestrate:<messageId>`, `run.execute`, and every job queued since the send |

Ledger rows are written when a run ends, so their `occurred_at` does not order
calls within a run (`packages/runtime/src/ledger.ts:249`).

## NOT RUN

| Item | Reason |
| --- | --- |
| Every measurement | These scripts were written on dictator and not run against any server or database. Maxis runs them |
| Question D as a CRM deal | No CRM store exists locally; see [Substitutions](#substitutions) |
| Czech and German items, and slang or misspelled variants | This is the baseline for three named English questions, not a held-out bank |
| Paid-lane model and a second model class | No Ledger or UOA locally. Only the model Strata has loaded runs |
| Hidden twins, sibling team and O-H checks | The baseline counts reads in one team. Twin fixtures belong to the steps that change reads |
| Semantic and hybrid search | The seed queues no embeddings. Search is measured in full-text and keyword mode only |
| Mail, CRM, Tables and memory in search or runs | Not connected locally. remember.ninja pairing is a separate known bug |
| Timing equivalence of missing, sibling-team and revoked ids | Open question 2 in [phases.md](../../phases.md#open-questions); it needs its own measurement |
| Native apps and other themes | Only the web admin is measured, in one pinned theme |

## Checks

All checks ran on dictator, locally, without touching a server or database.
Builderella was not used, because this task was limited to local work with
no remote host.

| Check | Result |
| --- | --- |
| `node --check` on all five `.mjs` | Pass |
| `tsc --checkJs`, not strict, on the four entry scripts, with `playwright-core` 1.62.1 types from the main checkout | 0 errors |
| `tsc` on `seed-baseline-fixture.ts`, with the api `tsconfig` settings (strict, NodeNext) in a scratch copy of a8aa75e0ba's `api/src` and `packages/*/src`, and a Prisma client generated from a8aa75e0ba's schema | 0 errors in the seed. The 439 errors elsewhere all come from the sandbox: the executor submodule was copied from a local checkout at a different revision, and the main checkout's `node_modules` lacks a few newer packages |
| The seed check is live | A copy with 8 deliberate mistakes failed with all 8 errors: a `MemberRole`, a `KnowledgeVisibility`, a `TaskPriority`, a `TaskDocumentLink` field, a `CreateAgentRecordInput` field, the website-chat input, a `CommsMessageKind`, a `CommsAgentMode` |
| `questions.mjs --dry-run` without a fixture | Prints the plan with placeholders and sends nothing |
| `questions.mjs --question ticket` without the lock flag | Refuses with exit 4 before reading anything |
| `BASELINE_OUT_DIR` inside a checkout | Refused, and no folder is created |

The `ui-capture/v2` changes were checked on dictator against a local
`a8aa75e0ba` stack with a built admin:

| Check | Result |
| --- | --- |
| `node --check` on `ui-capture.mjs` and `baseline-lib.mjs` | Pass |
| `watchNavigations` with a `location.reload()` after the first load | Rejected twice over: 2 full navigations where 1 was expected, and a changed `timeOrigin` |
| `watchNavigations` with a `[vite] server connection lost` console line | Rejected |
| `watchNavigations` with an in-app `pushState` only | Valid: 1 full navigation, as expected |
| `summarize` on synthetic records | The three named POSTs are periodic every time; a steady 1 s poll is periodic after its first start; an irregular repeat, a pair, a stream, and the boot-time refetches and 503 retries seen on dictator are not |

## Afterwards

- Delete `api/scripts/ontology-baseline/` from the baseline checkout.
- Keep `BASELINE_OUT_DIR`. Delete `credentials.json` once the runs are done.
- Drop the fixture database only when the coordinator says so.
