# Tool preloading — seeding a run's active tools before its first model call

Date: 2026-09-29. Base: `09bc94e7f` (origin/main). Every file:line below was
checked against that commit.

Sibling plans written in parallel, whose boundaries this one respects:

- **Context accumulation and fast compaction** (agent A) owns the cache-stable
  prompt layout. The loaded tool set is part of the cached prefix; §5 says
  exactly how preloading keeps it stable.
- **Jev check tool, skills and the skill picker** (agent B) owns skills. A
  skill declares tools to preload; §8 is the API it calls, and §9 lists what
  this plan needs from B's shared Jev helper.

## The short version

Every agent starts a run holding one tool, `tool_catalog`, and about twenty
capability briefs. To call anything it first `open`s a capability and `load`s
operation ids — two extra model calls per capability, each resending the whole
fixed prompt (41k characters for a team agent, 67k for the Personal
Assistant, 111k for the Agent Designer DM — the 2026-09-28 prompt audit's
baseline at `99c934d`, which followed
`docs/plans/2026-09-27-agent-prompt-review.md`).
A Task Set item pays one such round per item, over up to 80,000 items.

This plan seeds the active set before the first call, from two sources
combined: **structural facts** that need no judgement (a skill's declared
tools, the tools this conversation, trigger, ticket or Task Set used last
time, a catalog small enough to hold whole, DeepCRM's core set), and **one Jev
question per capability** over the latest message, batched into a single
evaluation that runs beside the rest of run setup or, in a one-on-one room,
inside the Jev call that room already makes. Preloads take at most half the
schema budget, are recorded on the run with their provenance, and stay loaded
for the conversation so the tools part of the cached prefix stops changing
between runs.

## What happens today

### The catalog and its empty start

`createRunToolCatalog` assembles one `ToolCatalog` per run from three sources
— builtins filtered by the organisation's registry and the agent's policy,
connected-app and DeepCRM operations from the MCP toolset, and executor
descriptors — plus guides for every builtin category, local computers, DeepCRM
and the Designer's agent-design reference
(`worker/src/run/tool-catalog-adapter.ts:130-181`). The main loop builds it at
`worker/src/run/execute/agent-loop.ts:114-120` and hands the loop
`catalog.snapshot().descriptors` (`:136`, `:441-446`).

The active set starts empty (`packages/runtime/src/tool-catalog.ts:110`).
The only thing that fills it before the model asks is a crash resume:
`restoreRunCatalog` puts back the checkpointed `activeToolIds` when the
catalog's availability revision still matches
(`tool-catalog-adapter.ts:184-189`, called at `agent-loop.ts:123`; the
checkpoint carries them at `worker/src/run/agentic-loop.ts:161-162` and
`worker/src/run/loop-resume.ts:74-76`). The voice surface already does a
softer version of this for its own reason: a Gemini Live session restores the
ids its last `tool_catalog` load persisted before reconnecting
(`api/src/services/voice/voice-tools.ts:236-253`).

The snapshot the provider receives is the gateway descriptor plus the active
operations' descriptors, in sorted id order, with a revision that fingerprints
availability and the active ids (`tool-catalog.ts:150-162`).

### Navigating it costs model calls

The gateway's description carries every capability brief, each cut at 600
characters (`tool-catalog.ts:50-51`, `:79-102`, `:135-142`). The model then
has four actions:

- `list` — capabilities in 8 KB pages (`:232-250`), rarely needed since the
  briefs are already in the gateway;
- `open` — a capability's operations and guide in 1,500-byte chunks, 8 KB
  per page (`:49`, `:251-297`);
- `load` — up to 20 operation ids or one `groupId`, refused as
  `schema_budget` when the result would exceed 24,000 bytes or 6,000 estimated
  tokens (`:40-41`, `:298-330`, `:343-370`);
- `release` (`:321-328`).

Calling an operation that is not active is refused at dispatch:
`worker/src/run/execute/catalog-dispatch.ts:29-36`. Loading grants nothing;
`authorize` still runs on every call (`:37-42`).

The prompt tells every agent to use the catalog
(`worker/src/run/execute/prompt.ts:213-216`). One routing block already
shortcuts the dance: DeepCRM names its core operation ids and tells the model
to `load` them directly, with no `list` or `open` first
(`worker/src/run/execute/deepcrm-routing.ts:23-26`, `:44-48`; commit
`5412e3362`). That block is a hand-written preload, and it still costs one
model round. It is the shape this plan generalises.

The `tool_catalog` operating guide is the only place a capability's rules
live (`packages/schemas/src/tool-categories.ts` `operatingGuide`, served by
`open` at `tool-catalog-adapter.ts:147-154`). Preloading an operation does
not show the model that guide; §13 says what to do about it.

### How loaded schemas reach the provider, and what that means for caching

Tools never travel in messages. Every connector sends the snapshot's
descriptors as the request's `tools` array: OpenAI-shaped at
`packages/runtime/src/inference/connectors/openai.ts:137` through
`mapToolsToOpenAi` (`openai-chat-protocol.ts:313-332`), Anthropic-shaped at
`kimi-messages.ts:100-103`. In both providers' caching order the tool
definitions come before the system prompt, so a change to the tool set
invalidates the whole prefix, and Nessie's own cache key makes the same
statement: `buildPromptCacheKey` hashes the model, the **sorted tool names**
and the first system message (`packages/runtime/src/inference/prompt-cache.ts:11-23`),
built per stage at `worker/src/run/inference-stage.ts:238-242`, sent as
`prompt_cache_key` (`openai.ts:129`) and as the switch for the Anthropic-style
breakpoints (`kimi.ts:201-203`; the three breakpoints are at
`kimi-messages.ts:85-96`).

So today's loop is: call one (gateway only) misses, the `load` changes the
tool names, call two misses again, and only from call three on does the run
read its own prefix back. Between runs of the same conversation the tool set
is empty at the start of each, which is stable, and every `load` moves it off
that baseline. Agent A's stepped conversation window is already in place
(`prompt.ts:251-256`, commit `716a37f24`); the tools array is now the part of
the prefix that still changes on every run that uses a tool.

The context plan is recomputed from `snapshot().schemaTokens` on every
iteration (`agentic-loop.ts:328-330`; `worker/src/run/context-window.ts:58-71`),
so a preloaded set costs transcript room exactly as a loaded one does.

### Jev today

`DecisionModelClient.evaluate` takes `state` and `questions`, returns one
choice with a probability per option, and caps 255 options per question,
24,000 bytes per question with the state, 48,000 per request, 10 s by default
(`packages/runtime/src/decision-model.ts:24-36`, `:52-55`). Inside a run the
handle is `RunInference.decide`, attributed to the run with
`systemComponent: 'run-decisions'` (`worker/src/run/execute/run-inference.ts:322-324`);
it is null on a personal-subscription or local-model run and where there is
no Ledger route (`:82-87`, `:123`).

Before a run, two callers already ask Jev about the latest message:

- a one-on-one room (`isOneOnOneAgentRoom`,
  `worker/src/run/orchestrate-one-on-one.ts:44-51`) asks how the agent
  should answer and whether the message goes back to an earlier one, in one
  evaluation with a 4 s timeout (`:76`, `:221-245`;
  `packages/runtime/src/one-on-one-decisions.ts:131-173`), pins the answer on
  `Message.channelDecision` (`orchestrate-one-on-one.ts:256-268`), and the
  run reads it back as `context.oneOnOnePlan`
  (`worker/src/run/execute/run-job.ts:256-258`);
- a shared room without a policy asks whether an agent should engage
  (`packages/runtime/src/engagement-decisions.ts:53-109`).

The rules those calls follow are in
`docs/standards/channel-decision-policy.md:174-201` and
`docs/standards/tech-and-run-budgets.md:260-285`: act only on a confident
answer, fall back to today's behaviour on doubt, timeout or error, keep the
security judges generative, and record every choice
(`evaluatedChoices`, `packages/runtime/src/decision-questions.ts:28-37`).

### What is recorded about a tool call

Every call the loop dispatches — `tool_catalog` included — becomes a
`ToolCall` row with its name, an input summary and an output preview
(`worker/src/run/execute/run-loop-lifecycle.ts:131-159`,
`worker/src/run/execute/tool-events.ts:69-84`, model at
`api/prisma/schema.prisma:6148-6176`), a line in the thought process
(`run-loop-lifecycle.ts:90-102`; a catalog step reads "Opening Projects &
tickets tools." or "Loading … tools.",
`worker/src/run/execute/tool-progress.ts:45-68`), and a row in the agent
page's tool execution log (`api/src/services/agent-read-model.ts:461-472`).
At the end, a `run.timing` `TaskEvent` records `inferenceCount` and
`toolCount` (`worker/src/run/execute/run-timing.ts:11-25`, `:52-72`).

## 1. Current cost, verified

### Rounds per capability

A model round is one provider call plus the tool batch it requests. To call
one operation in one capability the model needs:

1. `open <capability>` — it knows capability ids from the briefs, but not
   operation ids, so it cannot `load` blind. One round; more when the guide
   spans several 8 KB pages (the Designer's agent-design reference is about
   18,000 characters, so twelve 1,500-byte chunks over two or three pages;
   `worker/src/run/execute/global-agent-catalogue.ts:48-50`).
2. `load [ids]` — one round.
3. The call itself.

Two extra rounds per capability, each carrying the full fixed prompt, and
each one a cache miss because the tool names changed. A turn that touches two
capabilities pays four. A `schema_budget` refusal adds a round.

### By run kind

| Run kind | Catalog at start | Typical extra rounds per tool-using turn | Why |
| --- | --- | ---: | --- |
| Personal Assistant | every eligible builtin (181 at the measured base) in 19 capabilities, plus connected apps, DeepCRM, local computers | 2–4 | most turns touch one or two capabilities (`worker/src/run/tool-policy.ts:163-164`) |
| Team agent | policy-filtered builtins, often one or two capabilities | 2 | one capability per turn is the common case |
| Agent Designer DM | builtins plus the `agent-design` guide (`global-agent-catalogue.ts:137-141`) | 3–5 | reads part of the guide, then loads the agent verbs (`agent_create`, `agent_update`: 1.8 and 2.2 KB each) |
| `ticket.work` | eleven lent project tools (`worker/src/run/execute/ticket-work-setup.ts:49-53`) plus executor tools | 2–4 | projects, then local computers |
| Task Sets | a fresh two-operation catalog per item (`worker/src/task-sets/processor.ts:184-188`) | 1–2 **per item** | the item's model must `load` the search tools before it can search (`:257-270`) |
| Triggers (schedule, webhook, event) | as its agent | 2 | the same trigger repeats the same work and rediscovers it every time |
| DeepCRM turn | 75 tools in groups, core ids named in the prompt | 1 | the routing block skips `open`; `load` still costs a round |
| `delegate` sub-agent | a fresh catalog, active set empty (`worker/src/run/delegate.ts:129-130`) | 2 | on the utility model |
| `history_lookup` | a two-operation catalog, nothing active (`worker/src/run/history-lookup.ts:111-115`, `:186`) | 1–2 | the sub-agent loads `message_history` before it can read |

### Local measurement

There is no data to count. The unified catalog landed on 2026-09-28
(`docs/done/2026-09-28-unified-tool-catalog.md`; commit `0aaf221f7`), and no
local database holds a run from after it: `nessie_shared` on
`nessie-local-postgres` has zero `tool_calls` rows, and of the 43 `nessie*`
databases on that container only two hold any — `nessie_cto` (268 rows over
18 runs) and `nessie_cto_local_0925` (201 rows over 19 runs), both from
before the catalog. All reads were read-only.

What that older data says about the shape of a run: in `nessie_cto` a run
called a median of 6 distinct tools (mean 5.9, max 16); in the local-executor
database a median of 4 (max 7). The old schema loader `tool_spec` — the
pre-catalog analogue of `open` and `load` — was called 37 times across those
18 runs, about two rounds per run. That is consistent with the two-per-
capability estimate above. §7 says how to measure properly once preloading
records itself.

### Sizes, measured

Measured with a scratch script over the main checkout's built
`@nessie/runtime` and `@nessie/schemas` (dist at `e2a9d93ca`, four merges
behind the base; the tool inventory is unchanged since), using the catalog's
own `size` and `tokens` formulas (`tool-catalog.ts:44`, `:75-77`):

- 181 builtins in 19 categories; the gateway descriptor with all 19 briefs is
  5,196 bytes / 1,284 tokens, leaving 18,804 bytes / 4,716 tokens of budget.
- One operation is 695 bytes / 163 tokens on average, 566 / 130 at the
  median; the largest are `card_post` (5,850 B), `schedule_task` (2,399 B),
  `agent_update` (2,174 B), `agent_create` (1,763 B).
- Whole capabilities do not fit: `email-calendar` is 28 operations and
  16,226 bytes; `agents` 13,370; `spreadsheets` 12,686; `dashboards` 12,242;
  `projects` (21 operations) 11,096.
- Sensible opening sets do: seven project tools (`ticket_list`, `ticket_read`,
  `ticket_create`, `ticket_update`, `ticket_move`, `ticket_board_read`,
  `project_list`) are 3,611 B / 826 tokens; four conversation tools 2,633 B;
  four knowledge tools 2,446 B; `web_search` + `web_fetch` 1,439 B; five mail
  and calendar tools 3,334 B. The four Designer verbs are 5,320 B.
- Smallest-first, 57 operations fit the budget; largest-first, 8.

## 2. What to preload, and at what granularity

**Operation ids, chosen through capabilities.** Not whole capabilities (five
of them do not fit alone), not groups (groups exist only for connected apps,
DeepCRM and local programs), and not a ranking over all 181 operations (their
summaries alone are about 40 KB, more than one Jev question may hold, and a
ranking cannot say "none").

Each capability gets an **opening set**: the operations most work in it
starts with, in the order the model needs them — the same idea as DeepCRM's
`CORE_TOOLS` (`deepcrm-routing.ts:23-26`), applied to every capability. A
builtin declares membership on its definition, beside `category`
(`packages/runtime/src/builtin-tools-types.ts:15`): `opening: true`. A
category with no declared opening operations preloads nothing when picked
and the model opens it as today. The Designer's `agent-design` capability is a
guide, not operations; its opening set is the four identity verbs it may
hold this run. Connected apps have no static opening set; §3 ranks their
group's operations instead.

**Budget.** Preloads take at most **half** the catalog budget: 12,000 bytes
and 3,000 tokens, gateway included, and at most 12 operations. The other half
stays for the model's own loads, so a preloaded run can never be refused its
first `load` with `schema_budget`. With the median operation at 566 bytes
that is 8 to 16 operations — one to three capabilities' opening sets — which
matches the 4-to-6-distinct-tools shape of a real run. Anything over the
half budget is dropped in the precedence order of §3 and the drop is recorded.

**What is never preloaded.** Local program operations: they enter the
catalog only when the run inspects the program
(`worker/src/run/local-program-catalog.ts:56-78`), which is an executor
read under the machine's policy, and this plan does not move that read ahead
of the model's request. The executor builtins themselves (`executor_list`,
`terminal_session_*`, `coding_session_*`, browser verbs) are ordinary
descriptors and preload like any other.

