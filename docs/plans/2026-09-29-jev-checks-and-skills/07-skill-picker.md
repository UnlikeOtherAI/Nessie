# How a skill enters a run, and the skill picker

An agent with skills switched on gets one of them into a run in one of two
ways. With the **picker on**, Jev chooses one skill or none before the first
model call, and a sure pick loads that skill and has its tools ready. With
the picker **off**, or when Jev is unsure or unavailable, the model sees a
`skills` capability in `tool_catalog` and chooses for itself. The picker is a
per-agent setting a person flips on the agent page — and one the agent may
flip for itself, through a tool, when a person tells it to or when it judges
the switch would help.

## Where a skill's text sits in the prompt

Agent A owns the cache-stable layout; this is what the skill asks of it.

- **A skill picked at admission** rides as its own `system` message
  immediately after the fixed anchor, in the slot the run-admission
  injections already use — memory, checkpoint notes and the Designer's
  catalogue (`worker/src/run/execute/run-job.ts:494-515`;
  `worker/src/run/execute/prompt.ts:251-256, 274-287`). It is covered as a
  new provenance component, `skill_instructions`, added to
  `ProviderInputSourceAdapter` (`worker/src/run/execute/provenanced-provider-input.ts:8-27`),
  and the completion review's label filter leaves it out as it leaves out
  persona configuration (`worker/src/run/follow-up-review.ts:52, 62`). Its
  content is the skill's `instructions` and, when the skill has `rules`, a
  short "Rules of this skill" list — never its description, never the
  directory. **It never changes within a run:** it is written at admission
  from the pinned revision and a resume re-reads the pin. The anchor is never
  touched (`prompt.ts:303-307, 319-321`).
- **A skill the model loads mid-run** arrives as the `skill_load` tool's
  result, after the anchor like any tool result, and is pinned then. It is
  the same text; only the message it rides in differs.
- **Skill descriptions never enter the fixed system prompt.** They live in the
  `skills` capability's guide, read only when the model opens it; the
  gateway carries one bounded brief per capability, which is a tool
  descriptor, not the anchor (`packages/runtime/src/tool-catalog.ts:79-85,
  135-147`). This follows the prompt review's rule that discovery indexes stay
  short and material loads on demand (`docs/plans/2026-09-27-agent-prompt-review.md:95-121`).

## The `skills` capability

A new `TOOL_CATEGORIES` entry, `skills` (`packages/schemas/src/tool-categories.ts`;
every category must be used, `packages/runtime/test/builtin-tool-categories.test.ts:56-63`),
label "Skills", brief "Skills this agent may follow: named ways of doing a
kind of work. Open to see them; load one to follow its instructions and have
its tools ready." Two builtins in it:

- `skill_load({ skillId })` — `safe: true`. Appends the skill's instructions
  as its result, pins the skill on the run, and hands the skill's `toolIds`
  to agent C's seeding mechanism (below). Refuses a skill not switched on for
  this agent, and a second skill in one run ("this run follows *X*; finish or
  say why another is needed") — one skill per run keeps the prompt's shape
  stable and the pin single; a run that genuinely needs two is the open
  decision in chapter 8.
- `skill_picker_set({ enabled, reason })` — the agent's own switch, below.

The capability's guide lists the agent's switched-on skills as entries
`{ id: 'skill:<slug>', summary: name, guide: description }`, built in
`worker/src/run/tool-catalog-adapter.ts` from the run's `AgentSkill` rows and
passed as `additionalGuides` (`:174`), paged by `open` like every guide
(`tool-catalog.ts:279-296`). Fifty skills at 300 characters is 15 KB of guide,
read in pages, never in the anchor. An agent with no skill on has no `skills`
capability and pays nothing.

## Tools ready: agent C's `seedToolCatalog`

A skill declares `toolIds`. This plan does not seed a run's active tool set;
agent C's plan owns that mechanism (`docs/plans/2026-09-29-tool-preloading.md`
§8) and this plan calls it. Today the active set starts empty and fills only
through `tool_catalog load` or a checkpoint restore (`tool-catalog.ts:110,
216-225, 344-370`; `worker/src/run/tool-catalog-adapter.ts:184-189`), and
`TemporaryContextSession` is a scope limit, not a seed
(`worker/src/run/execute/tool-registry.ts:134-139`). C's API is
`seedToolCatalog(catalog, requests, budget?) → PreloadReceipt` in
`@nessie/runtime`, where a request is `{ ids, source }` with ids being
operation ids or `group:<id>` entries in priority order. What this plan does
with it:

