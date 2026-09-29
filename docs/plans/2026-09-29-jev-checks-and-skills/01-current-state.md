# Current state, verified

Every claim below was checked against `origin/main` at `09bc94e7f` on
2026-09-29. Paths are repository-relative.

## Skills are built nowhere

- `git grep -i skill` over every tracked file outside `docs/` and outside
  Markdown returns eleven lines, none a product concept: legal wording in
  `web/src/pages/terms.tsx:257`, captured `claude --help` text in
  `executor/test/fixtures/agent-help/claude-2.1.280.txt:52-210`, and a
  field-name fallback list for parsing an external chat's activity payloads in
  `packages/mcp-manage/src/external-chat.ts:13,177`.
- `api/prisma/schema.prisma` (11,754 lines, the only schema) has no `skill`
  model or column; neither do the migrations. There is no `/api/skills`
  route, no builtin tool id, no admin page under `admin/src/pages`, and no
  code that reads or writes a `SKILL.md` (the string appears only in
  `docs/research/evolving-agent-runtime-enterprise-grade.md:135,747`,
  `docs/reviews/codex-agent-review.md:38` and `docs/the-agents.md:1256`).
- The nearest living relative is the to-do template: `model AgentTodoTemplate`
  (`schema.prisma:5112`) and the `todo_template_propose` builtin
  (`packages/runtime/src/builtin-todo-tools.ts:5`) — prose instructions for a
  future run, gated by an owner's approval.

### The written design, and its status

`docs/skills.md` (865 lines) designs a three-source marketplace — platform,
community and organisation skills with a draft → testing → pending_review →
approved lifecycle (:23-38) — with `search_skills` / `load_skill` /
`unload_skill` tools (:106-114), a `skill_assignments` table (:127-147), a
static-scan, LLM-review, tool-policy and sandbox security pipeline (:261-510),
runtime fences (:514-562), a community catalog (:636-724) and an admin API
(:781-850). Its own last section lists ten things still needing full design
(:854-865). It carries no status line of its own and defers the data model to
`docs/the-agents.md` §7 (:5); that file and `docs/marketplace.md` both open
with "**Status:** aspirational target-state design — not implemented in code"
(`docs/marketplace.md:3`, `docs/the-agents.md:3`). The §7 model is `skills` +
`skill_versions` + `skill_grants` (`the-agents.md:696-756`), a six-stage
lifecycle (:760-772) and an eight-step promotion pipeline from procedural
memory (:795-825); §12 lists it under "Need (Not Started)" (:1185, :1192).