## 3. Two sources of picks, combined

### (a) Structural picks — no Jev, no reading of content

Each is a fact the platform already holds, in the sense of
`AGENTS.md:169-172`:

1. **Whole small catalog.** When the run's entire catalog, after policy and
   any temporary context session
   (`worker/src/run/execute/tool-registry.ts:62-140`), fits the preload
   budget, every operation is active from the start. This alone closes the
   Task Set case (two operations per item), `history_lookup` (two), a
   customer's Clients wake (four Clients tools plus knowledge reads,
   `run-setup.ts:119-124`), a temporary context session's explicit selection,
   and any Designer-scoped agent with a small toolset.
2. **A skill's declared tools** (agent B): exact operation ids or group ids,
   passed through the API in §8. Highest precedence after (1).
3. **Sticky set — what this conversation had active last time.** The final
   active set of the previous completed run in the same thread, persisted on
   the run row (§5), intersected with what this run's catalog holds. The
   thread is `Run.threadId`; a continuation follows `continuationOfRunId`.
4. **History — what the same work used before.** The tools called in the
   last five completed runs of the same trigger (`Run.triggerId`,
   `schema.prisma:4186`), the same ticket's work (its thread), or the same
   Task Set, read from `tool_calls` (`schema.prisma:6148-6176`), ranked by
   how many of those runs called them, `tool_catalog` itself excluded. Only
   for runs that have such an anchor: every trigger fire, `ticket.work`, Task
   Set items, a scheduled PA task.