- **At admission**, a picked skill contributes one request `{ ids:
  skill.toolIds, source: 'skill' }` to the list `resolveRunToolPreload`
  gathers; C orders sources catalog, skill, sticky, history, deep-crm,
  prepared, parent, jev, so a skill's tools go in before any Jev capability
  pick and combine with it by union. The receipt records what was loaded
  and dropped, with `skill` as the source.
- **Mid-run**, `skill_load` cannot seed — seeding runs once, and a catalog
  with active ids is a no-op — so it calls `ToolCatalog.load` with the
  skill's ids, which is what the model would do next anyway, under the same
  budget refusal.
- **The cap.** Preloads take at most half the schema budget — 12 KB, 3,000
  tokens, twelve operations — cut in request order. A skill's `toolIds` are
  therefore capped at twelve in its own priority order (chapter 5), and a
  skill that wants a whole group names `group:<id>`. A skill that wants the
  model to start with *only* its tools does not get that from preloading;
  a temporary context session is the restriction (`tool-registry.ts:134-139`)
  and no skill in this plan asks for one.
- **Sticky sets.** C keeps a conversation's active set across runs
  (`Run.activeToolIds`) and shrinks it only at agent A's compaction
  boundary, so a skill's tools stay ready in the follow-ups of the run that
  loaded them without a second seed.

Until C's PR 1 lands, `skill_load` and the admission path both call
`ToolCatalog.load` directly. A skill's tool the agent's policy does not allow
is not in the catalog and is dropped `unknown` with a line in the thought
process; nothing is granted.

## The picker

### The setting

