# Run preparation

One step before a run's first model call fixes the tools it holds. It runs
beside the reads setup already makes, is awaited once at the seed point,
keeps one record, and shows one quiet line. Nothing about it appears in chat.
The plan it comes from is
[`docs/plans/2026-09-29-prepared-runs/`](../plans/2026-09-29-prepared-runs/overview.md);
this file is the rule as built. The conversation context and the skill pick
join the same step when their chapters land; what is here today is the tool
seed.

## Where it runs

`startRunPreparation` (`worker/src/run/execute/run-preparation.ts`) is called
in `executeRunJob` as soon as the run's context is in hand, right before
`prepareRunExecution`, so its database reads run beside setup's own. The
handle is settled **once**, at the **seed point** in `runExecutionAgentLoop`:
after the catalog is built and the crash restore has run, before the
snapshot the loop is handed. One budget, `RUN_PREPARATION_TIMEOUT_MS` (4 s),
is measured from the start of preparation, the figure every run decision
uses; a read that has not returned by then counts as empty and is never
applied later, because nothing changes the tool set after the first call.

A **crash resume** skips preparation: the checkpointed active set is restored
by `restoreRunCatalog` and stands, the run's existing record stands, and no
line is drawn. Seeding a catalog that already holds active ids is a no-op by
construction (`seedToolCatalog`).

## The flag

`NESSIE_TOOL_PRELOAD=off|structural|jev`, read once per run
(`readToolPreloadMode`) and listed in
[configuration.md](../deployment/configuration.md). `structural` is the
default and what this file describes; `off` seeds nothing and records that it
did; `jev` adds the capability questions when that chapter lands. The
workers' seeds — a `delegate` child, `history_lookup`, a Task Set item —
follow the run's flag.

## The seed

`seedToolCatalog(catalog, requests, { admit? })` in
`packages/runtime/src/tool-seed.ts` is the one seed API, over deep.agent's
`seedToolSet`. Inputs are ids, never text; a `group:<id>` entry resolves as
`load` does; provenance is kept per id, and the receipt is the `tools` block
of the record.

**Budgets.** The `sticky` request restores within the **whole** catalog
budget (24,000 bytes, 6,000 tokens); every other request fills only what is
left up to **half** of it (`PRELOAD_BUDGET_SHARE`), at most twelve operations
(`PRELOAD_MAX_OPERATIONS`), so a preloaded run is never refused its first
`load` with `schema_budget`. Anything over is dropped in precedence order and
the drop is recorded with its source and reason.

**Sources, in precedence order.** Each is a fact the platform holds:

1. **The whole small catalog** (`catalog`): when every operation the run holds
   fits the half budget, all of it is active from the start. Decided inside
   the seed API, so a `history_lookup` sub-agent, a `delegate` child with a
   small catalog and a Task Set item (two search operations) never spend a
   round on the gateway.
2. **The sticky set** (`sticky`): the previous completed run's final active
   ids in the same conversation key — thread, reply root, agent, principal
   — restored whole, first (Rule 2 below).
3. **The picked skill's operations** (`skill`): the interface exists; the
   skills chapter feeds it.
4. **History** (`history`): for a run with a trigger, the operations called in
   that trigger's last five completed runs, from `tool_calls`, ranked by how
   many of those runs called them, the gateway excluded.
5. **DeepCRM's opening set** (`deep-crm`), when the run holds DeepCRM.
6. **A prepared card call's tool** (`prepared`): one id, since the model's
   follow-up usually needs it.
7. **A `delegate` child's parent set** (`parent`): the parent's active ids,
   intersected with the child's catalog (an id the child cannot hold is an
   `unknown` drop, never an admission).
8. **Jev's picks** (`jev`): the preparation chapter's questions, when it lands.

The union is deduplicated by id and cut in that order under the half budget.
An id the run's policy no longer allows is not in the catalog and is dropped
as `unknown`; a changed descriptor across runs is simply the new descriptor,
which the model reads fresh on every run.