5. **DeepCRM core.** `CORE_TOOLS` held by the run (`deepcrm-routing.ts:23-26`,
   `:44`), the same list the routing block names today. The block then says
   the core operations are loaded and to open `deep-crm` only for another.
6. **A prepared card call's tool** (`agent-loop.ts:384`,
   `agentic-loop.ts:120-127`): the prepared call runs before inference and
   bypasses the active check, but the model's follow-up usually needs the same
   tool. One id.
7. **A `delegate` sub-agent inherits its parent's active set**, intersected
   with the child catalog (`worker/src/run/execute/inline-workers.ts:63-68`).

### (b) The Jev pick

**Question shape: one yes/no per capability, batched.** For each capability
the run's catalog holds — at most 23 (19 builtin categories, `connected-apps`,
`deep-crm`, `local-computers`, `agent-design`) — one question:

> Will answering this message need the *Projects & tickets* tools?
> — "yes": the person asks for something these tools do, or the work
> plainly needs them; "no": it can be answered without them.

with the capability's brief as its description, over a state of the latest
message (with its attachment inventory, as the one-on-one call already has
it), the last five turns at 600 characters each, and the agent's name and
role. Through B's `checkEach`, batched under the 48 KB cap: 23 questions of
about 800 bytes plus a 5–10 KB state is one request, and every question
serialised alone with the state stays far under 24 KB.