Two later documents keep the concept and shrink the ambition:
`docs/plans/2026-09-28-outcome-led-agent-cooperation.md:603-618` separates an
*agent* (a role and its resources), a *skill* ("a reusable way to get a
result") and a *job* (one execution), and says a full marketplace "is a
future design, not a prerequisite"; `docs/standards/outcome-cooperation.md:130`
says the shipped cooperation feature claims no "new skills marketplace".

### The ban, and where it stands

`docs/done/2026-08-31-learn-by-demonstration.md:105` decided "A separate
'Skills' artifact/library? **Never.** The generalized artifact **is** a
`WorkflowTemplate` with provenance columns", for two reasons: Rule zero §4
(reuse the surface, never fork it — `AGENTS.md:31-41`) and the workflows
plan's "one row is one app" store lesson, because "a parallel skill store
guarantees drift from the Playbooks surface". Its §11 repeats "No parallel
skill store, no skill marketplace, no sharing across orgs" (:426), and its
§1 frames the whole gap as *replayable* skills, which "is exactly what the
workflow engine provides" (:69-71).

That plan was retired on 2026-09-27 (:3-9: "The text below records the
retired design and does not describe current behavior"), and
`WorkflowTemplate` no longer carries its provenance columns
(`schema.prisma:5270-5295`). The reasons behind the ban are not retired,
and chapter 5 reconciles them.

## Jev today: seven hand-rolled callers

The client is `DecisionModelClient.evaluate({ state, questions, usage, timeoutMs })`
(`packages/runtime/src/decision-model.ts:24-36`), created by
`createLedgerDecisionClient` (:96-156), which refuses a non-Ledger endpoint
(:103-105) and calls `POST /v1/vercel/evaluate` with model `typesafe-ai/jev`
(:106-118). The one question type is `choice` with a criteria map (:11-15).
Limits are 255 options per question, 24,000 bytes per question plus state,
48,000 bytes per request (:50-54, :60-79). A call is about 370 ms and about
$0.00003 (`docs/standards/channel-decision-policy.md:199-201`).

The callers, each with its own threshold, timeout, budget and fallback, are
tabulated in [chapter 2](02-jev-helper.md#what-exists-and-what-each-caller-repeats):
`packages/runtime/src/engagement-decisions.ts`, `channel-decisions.ts`,
`one-on-one-decisions.ts`, `run-decisions.ts` (three judges) and
`packages/memory/src/extraction-gate.ts` (two gates). Their worker entry
points: `worker/src/run/orchestrate-one-on-one.ts:227`,
`orchestrate-policy.ts:54`, `packages/runtime/src/orchestrator.ts:211`,
`worker/src/run/follow-up-review.ts:86`, `execute/watch-status-gate.ts:48`,
`execute/prepared-card-call.ts:156`, `memory-consolidation.ts:85` and
`packages/memory/src/capture.ts:384`. No caller ranks or scores anything.

The in-run handle is `RunInference.decide` (`worker/src/run/execute/run-inference.ts:322-324`),
built with `systemComponent: 'run-decisions'`; it is `null` on a
personal-subscription or local-model run (:82-87, :123). The one-on-one judge
runs before any run exists, in the orchestrator, with
`systemComponent: 'one-on-one-replies'` (`orchestrate-one-on-one.ts:234-236`),
and pins its answer on the message (:256-268).

The rules a new caller inherits:

- Act only on a confident answer: 0.8 room-level
  (`engagement-decisions.ts:23`), 0.9 where a wrong skip loses work
  (`run-decisions.ts:18-23`, `extraction-gate.ts:101-105`), 0.95 where Jev
  acts without the model reading the result (`one-on-one-decisions.ts:50-55`).
- Doubt, a timeout or an error falls back to the generative path, never to
  "no" (`channel-decision-policy.md:190-196`; `tech-and-run-budgets.md:273-276`).
  The one exception is a configured channel policy, which has no fallback by
  design (`channel-decision-policy.md:59-61`).
- The security judges — tool auto-review, the send boundary, disclosure
  sharing — stay generative (`tech-and-run-budgets.md:282-285`).
- A decision that drives later work is pinned (`Message.channelDecision`,
  `channel-decision-policy.md:109-112`; `Run.promptOverride`, :111).
- Every answer is recorded in the `ChannelDecisionChoice` shape so an
  abstention is told from a confident no (`decision-questions.ts:28-37`;
  `docs/reviews/2026-09-21-jev-channel-decisions.md:11-14`).
- The mock-LLM harness has no Jev (`docs/mock-llm-harness.md:43-45`).

## Tool discovery: the execution-scoped `tool_catalog`

Every inference boundary carries one `tool_catalog` snapshot: bounded
capability briefs, paginated guides and only the operations the model
selected (`docs/standards/personal-assistant-tools.md:486-513`). The pure
projection is `ToolCatalog` (`packages/runtime/src/tool-catalog.ts:105-371`),
whose gateway descriptor lists one bounded brief per capability (:79-102,
:135-147) and whose `load` takes at most twenty operation ids or one group
(:298-329). The worker builds a run's catalog from the builtins the run may
hold, its MCP toolset and its executor descriptors
(`worker/src/run/tool-catalog-adapter.ts:130-181`, called at
`worker/src/run/execute/agent-loop.ts:114-120`) and restores a resumed run's
active set from its checkpoint (:184-189; `agent-loop.ts:123`). Dispatch
refuses an operation outside the catalog or not yet loaded
(`worker/src/run/execute/catalog-dispatch.ts:29-36`) and then authorizes it
exactly as before — **loading grants no authority** (:37-42). A builtin
enters the catalog by its `category` (`tool-catalog-adapter.ts:17-29`), so a
new tool is a `BuiltinToolDefinition` in an existing or new `TOOL_CATEGORIES`
entry (`AGENTS.md:493-497`).

A run's *allowed* builtins come from the organisation's `ToolRegistryEntry`
rows, narrowed by any live `TemporaryContextSession` naming tool ids for the
run, thread or agent (`worker/src/run/execute/tool-registry.ts:62-140`,
called from `run-setup.ts:97`). That session row (`schema.prisma:5972-5992`)
is the nearest existing thing to "seed a run's active tool set"; agent C owns
whatever replaces or extends it, and this plan only calls it.

## Where prompt material may enter a run

The Agent Designer's generated catalogue is the precedent for text that is
not the fixed system prompt: it "rides as its own system message after the
cache-stable anchor, exactly as the memory and checkpoint injections do"
(`worker/src/run/execute/run-job.ts:494-515`), covered as a named component
(`coverProviderInputComponent(…, 'global_catalogue')`, :509-512). The prompt
review measured that catalogue at 46,182 characters inline against 19,160
deferred (`docs/plans/2026-09-27-agent-prompt-review.md:198-205`) and set the
loading rule this plan follows: discovery indexes stay short, recipes and
inventories load on demand (:95-121). An agent's own `AGENTS.md` and
`personality.md` are pinned at admission as `RunCoreDocumentSnapshot` rows
and enter after the platform instructions and before the conversation
(`docs/standards/agent-documents.md:61-73`).

## Identity and scope

Where UOA SSO is configured, one UOA organisation is one `Organization`
(bound by `Organization.externalOrgId`) and one UOA team is one `Team`
(`Team.externalTeamId`); Nessie stores only its own linkage and extension
data beside them (`AGENTS.md:276-289`; `docs/standards/team-model.md:69,
566-567, 660-662`). A skill row scoped by `organizationId` or `teamId` is
extension data; a skill row that carried a person's profile would not be.

## Natural-language intent is model-judged

`AGENTS.md:162-177`: never detect intent by keywords, regexes or phrase
lists; code acts only on structural facts; fixtures include non-English,
slang and misspelled inputs. A skill therefore has no trigger phrases. Its
selection is either Jev's (chapter 7) or the model's own through
`tool_catalog`; nothing in code reads the person's words.

## Parallel work

- `git log origin/main --since=14.days -- packages/runtime/src worker/src/run/execute docs/standards docs/plans`
  shows ticket types, Clients Meta channels, disclosure and agent-email send
  gates, the sidebar menu component and the outcome-led cooperation plan.
  Nothing touches Jev's client, the decision modules or the catalog beyond
  `#904` ("Clarify initial team approval and Jev classification in
  cooperation plan", `203d4fc04`), which is the `outcome-cooperation.md:30-31`
  wording that new cooperation judgements use the main model.
- `gh pr list --state open` is empty on 2026-09-29.
- One remote branch mentions Jev: `origin/claude/jev-review-fixes`, one
  commit ahead of main ("Fit the prepared call id to OpenAI and keep its
  claim honest", `a7f94fdb7`, 2026-09-26, unmerged). It touches the prepared
  card call, not the decision client; nothing here depends on it.
- Two parallel plans are being written beside this one: **A**, context
  accumulation and fast compaction, which owns the cache-stable prompt
  layout; and **C**, tool preloading, which owns the mechanism that seeds a
  run's active tool set. This plan states where its skill text sits in A's
  layout (chapter 7) and calls C's mechanism rather than adding one (chapters
  5 and 7).
