# Tool preloading

Every agent starts a run holding one tool, `tool_catalog`, and pays two model
rounds per capability before it can call anything — each round a full-prefix
cache miss ([current-state.md → The tool catalog today](current-state.md#the-tool-catalog-today)).
Run preparation seeds the active set before the first call from structural
facts and one Jev question per capability, pins the seed for the run, and
keeps it sticky across the conversation. The sticky rules are in
[prompt-layout.md → The tool set](prompt-layout.md#the-tool-set); this
chapter is what gets seeded and why.

## Opening sets, declared on the tool

Each capability has an **opening set**: the operations most work in it starts
with, in the order the model needs them — DeepCRM's `CORE_TOOLS`
(`deepcrm-routing.ts:23-26`) generalised to every capability, as one
mechanism. A builtin declares membership on its definition, beside `category`
(`packages/runtime/src/builtin-tools-types.ts:15`): `opening: true`. A
category with no opening operations preloads nothing when picked and the
model opens it as today. The Designer's `agent-design` capability is a guide;
its opening set is the identity verbs the run may hold, and the guide stays
behind `open`. Connected apps and local programs have no static set; a
connected app's group is ranked instead (below), and local program operations
enter the catalog only when the run inspects the program
(`worker/src/run/local-program-catalog.ts:56-78`), which is an executor read
this plan does not move ahead of the model. Usage data tunes opening sets
later through the same declaration; there is no second mechanism.

**Budget.** Preloads take at most **half** the catalog budget — 12,000 bytes,
3,000 tokens (`tool-catalog.ts:40-41`), twelve operations — after the sticky
set has been restored whole. The other half stays for the model's own loads,
so a preloaded run is never refused its first `load` with `schema_budget`.
Anything over is dropped in precedence order and the drop is recorded.

## Structural sources

Each is a fact the platform holds, in the sense of `AGENTS.md:169-172`, in
precedence order:

1. **Whole small catalog.** When the run's entire catalog, after policy and
   any temporary context session (`worker/src/run/execute/tool-registry.ts:62-140`),
   fits the half budget, every operation is active from the start. This alone
   closes Task Set items (two operations, `processor.ts:184-188`),
   `history_lookup` (two, `history-lookup.ts:111-115`) and a customer's Clients
   wake.
2. **The sticky set**, restored whole within the full budget before anything
   else (Rule 2).
3. **The picked skill's tools** ([skills.md](skills.md)): exact operation ids
   or `group:<id>` entries, in the skill's priority order.
4. **History.** For a run with an anchor — a trigger (`Run.triggerId`,
   `schema.prisma:4186`), a ticket's work, a Task Set — the operations called
   in the last five completed runs of that anchor, from `tool_calls`, ranked
   by how many of those runs called them, `tool_catalog` excluded.
5. **DeepCRM core**, when the run holds DeepCRM. The routing block then says
   the core operations are loaded and to open `deep-crm` only for another.
6. **A prepared card call's tool** (`agent-loop.ts:384`): one id, since the
   model's follow-up usually needs it.
7. **A `delegate` sub-agent inherits its parent's active set**, intersected
   with the child catalog (`worker/src/run/execute/inline-workers.ts:63-68`).
8. **Jev's picks**, by probability.

The union is deduplicated by id and cut in that order under the half budget;
every drop is recorded with its source and reason (`budget`, `unknown`,
`revision`). A sticky or history id whose descriptor changed is dropped by
the availability-revision check `restoreRunCatalog` uses
(`tool-catalog-adapter.ts:184-189`); an id the run's policy no longer allows
is not in the catalog and is `unknown`. Nothing a preload does can widen what
`authorize` allows (`catalog-dispatch.ts:37-42`).

## The Jev pick

One yes/no per capability the run's catalog holds — at most 24: the 21
categories (`packages/schemas/src/tool-categories.ts:19-284`) plus
`connected-apps`, `deep-crm`, `local-computers`, `agent-design` — in the one
preparation request ([run-preparation.md → One Jev request](run-preparation.md#one-jev-request)):

> Will answering this message need the *Projects & tickets* tools?
> — yes: the person asks for something these tools do, or the work plainly
> needs them; no: it can be answered without them.

with the capability's brief as its description. Per-capability yes/no rather
than a ranking because the capability is the unit the model reasons in, "none"
is a first-class answer, and one request answers all of them.

- **Threshold 0.7** (`TOOL_PRELOAD_MINIMUM_PROBABILITY`): a wrong preload
  costs a few hundred cached tokens per call of one run; a wrong skip costs a
  whole round on the full prompt; nothing about safety turns on it.
- **At most three** capabilities from Jev (`TOOL_PRELOAD_MAX_CAPABILITIES`),
  highest probability first, each contributing its opening set within the
  half budget. Below 0.7 nothing is preloaded from Jev.
- **Connected apps, second stage.** When `connected-apps` is picked, `rank`
  over the run's app groups (label plus summary, batches of 20) and preload
  the top group's operations up to the remaining budget. This second request
  runs only when the first picked that capability. DeepCRM's core set is
  structural and needs no ranking.

**What Jev never decides.** Whether a tool may be called: authorization,
approvals, disclosure and the per-call gates are untouched. A preload is
visibility, exactly as a `load` is.

## A preload is side-effect free

The disclosure rule for connector content does not change. Connector-authored
text that enters the model's context stamps that connector's source scope on
the run:
- a `load`, because the schemas carry the connector's own descriptions
  (`worker/src/run/execute/agent-loop.ts:336-340` → `recordMcpLoadedSources`,
  `worker/src/run/mcp-disclosure.ts:100-117`)
- an `open` of its guide page (`agent-loop.ts:328-331`)
- every call (`mcp-toolset.ts:343-354`; DeepCRM at `deepcrm-call.ts:155-163`)

A preload is a `load`, so it stamps the same way.

What keeps a preload free of visible effect is what it may choose. Preloading
never changes who may read the reply, so a connected-app or DeepCRM group
is preloaded only when its source scope adds nothing to the reply's basis. That
holds when either:
- the destination already implies the scope (`subtractImpliedScopes`,
  `packages/runtime/src/disclosure-reply-basis.ts:118`). Examples: a team
  connector in a room of that team, or a person's own connector in their DM
  with the agent.
- the run's consumed sources already hold it.

Every other app group stays behind the model's own `load`, exactly as today.
The check is structural: it compares scope rows, never content. It applies to
every preload source (Jev, sticky, history and skill), and a group it refuses
is recorded as `dropped: 'disclosure'` in the preparation record.

A crash resume re-records nothing today, because a restored set never went
through `execute` (`tool-catalog.ts:216-225`). `restore` now re-runs
`recordMcpLoadedSources` for the restored ids, so a resumed run carries the
same stamps as the run it continues.

## Pinned for the run

A preloaded operation stays for the run: `release` of a preloaded id is
refused with "preloaded for this run; release what you loaded yourself"
(Rule 1). The set shrinks only at the conversation boundary (Rule 3). A
`schema_budget` refusal names which active ids were preloaded so the model
knows what it cannot release and picks from the rest.

**Preloaded operations without their guide.** The model sees a schema but not
the capability's operating guide, which `open` serves
(`tool-catalog-adapter.ts:147-154`). The run's own block (prompt block 6)
carries one line naming the preloaded capabilities and saying their guides
are one `open` away; the gateway text stays constant so the prefix does.

## By run kind

| Run kind | Structural | Jev | Notes |
| --- | --- | --- | --- |
| PA in its DM, team agent in its per-person DM, Designer DM | sticky, skill, DeepCRM core, prepared call | folded into the one-on-one call | the common case |
| PA presence or team agent in a shared room | sticky, skill, DeepCRM core | preparation's own request, beside setup | |
| `ticket.work`, scheduled, webhook and event triggers | history, sticky, whole-small-catalog when the lent set fits | only on the first wake, when history is empty | the run is on the Ledger route |
| Task Sets, `history_lookup` | whole small catalog | none | |
| `delegate` sub-agent | parent's set | none | |
| Personal-subscription and local-model lanes | all structural sources | none (`decide` is null) | |
| Crash resume | the checkpoint's `activeToolIds` | none | preparation is skipped |

## The seed API

One function in `@nessie/runtime` beside `ToolCatalog`, over deep.agent's
`seedToolSet`:

```ts
export type PreloadSource = 'catalog' | 'sticky' | 'skill' | 'history' | 'deep-crm' | 'prepared' | 'parent' | 'jev'
export type PreloadRequest = { ids: readonly string[]; source: PreloadSource; detail?: { capabilityId: string; probability: number } }
export type PreloadReceipt = { loaded: string[]; bySource: Partial<Record<PreloadSource, string[]>>;
  dropped: Array<{ id: string; source: PreloadSource; reason: 'budget' | 'unknown' | 'revision' }>;
  pinned: string[]; revision: string; schemaBytes: number; schemaTokens: number }
export const seedToolCatalog = (catalog: ToolCatalog, requests: readonly PreloadRequest[],
  budget?: { bytes?: number; tokens?: number; maxOperations?: number }): PreloadReceipt
```

Inputs are ids, never text; a group resolves as `load` does
(`tool-catalog.ts:335-341`); provenance is kept per id; the `sticky` request
is applied within the whole budget and every other request within the half;
seeding a catalog that already has active ids (a crash restore) is a no-op
that returns the current set. The receipt is the `tools` block of the
preparation record.

## Measurement

Read back from `run_preparations` (the receipt), `tool_calls` and
`token_ledger_events`, and from `run.timing`, which gains `catalogRounds`
(model-issued `tool_catalog` calls), `preloadedCount`, `preloadedUsedCount`
and `firstUsefulToolMs` (claim to the first call of anything but
`tool_catalog`). Acceptance in [delivery.md → Measurable wins](delivery.md#measurable-wins):
median `catalogRounds` per tool-using PA turn from about 2 to at most 0.5, a
Task Set item from 1–2 to 0, `preloadedUsedCount / preloadedCount` at 0.5 or
more (below that, the threshold or the opening sets are wrong, and the
number says which capability), and no rise in "outside the active catalog"
refusals.

## Tests

- `@nessie/runtime`: `seedToolCatalog` — the sticky request within the whole
  budget, every other cut at the half in request order, group resolution,
  unknown ids, a no-op on a restored catalog, deterministic byte order for
  the same set from different sources, the half budget never blocking a
  later `load` of the other half, `release` of a pinned id refused.
- Worker unit: the sources over a fake Prisma (`run.findFirst` on the
  conversation key, `toolCall.findMany`), precedence and the drop record, the
  `run.timing` fields, `delegate` and `history_lookup` inheritance, a Task
  Set item that searches on its first iteration with no `tool_catalog` call.
- Mock-LLM: a first turn calling `channel_list` directly succeeds when seeded
  and is refused with "Load channel_list with tool_catalog before calling
  it." when not; a crash resume keeps the preloaded ids and re-records their
  stamps; a team connector's group is preloaded in its team's room, and a
  personal connector's group is not preloaded in a shared room (it is dropped
  with `disclosure`, and the reply's basis is unchanged).
- Cache key: two runs seeded from the same sticky set produce the same
  `promptCacheKey`; a Jev pick that adds a capability changes it exactly
  once, before the first call.

## Settled by the build (N4)

Where the code disagreed with this chapter, the code won and
[docs/standards/run-preparation.md](../../standards/run-preparation.md) says
what is:

- **The whole-small-catalog rule lives inside `seedToolCatalog`**, so every
  caller — the main loop, a `delegate` child, `history_lookup`, a Task Set
  item — gets it by calling the one API; no caller decides it.
- **The disclosure check is a seed option** (`admit`), asked of every id
  from every source, the whole small catalog included, and a refused id is
  recorded once under the first source that asked. Deciding it per request
  in the worker let the whole-catalog request bypass it.
- **Drop reasons are `budget | unknown | disclosure`.** There is no
  `revision` drop across runs: a sticky or history id whose descriptor
  changed is still the same operation, and the model reads its schema fresh
  on every run; only a crash resume mid-transcript needs the revision check
  `restoreRunCatalog` keeps.
- **The receipt carries the seeded `capabilities` by id and label**, so the
  quiet line names them without a second lookup.
- **History anchors on `Run.triggerId` only.** A ticket's work has no run
  column to anchor on today; its anchor joins when one exists.
- **The prompt's one line naming the preloaded capabilities** waits for the
  layout (N3): the run block is prompt.ts's, and the model sees the schemas
  it holds in any case.
- **The default is `structural`**, `off` the escape hatch: a flag whose
  default is off would ship nothing to measure.