Per-capability yes/no rather than `rank` because the capability is the unit
the model itself reasons in (the briefs are what it sees), because "none"
is a first-class answer, and because one request answers all of them. `rank`
is used only in the second stage:

**Second stage, only where the opening set is not fixed.** For a picked
`connected-apps`, `rank` the run's app groups (label plus summary, batches of
20) and preload the top group's operations up to the remaining budget; for
DeepCRM, the core set is structural and needs no ranking. The second stage
runs only when the first picked such a capability, so most turns make one
Jev call.

**Thresholds.** A capability is preloaded at **0.7 or more** on "yes". Lower
than the 0.8 the room decisions use, deliberately: a wrong preload costs a
few hundred tokens on each call of one run, while a wrong skip costs a whole
model round on the full prompt; and nothing about safety turns on it
(loading grants no authority, `catalog-dispatch.ts:37-42`). At most **three**
capabilities are taken from Jev, highest probability first, within the half
budget. Below 0.7 nothing is preloaded from Jev, and the model discovers as
today. The threshold and the cap are constants beside the question
(`TOOL_PRELOAD_MINIMUM_PROBABILITY`, `TOOL_PRELOAD_MAX_CAPABILITIES`), pinned
by fixtures.

**What Jev never decides.** Whether a tool may be called: authorization,
approvals, disclosure and the per-call gates are untouched. A preload is
visibility, exactly as a `load` is.

### Combining the two

Precedence when the half budget runs out: whole small catalog, skill,
sticky set, history, DeepCRM core, prepared call, then Jev picks by
probability; inside one source, opening-set order. The union is deduplicated
by id and cut in that order; every drop is recorded with its source and the
reason (`budget`).

### By run kind