`Agent.skillPickerEnabled Boolean @default(false)`. Per agent, because the
scope update makes it the agent's; there is no organisation or team level in
this plan — a `ScopedSetting` lock ("no agent in this team may use the
picker") is possible later and **flagged** in chapter 8. Default off: the
picker costs one Jev request per run start and is only useful once an agent
has several skills.

**A person flips it** in the agent page's Access tab › Skills section, first
row: "Let Jev choose a skill for each turn", a `Switch` with a description
line ("Before each turn, Jev reads the request and picks one of this agent's
skills, or none; without it the agent chooses for itself") and a state line
drawn from the last audit row: "On since 29 Sep — turned on by the agent
itself: *eleven skills are on and it kept loading the wrong one*". The
`ModelTiersSettings` switch is the template (`admin/src/components/features/model-tiers/ModelTiersSettings.tsx:158-162`).
Authority is `assertAgentFieldAuthority` (`docs/standards/agent-ownership.md:63-77`),
the same as any agent field.

### The agent's own switch: `skill_picker_set`

The tool calls the same service the switch calls — the mirror rule of
`docs/standards/personal-assistant-tools.md` — and acts as one of two things:

1. **As the person who asked.** When the run has a live requester
   (`liveRequester` in the loop's authorization input,
   `worker/src/run/execute/agent-loop.ts:191`), the write is that person's,
   and passes or fails `assertAgentFieldAuthority` exactly as their own press
   of the switch would. A person who may not edit the agent gets the route's
   sentence back as the tool's error, and the model says so.
2. **As the agent, for itself.** When there is no live requester, or the
   requester may not edit the agent, and the agent judges the picker would
   help, the write is a **self-preference**: actor kind `agent`, on its own
   row only, this one field only.

**Is this a protected key? No, and here is why.** Protected policy keys are
those whose write widens what an agent may do — the protected builtins and
MCP tools that `assertGenericAgentToolPolicyInput` refuses on a generic
update and that only their specialist grant service may set
(`packages/team-admin/src/agent-tool-policy-core.ts:83-115`;
`docs/standards/agent-ownership.md:79-107`; `CLAUDE.md`, "Conversational
Agent Designer access"). The picker widens nothing: a sure pick can load only
a skill a person already switched on for this agent, a skill grants nothing,
and the tools it asks to have ready are authorized on every call as before.
Turning the picker on changes *how the agent chooses among what it already
has*, and costs one Jev request per run. That is a preference, in the class
of an agent's speaking style, not a grant. The structural limits on the
self-write make it safe to say so:

- only `skillPickerEnabled`, only on the calling agent's row;
- only when the agent has at least two skills switched on (a picker over one
  skill is what `skill_load` is for), a structural fact the service checks;
- never on a system-managed agent (`SYSTEM_AGENT_IMMUTABLE`);
- at most once per run, in either direction;
- and `reason` is stored as the agent's own words, at most 200 characters,
  shown to people and judged by nobody — no code reads it.

**The audit row.** `agent.skill_picker.updated { agentId, enabled,
actorKind: 'person' | 'agent' | 'designer', actorId, cause: 'asked' |
'own_judgement' | 'proposal', reason?, runId? }`, written in the service's
transaction (`packages/db/src/audit-chain.ts:126`) and paired with the
`agent.updated` realtime push, so an open agent page redraws the state line
at once. The vocabulary entry goes beside `agent.tool_access.updated`
(`packages/schemas/src/governance.ts:233-243`).

**What the person is told when the agent turns it on itself.** Three
places, none of them a push:

- **In the conversation, that turn.** The tool's result tells the model to
  say it in one line in its reply — "I've turned on my skill picker: with
  eleven skills on I kept loading the wrong one" — the truthful-reporting
  rule the completion judge enforces (`packages/runtime/src/run-decisions.ts:116-127`).
  A background run with nobody live says it where its answer lands.
- **On the agent's page**, the state line above, from the audit row.
- **In the agent page's Activity tab**, as the audit row, for an owner who
  was not in the conversation.

A push alert to the owner is deliberately not proposed — an alert on every
self-preference would be noise — and is **flagged** in chapter 8 in case
Ondrej wants one.

**Turning it off.** The person's switch; the agent's own
`skill_picker_set({ enabled: false, reason })` under the same two authorities
and the same once-per-run limit; an organisation owner or admin, who may
always edit the agent. Off takes effect on the next run; a run that already
picked keeps its pin.

### When the picker runs

At run admission, after the tool selection is known
(`worker/src/run/execute/run-setup.ts:97`) and before the first `runMain`
(`agent-loop.ts:114-136` builds the catalog just before it), when all of
these hold: the agent has at least one skill switched on; `skillPickerEnabled`
is true; the run has a Jev lane (chapter 2, "The lane"); and the trigger
message carries no pinned pick already (below). Then:

```ts
pickOne(ctx('skill-picker'), {
  instructions: 'Which of these skills, if any, should the agent follow for this turn? '
    + 'Choose a skill only when the request is the kind of work it describes.',
  options: skills.map((skill) => ({ id: skill.id, text: `${skill.name}: ${skill.description}` })),
  none: 'None of them: the request is not the kind of work any of these skills describes.',
  state: {
    agent: `${excerpt(agent.name, 120)}: ${excerpt(agent.role, 250)}`,
    latest_request: excerpt(trigger.content, 4_000),
    recent_messages: recent.slice(-5).map((m) => ({ ...m, content: excerpt(m.content, 600) })),
  },
  minimum: 0.8,
})
```

The state is the window the engagement judge reads
(`packages/runtime/src/engagement-decisions.ts:69-83`); the threshold is the
room-level 0.8, because a wrong pick costs a few thousand tokens of
instructions the model can ignore, and a wrong `none` costs nothing the model
cannot recover through the capability. A `sure` skill is loaded (instructions
after the anchor, tools to C, pin written); `sure none`, `unsure` and
`unavailable` all leave the run to the model and the `skills` capability. More
than forty skills on one agent go through `rank` in batches and the top one
through `pickOne`; nothing in this plan expects that.

### In a one-on-one room

A one-on-one room already asks Jev once per human turn, before any run
exists, and pins the answer on the message
(`packages/runtime/src/one-on-one-decisions.ts:131-202`;
`worker/src/run/orchestrate-one-on-one.ts:204-275`). The picker's question
folds into that evaluation rather than adding a second request: `questionsFor`
gains a `skill` choice when the input carries the agent's switched-on skills
and the picker is on, the reply decision gains optional `skillId` and
`skillRevision` beside `earlierMessageId` (`packages/schemas/src/channel-decision-snapshot.ts:29-39`),
and the run reads the pick from the trigger's `channelDecision` the way it
reads the reply plan (`worker/src/run/execute/one-on-one-plan.ts:25-48`;
`run-job.ts:256-258`) and never asks again. The `one-on-one` fingerprint is
unchanged: a snapshot without the field is a turn judged before this landed.
Every other room asks at admission as above. The question is built with
`pickQuestion` and read with `readPick` (chapter 2, "The composable
pieces"), so the folded and the admission path ask the same words. Agent
C's plan folds its capability questions into the same evaluation and pins a
`toolPreload` block on the same reply decision (its PR 4); the two land as
one extension of `questionsFor` and one of the snapshot schema, whichever
PR is second adding its field beside the first's.

### Pinning

`run_skill_snapshots { runId, skillId, revision, source: 'jev' |
'one_on_one' | 'model', probability? }`, `@@unique([runId])`, written in the
same transaction as the load, the pattern of `RunCoreDocumentSnapshot`
(`docs/standards/agent-documents.md:61-66`; `schema.prisma:7659`). A resume
or restart re-reads the pin and the pinned revision, never the skill's
current text; a redelivered decide job in a one-on-one room reads the
message's snapshot. The Jev `choices` ride in the snapshot's `probability`
and in the tool-call metadata for the thought process. A skill edited after
the pin affects only new runs, as a republished `AGENTS.md` does.

## What the person sees

- **Thought process**, first line: "Following skill: *Launch checklist*
  (picked by Jev, 0.91)" / "(loaded by the agent)" / "(from this
  conversation's plan)", linking to `/admin/skills/:skillId`. A `none` or an
  unsure pick draws nothing; the tool-call metadata keeps the choices for
  the run's page.
- **Agent page › Access › Skills**: the picker row with its state line, then
  the skill rows.
- **Admin › Skills › a skill**: "Agents following this skill".

## Fixtures and tests (PR 5)

- `packages/runtime/test/skill-picker.test.ts`: the question and options
  built from skills, `none` offered, sure / unsure / none / no lane, the
  forty-skill batch path; requests and options in Czech, slang and
  misspelled English, with the header note that the code never reads them
  (`engagement-decisions.test.ts:13-14` is the model).
- `one-on-one-decisions.test.ts`: the `skill` question present only with
  skills and the picker on; the pick in the decision; an old snapshot
  without the field still parses.
- `worker`: admission loads the pinned skill's text after the anchor with
  provenance `skill_instructions`; the anchor's cache key is unchanged with
  and without a skill; a resume re-reads the pin; `skill_load` refuses a
  second skill and a skill not switched on; `skill_picker_set` as the asker
  (allowed, refused), as the agent (two skills on, one skill on → refused,
  system agent → refused, twice in a run → refused), the audit row's fields.
- Admin fixture suite `test:e2e:skills`: the picker row on and off with its
  state line for each `actorKind`, at 1280 and 390 px.
- Mock-LLM (`docs/mock-llm-harness.md`): the harness has no Jev, so the
  picker's lane is null there and every scripted run takes the capability
  path; one scenario asserts the model's `skill_load` pins with
  `source: 'model'`.