**Opening sets.** Each capability's opening set — the operations most work in
it starts with — is declared on the tool itself, `opening: true` beside
`category` on `BuiltinToolDefinition`, and on DeepCRM's core operations in
the catalog adapter (`DEEP_CRM_CORE_TOOLS`): one mechanism for every
capability, read back through `ToolCatalog.openingSet`. A capability with no
opening operations preloads nothing when picked and the model opens it as
before. Connected apps and local programs have no static set.

**A preload is side-effect free.** A preload is a `load` and stamps the same
connector scope on the run when the model calls it, so a connected app's or
DeepCRM's operation is seeded only when its scope adds nothing to the reply's
basis: the destination already implies it (`computeReplyBasis`, a team
connector in a room of that team, a person's own connector in their DM), or
the run already consumed it. The check is `preloadAdmitsScope`, structural —
it compares scope rows, never content — and is asked of every id from every
source, the whole small catalog included; a refused id is recorded once as
`dropped: 'disclosure'`. Every other app group stays behind the model's own
`load`. Nothing a preload does widens what `authorize` allows: loading grants
nothing, as before.

## The sticky set: four rules, one owner each

- **Rule 1 — fixed before the first call.** After the seed only the model
  changes the set. Preloads are **pinned** for the run: a `release` of a
  preloaded id is refused with "preloaded for this run; release what you
  loaded yourself", so a preload never costs a second miss; a `schema_budget`
  refusal names the `preloadedIds` so the model picks from the rest. A
  release of an operation the model loaded itself takes effect at once.
- **Rule 2 — sticky across the conversation.** A run's final active ids are
  written on its row (`Run.activeToolIds`) in the fenced terminal write that
  completes it; a run that never completed writes none. The next run in the
  same conversation key restores that set whole, within the full budget,
  before any preload is added. Preloaded-but-unused ids are in the final set,
  which is why the row, not `tool_calls`, is the store.
- **Rule 3 — shrinks only at the conversation boundary.** `shrinkStickySet`
  drops every id with no call since the watermark, then the least recently
  called while the set alone exceeds the half budget. The boundary is the
  conversation checkpoint's generation, which the checkpoint chapter brings;
  until then the raw window signals no boundary and the shrink is exercised
  by its tests alone.
- **Rule 4 — stable order by construction.** `snapshot()` sorts the ids, so
  two runs whose sets agree send byte-identical tool arrays.

## One record

`run_preparations`, one row per run (`runId` unique), validated by
`RunPreparationSchema` (`packages/schemas/src/run-preparation.ts`): the
context's source, the skill, the `tools` receipt — `seeded`, `bySource`,
`dropped` with reasons `budget | unknown | disclosure`, `shrunk`, the catalog
`revision`, and the seeded `capabilities` by id and label — and `jev`, whose
outcome is `skipped` with its reason while preparation asks nothing. Written
with the seed, before the first call; read by the thought-process dialog.
There is no other store.

## One quiet line

`ThinkingStatusSchema` has `prepared`, written by the thinking recorder right
after a seed that admitted anything; a run with nothing seeded draws no line.
The thought-process dialog reads the run's record beside its log
(`RunThinkingLog.preparation`) and renders the status as one line naming the
seeded capabilities — "Prepared: Projects & tickets and Conversation tools
ready." — or, before the record is read, that the tools were prepared.
Nothing about preparation ever appears in chat.

## Measurement

`run.timing` gains `catalogRounds` (model-issued `tool_catalog` calls),
`preloadedCount`, `preloadedUsedCount` (distinct preloaded operations the run
called) and `firstUsefulToolMs` (claim to the first call of anything but the
gateway; null when there was none), from the loop's own dispatch. The
acceptance numbers are in the plan's delivery chapter.

## Tests

- `packages/runtime/test/tool-seed.test.ts`: the whole small catalog; the
  sticky request within the whole budget while the rest is cut at the half in
  request order; group resolution and unknown ids; the no-op on a restored
  catalog; byte-identical tools from different sources; a pinned id refusing
  its release and named in a budget refusal; the shrink's two rules.
- `worker/src/run/execute/run-preparation.test.ts`: the sources over a fake
  Prisma with their precedence and drop record, the conversation key, the
  app-group admission in a shared room, a DM and after a read, a resume, the
  flag off and a read that misses the budget.