| Run kind | Structural sources | Jev | Notes |
| --- | --- | --- | --- |
| PA in its DM | sticky, skill, DeepCRM core, prepared call | yes — **folded** into the one-on-one call (§4) | the common case |
| PA presence or team agent in a shared room | sticky, skill, DeepCRM core | yes — separate call, parallel with setup | the engagement call happens before an agent is chosen, so the pick waits for the run |
| Team agent in its per-person DM | sticky, skill | yes — folded | |
| Agent Designer DM | sticky, opening set of the identity verbs it holds | yes — folded | the guide stays behind `open`; the verbs are preloaded |
| `ticket.work` | history (same ticket, same trigger), whole-small-catalog when the lent set fits | over the kickoff, only when history is empty (a trigger's first wake) | `decide` exists: the run is on the Ledger route |
| Task Sets | whole small catalog | no | two operations; `decide` is null on a local processor anyway (`processor.ts:189-199`) |
| Scheduled, webhook and event triggers | history (same trigger), sticky | over the trigger's prompt when history is empty | |
| DeepCRM turn | core set | as its room's | |
| `delegate` sub-agent | parent's active set | no | |
| `history_lookup` | whole small catalog | no | |
| Personal-subscription and local-model lanes | all structural sources | none (`decide` is null) | |
| Crash resume | the checkpoint's `activeToolIds`, unchanged | no | preloads are in the checkpoint already |

## 4. Timing and latency

**Where the pick runs.** `prepareRunExecution`
(`worker/src/run/execute/run-setup.ts:84-504`) already runs the MCP and
executor toolset builds in parallel (`:250-264`), then the conversation load
(`:299-310`), recall (`:342-356`) and the checkpoint read (`:373-382`). The
Jev pick starts at the top of that function, as soon as the trigger message's
content and the agent record are in hand, and is **not awaited there**. It is
awaited once, in `runExecutionAgentLoop`, between building the catalog
(`agent-loop.ts:114-120`) and taking the snapshot the loop is handed
(`:136`) — the last point before the first model call, and after the crash
restore (`:123`), which wins over any pick.

The structural picks need only database reads that run beside the same setup
and are awaited at the same point.

**Timeout.** `timeoutMs: 4_000`, measured from the pick's start, the same
figure as the other run decisions (`packages/runtime/src/run-decisions.ts:29`)
and the room calls (`orchestrate-one-on-one.ts:76`). Because the pick runs
beside setup work that itself takes hundreds of milliseconds to seconds, the
extra wait at the seed point is normally nothing. A pick that has not
answered by the seed point is dropped — it is never applied after the first
model call, because that would change the tool set mid-run (§5).

**One-on-one rooms: fold, do not add.** In a one-on-one room the room's one
agent is known before the run, and `judgeOneOnOneTurn` already sends the
latest message and five turns of context (`one-on-one-decisions.ts:158-173`).
The capability questions join that same evaluation, so the pick costs no
second call and no extra latency. Two facts make this possible:

- the capability list is static enough to ask about before the catalog
  exists: the 19 categories, plus `deep-crm`, `connected-apps` and
  `local-computers` when the organisation has any such row (three counts the
  decide job can read cheaply, cached per organisation per minute); the run
  then intersects the answer with what its catalog actually holds, so a
  capability the agent's policy withholds is simply not seeded;
- the answer is pinned with the rest of the judgement on
  `Message.channelDecision` (`orchestrate-one-on-one.ts:256-268`), and the
  run reads it as it reads the reply plan (`run-job.ts:256-258`), so a
  redelivered decide job or a resumed run never asks again.

The engagement call in shared rooms is not folded: it runs before the
answering agent is chosen (`engagement-decisions.ts:98-101`), so a capability
question there would have no catalog to intersect with. Shared-room runs make
the separate parallel call.

**Without Jev.** A personal-subscription or local-model run, or an
installation with no Ledger route, has no `decide` (`run-inference.ts:123`).
B's helper answers `unavailable`; the structural picks apply in full; nothing
is logged as an error. The mock-LLM harness has no Jev either
(`docs/mock-llm-harness.md:37-45`), so every harness run exercises exactly
this path.

## 5. Cache stability

The boundary with agent A: tool definitions come first in provider caching
order, so any change to the active set invalidates everything after it. This
section is the contract.

**The assumption, checked.** The shared assumption was that once loaded a
tool stays loaded for the rest of the conversation and the set shrinks only
at A's compaction boundary. The code says less than that: a loaded operation
stays active for the rest of the *run* unless released
(`tool-catalog.ts:362`, `:321-328`) or dropped by an availability refresh
(`:196-208`), and nothing carries the set across runs except a crash resume
of the same run. Between runs every catalog starts empty. The assumption is
therefore not true today; this plan is what makes it true.

**Rule 1 — the set is fixed before the first call and only the model changes
it after.** Preloading happens once, at the seed point of §4. No pick, no
timeout recovery and no history read ever touches the catalog after the loop
has started. Within a run the set then behaves exactly as it does today.

**Rule 2 — the set is sticky across a conversation.** When a run reaches a
terminal state, its final active ids are written on the run row
(`Run.activeToolIds`, a new nullable `text[]`, written in the same terminal
transition that writes `run.timing`). The next run in the same thread seeds
from it first (§3a item 3). Two runs of one conversation whose picks agree —
the common case, since the sticky set is the first input — then send
byte-identical tool arrays, and `buildPromptCacheKey` hashes identical names,
so the previous run's prefix is read back from the cache. With A's stepped
window in front of the conversation, the whole cached prefix is stable
between runs until either side advances.

**Rule 3 — the sticky set shrinks only at A's boundary.** Operations in the
sticky set that no run has *called* since the conversation window last
advanced are dropped when it advances again, never in between. Growth is
bounded by the half budget (§2): when the sticky set alone would exceed it,
the least recently called operations go first. This is the one shrink rule,
and it is A's boundary, so a run never pays two cache misses for one
housekeeping decision.

**Rule 4 — order is stable by construction.** `snapshot()` sorts the active
ids and emits descriptors in that order (`tool-catalog.ts:151-154`), so the
same set is the same bytes whichever source put each id there.

**Interaction with `release`.** The model may still release a preloaded
operation; that changes the key for the rest of the run, as it does today,
and the released id leaves the sticky set (Rule 2 records the final set). It
is rare enough to leave alone; Rule 3 removes what goes unused anyway.

**Interaction with `schema_budget`.** Preloads never exceed half the budget,
so the model's first `load` of up to the other half succeeds. A `load` that
would exceed the whole budget is refused exactly as today with the active ids
in the refusal (`tool-catalog.ts:350-360`); the model can release a preloaded
operation it does not need. The refusal receipt will name which active ids
were preloaded, so the model releases those first.

**Interaction with crash resume.** The checkpoint already carries the active
ids (`agentic-loop.ts:161-162`); preloaded ones are among them. A resume
restores them and skips preloading. Nothing new.

**Interaction with availability revisions.** A sticky id whose descriptor
changed between runs (a connector re-synced, a builtin's schema changed on
deploy) is dropped at the seed point by the same revision check
`restoreRunCatalog` uses (`tool-catalog-adapter.ts:184-189`): the seed
records the availability revision it was made against.

## 6. Observability

**The record.** The seed is recorded as one `ToolCall` row named
`tool_catalog`, made by the platform before the first model call, with
`inputSummary` `preload: <n> operations` and an `outputPreview` that is the
receipt: `{ loaded: [...], bySource: { skill: [...], sticky: [...],
history: [...], jev: [{ capabilityId, probability, ids }], ... }, dropped:
[{ id, source, reason }], jev: { outcome, choices, ms } | 'unavailable',
revision }`. The `choices` are the `evaluatedChoices` shape every Jev caller
records. This one row makes the decision reachable everywhere a tool call is
already reachable (Rule zero): the thought process shows it as its first line
("Loaded Projects & tickets and Conversation tools ahead of time.", through
`tool-progress.ts`), the agent page's tool execution log lists it with the
receipt in its preview (`agent-read-model.ts:461-472`), and it is queryable
with `tool_name = 'tool_catalog' AND input_summary LIKE 'preload:%'`.

**The ledger.** Jev's usage for a pick is attributed to the run with
`systemComponent: 'tool-preload'` (`attributionFromActorContext`,
`packages/runtime/src/ledger.ts:174-211`), distinct from `run-decisions`,
`one-on-one-replies` and `channel-decisions`, so its cost is its own line.
When folded into the one-on-one call the usage stays under
`one-on-one-replies` — one request, one attribution — and the receipt says
`jev.folded: true`.

**Run timing.** The `run.timing` payload gains `catalogRounds` (model-issued
`tool_catalog` calls), `preloadedCount`, `preloadedUsedCount` (preloaded ids
the run actually called) and `firstUsefulToolMs` (claim to the first call of
anything but `tool_catalog`). These are the before/after numbers of §7.

**What a person sees.** The thought-process dialog's first tool line, and
the agent page's log. No new admin surface: the decision drives nothing a
person acts on in the moment, so a page for it would fail Rule zero's third
check. The usage page already shows cache-read tokens
(`admin/src/facades/usage/types.ts`, the 2026-09-27 plan's measure).

## 7. Measurement and acceptance

**Before and after, locally.** The mock-LLM harness cannot judge picks (no
Jev), so the measurement is a real-provider run under
`docs/testing/local-cto.md` against a dedicated database, with the same
scripted prompts before and after each phase:

- Personal Assistant, five prompts touching one or two capabilities each
  (a ticket, a channel read, a document edit, a web question, a mail search),
  in Czech, English and one deliberately misspelled;
- a team agent in a shared room, three prompts;
- one `ticket.work` trigger woken three times on the same ticket;
- one Task Set of 50 items with processor search on.

Read back with SQL over `task_events` (`run.timing`: `inferenceCount`,
`catalogRounds`, `firstUsefulToolMs`, `preloadedCount`,
`preloadedUsedCount`), `tool_calls` (the preload receipts), and
`token_ledger_events` (input, output and cache-read tokens per run). The
render recipe in the 2026-09-28 prompt-audit memory measures the fixed prompt
a round resends.

**Acceptance.**

- Model calls: median `catalogRounds` per tool-using PA turn from about 2 to
  at most 0.5; a Task Set item from 1–2 to 0.
- Time to first useful tool call: down by at least one model round on every
  preloaded turn (on a reasoning model that is seconds).
- Tokens: input tokens per tool-using turn down by at least 20%, which is
  what removing two full-prompt rounds gives even after paying the preloaded
  schemas on every call.
- Cache: cache-read tokens as a share of input tokens up in live
  conversations of three or more turns (Rule 2 of §5); no regression in a
  single-turn run.
- Waste bound: `preloadedUsedCount / preloadedCount` at 0.5 or more over the
  sample. Below that, the threshold or the opening sets are wrong, and the
  number says which capability.
- No rise in "This operation is outside the active capability catalog" or
  "Load … before calling it" refusals.

## 8. The preload API — what agent B's skills call

One function in `@nessie/runtime`, beside `ToolCatalog`:

```ts
export type PreloadSource =
  | 'catalog'      // the whole catalog fit
  | 'skill'        // declared by a skill
  | 'sticky'       // the conversation's previous active set
  | 'history'      // the same trigger / ticket / Task Set used it before
  | 'deep-crm'     // DeepCRM's core set
  | 'prepared'     // a prepared card call's tool
  | 'parent'       // a sub-agent inheriting its parent's set
  | 'jev'          // a Jev capability pick

export type PreloadRequest = {
  /** Operation ids or `group:<groupId>` entries, in priority order. */
  ids: readonly string[]
  source: PreloadSource
  /** For `jev`: the capability and its probability, for the record. */
  detail?: { capabilityId: string; probability: number }
}

export type PreloadReceipt = {
  loaded: string[]
  bySource: Partial<Record<PreloadSource, string[]>>
  dropped: Array<{ id: string; source: PreloadSource; reason: 'budget' | 'unknown' | 'revision' }>
  revision: string
  schemaBytes: number
  schemaTokens: number
}

/** Seed a fresh catalog's active set once, before its first snapshot is taken. */
export const seedToolCatalog = (
  catalog: ToolCatalog,
  requests: readonly PreloadRequest[],
  budget?: { bytes?: number; tokens?: number; maxOperations?: number },
): PreloadReceipt
```

Rules a caller can rely on:

- **Inputs are ids, never text.** A skill names operation ids or group ids;
  the function resolves a group as `load` does (`tool-catalog.ts:335-341`)
  and drops an id the catalog does not hold as `unknown`. Nothing here reads
  a message.
- **Provenance is kept.** Every id remembers its first source; the receipt is
  what §6 records.
- **Budget is the half budget** unless the caller passes its own; the
  function never exceeds the catalog's whole budget whatever it is passed,
  and cuts in request order, so a caller expresses precedence by ordering
  its requests. The worker orders them as §3 says: catalog, skill, sticky,
  history, deep-crm, prepared, parent, jev.
- **It runs once.** Seeding a catalog that already has active ids (a crash
  restore) is a no-op that returns the current set, so the two never fight.
- **A skill's tools and a Jev pick combine by union**, skill first. A skill
  that wants the model to start with *only* its tools does not get that from
  preloading — a temporary context session is the tool for restricting a
  catalog (`tool-registry.ts:134-139`) — and B's skill runner should pass a
  session when it needs one.

The worker side is `resolveRunToolPreload(deps, context, payload, { catalog
capabilities })` in a new `worker/src/run/execute/tool-preload.ts`, which
gathers the structural requests, awaits the Jev pick with its timeout, and
returns the ordered request list; `runExecutionAgentLoop` calls
`seedToolCatalog` with it and records the receipt.

## 9. Needs from the shared Jev helper

Assumed as B specified it: `pickOne`, `checkEach`, `rank`, all taking
`{ decide, component, usage, timeoutMs }`, never throwing except on exhausted
credits, `unavailable` without Jev, emitting `evaluatedChoices`. Beyond that
this plan needs:

1. **Per-item probabilities from `checkEach`**, not only a yes/no outcome:
   the cap of three capabilities is taken by probability.
2. **A composable question builder.** For the one-on-one fold the capability
   questions must be added to an evaluation another caller owns
   (`judgeOneOnOneTurn`). The helper should expose the same question
   text and threshold as `capabilityQuestions(items, minimum)` →
   `Record<string, DecisionQuestion>` and `readCapabilityAnswers(answers,
   minimum)`, so the folded and the standalone path ask identical questions
   and are pinned by the same fixtures.
3. **The `choices` audit array in the return value**, so the receipt in §6
   can store it without re-deriving it.
4. **`rank` accepting a candidate cap and returning scores**, for the
   connected-app second stage (at most 20 per batch, batches in parallel).
5. **A `component` value of `'tool-preload'`** accepted as the ledger
   `systemComponent`.
6. **A state shared across items** in `checkEach`: the message and context
   are the same for all 23 questions and must be sent once per batch, not
   once per item, or the 48 KB cap is hit at about eight capabilities.

## 10. Phased PR plan

Each PR is small enough to land alone and leaves the product working without
the next.

1. **Seed API and structural preloads, no Jev.** `seedToolCatalog` and the
   receipt in `@nessie/runtime`; `tool-preload.ts` in the worker with the
   whole-small-catalog, DeepCRM core, prepared-call and temporary-session
   sources; the `ToolCall` record; `run.timing` fields; `delegate` and
   `history_lookup` inheritance; Task Set items seeded from their
   two-operation catalog. Standards updated (§12). This PR alone removes
   every Task Set load round and DeepCRM's remaining round.
2. **Sticky sets and history.** `Run.activeToolIds` (migration), written at
   the terminal transition; the previous run's set and the trigger, ticket
   and Task Set history reads; the shrink rule at A's window boundary, agreed
   with A's plan before it lands. Opening sets declared on the builtins
   (`opening: true`) so the history reads have a fixed shape to fill toward.
3. **The Jev capability pick.** `capabilityQuestions` through B's
   `checkEach`, started at the top of `prepareRunExecution`, awaited at the
   seed point with the 4 s timeout; the ledger component; the receipt's
   `jev` block; fixtures in Czech, casual English and misspelled English.
4. **The one-on-one fold.** Capability questions inside
   `judgeOneOnOneTurn`, pinned in the message snapshot
   (`packages/schemas/src/channel-decision-snapshot.ts:18-41` gains an
   optional `toolPreload` block on the reply decision), read back in
   `run-job.ts` beside `oneOnOnePlan`, the separate call skipped when a pin
   exists.
5. **Connected apps.** The `rank` second stage over app groups, with the
   disclosure question of §13 settled first.
6. **Skills** (with agent B): the `skill` source wired to B's runner.
7. **Measurement report.** The §7 runs, before (base) and after (5),
   written into `docs/testing/tool-preloading.md` with the SQL used.

## 11. Tests

- **`@nessie/runtime`:** `seedToolCatalog` — budget cut in request order,
  group resolution, unknown ids, a no-op on a restored catalog, deterministic
  byte order of the snapshot for the same set from different sources, the
  half budget never blocking a later `load` of the other half.
- **Worker unit:** `tool-preload.ts` sources over a fake Prisma (extend the
  fake for `run.findFirst` on `threadId`/`triggerId` and `toolCall.findMany`,
  per `docs/standards/testing.md`'s fake rule); precedence and the drop
  record; the `ToolCall` row and `run.timing` fields; `delegate` and
  `history_lookup` inheritance; a Task Set item that searches on its first
  iteration with no `tool_catalog` call in its journal.
- **Agentic loop with the mock-LLM harness:** a scenario whose first turn
  calls `channel_list` directly succeeds when seeded and is refused with
  "Load channel_list with tool_catalog before calling it." when not; a crash
  resume keeps the preloaded ids; a `release` of a preloaded id leaves the
  sticky set. The harness has no Jev, so every scenario runs the
  `unavailable` path, which is the point.
- **Jev fixtures (phase 3 and 4):** the capability questions over messages
  in Czech ("hoď mi to do ticketu na boardu Sales"), casual English ("can u
  ping the channel n tell em its done"), misspelled English ("serch the
  knowlege base for the onboarding doc") and one that needs nothing ("thanks,
  that's all"), with a scripted `DecisionModelClient` as
  `packages/runtime/test/one-on-one-decisions.test.ts` does; the 0.7
  threshold and the cap of three pinned; timeout and error falling back to
  the structural set; `unavailable` without `decide`.
- **One-on-one fold:** the pinned snapshot round-trips through
  `readOneOnOnePlan`'s sibling reader; a redelivered decide job does not ask
  again; the run intersects a pinned capability its catalog lacks to nothing.
- **Cache key:** `prompt.test.ts` gains a case that two runs of one
  conversation seeded from the same sticky set produce the same
  `buildPromptCacheKey`, and that a Jev pick that adds a capability changes
  it exactly once, before the first call.
- **Browser:** none. The only visible change is a first line in the thought
  process and a row in the tool log, both rendered by components the
  existing suites cover; the receipt text is pinned by a unit test of
  `tool-progress.ts`.

## 12. Standards that change

- `docs/standards/personal-assistant-tools.md` → "Integration setup on
  demand": the active set may start seeded; what seeds it and in what order;
  the half budget; the receipt; the sentence "only the exact operations the
  model selected" (`:488-491`) becomes "the operations the model selected or
  the run seeded, each recorded with its source".
- `docs/standards/tech-and-run-budgets.md` → "Jev gates": the capability
  pick, its threshold and cap, the fold into the one-on-one call, the
  `tool-preload` ledger component, and that the pick is visibility only.
- `docs/done/2026-09-28-unified-tool-catalog.md:45-50` says there is "no
  content-based query ranking, keyword recognition, or implicit promotion".
  The first two stay true. The third is amended: a promotion is a recorded
  model judgement (Jev) or a structural fact, never code reading content —
  the same line `AGENTS.md:162-177` draws.
- `docs/standards/deepcrm.md` → "The routing block": the core set is
  preloaded and the block's wording changes accordingly.
- `docs/standards/task-sets.md` → "Execution contract": the processor's
  search tools are active from the first iteration.
- `docs/standards/reply-threads.md` → "One-on-one rooms": the capability
  questions in the same evaluation and their pin.
- `docs/standards/tool-categories.md`: the `opening` declaration beside
  `category`.
- `AGENTS.md` routing sentence for personal-assistant tools gains "…and a run
  may start with operations seeded from structural facts or a recorded Jev
  pick".

## 13. Risks

- **A preloaded operation without its guide.** The model sees the schema
  but not the capability's operating guide, which `open` serves. Mitigation:
  the per-run facts block (after the conversation, beside the reply plan —
  never the anchor) names the preloaded capabilities and says their guides
  are one `open` away; the gateway text stays constant so the prefix does.
  Watched through the waste bound and refusal counts of §7.
- **Wasted schema tokens on every call.** Bounded by the half budget
  (about 3,000 tokens) and by the waste bound. If the bound fails for one
  capability, its opening set is too wide.
- **Sticky sets that outlive their use.** Rule 3 of §5 prunes at A's
  boundary; the least recently called go first when the half budget is hit.
- **Disclosure.** A successful `load` of connected-app operations records
  those apps' source scope on the run (`agent-loop.ts:337-340`,
  `personal-assistant-tools.md:510-513`), which can narrow where the answer
  may be posted. A preload of such operations would do the same before the
  model touched them. Phase 1 therefore preloads no connected-app operation;
  phase 5 does so only through the same `recordMcpLoadedSources` call, and
  only for a group the conversation's previous run had already loaded, or
  that a skill names. Whether a Jev pick alone may load a connected-app group
  is an open question below.
- **Latency on a fast setup.** A run whose setup finishes in under a second
  waits for the pick up to the 4 s cap. The fold removes this for one-on-one
  rooms; for shared rooms the cap could be lowered to 2.5 s once the
  measurement shows Jev's typical latency (about 370 ms today).
- **Two catalog sources disagreeing on an id.** A sticky id whose descriptor
  changed is dropped by the revision check; a history id the run's policy no
  longer allows is simply not in the catalog and is dropped as `unknown`.
  Nothing a preload does can widen what `authorize` allows.
- **Temporary context sessions.** A session's selection already filters the
  catalog (`tool-catalog-adapter.ts:179-180`); every preload source is
  intersected with it because it can only name ids the catalog holds.
- **Opening sets drift.** They are hand-declared. Phase 2's history data
  shows, per capability, which operations runs actually start with; a later
  PR can replace the declaration with that measurement once there is enough
  of it.

## 14. Open questions for Ondrej

1. **Threshold.** 0.7 for a capability "yes", below the 0.8 the room
   decisions use, on the argument that a wrong preload costs tokens and a
   wrong skip costs a round. Keep 0.7, or hold every Jev use at 0.8?
2. **Cap.** At most three capabilities from Jev and half the schema budget
   for preloads. Should the whole catalog budget rise (24 KB / 6k tokens
   today) now that a run starts with more in it?
3. **The record.** A platform-made `ToolCall` row named `tool_catalog`, so
   the preload shows in the thought process and the tool log with no new
   surface — or a quieter `TaskEvent` only, visible to owners?
4. **Sticky sets on the run row.** `Run.activeToolIds` written at the
   terminal transition, or derive the sticky set from `tool_calls` alone and
   add no column? The column is what makes the set include preloaded-but-
   unused ids, which is what keeps the prefix identical between runs.
5. **`release` of a preloaded operation.** Allowed, as today for any loaded
   operation, at the cost of a cache miss for the rest of the run — or should
   preloaded ids be pinned for the run?
6. **Connected apps and disclosure.** May a Jev pick alone preload a
   connected-app group, stamping its source scope on the run before the
   model used it, or only a group the conversation or a skill already named?
7. **Opening sets.** Hand-declared per builtin (`opening: true`) to start;
   is that acceptable maintenance, or should phase 1 wait for phase 2's
   usage data and derive them?
8. **Ticket work and triggers without history.** On a trigger's first wake
   the plan asks Jev over the kickoff text. Is a non-interactive run allowed
   to spend a Jev call on this, or should first wakes discover as today?
9. **The Designer guide.** The agent-design reference (about 18k
   characters) stays behind `open`; only the verbs are preloaded. Is that the
   right cut, or should the guide's first chunk ride with the verbs?
