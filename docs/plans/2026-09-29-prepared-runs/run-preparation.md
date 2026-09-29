# Run preparation

One step before a run's first model call. It produces the conversation
context, the skill pick and the tool preloads, asks Jev once, keeps one record,
and shows one quiet line. This chapter is the one place that step and its
record are specified; the chapters it draws on say what each input means.

## What it produces

| Output | From | Specified in |
| --- | --- | --- |
| The conversation context: the checkpoint's decisions and cut, or the bounded raw window, plus the calibration ratio | one read of `conversation_context_checkpoints` and the validity aggregate | [conversation-checkpoint.md](conversation-checkpoint.md) |
| The skill pick: at most one skill Jev is sure of, or none | the agent's switched-on skills, when its picker is on | [skills.md](skills.md) |
| The tool preloads: the restored sticky set, the structural picks, the skill's tools, Jev's capability picks | the previous run's `activeToolIds`, the opening sets, history, the skill, Jev | [tool-preloading.md](tool-preloading.md) |

## Where it runs

`prepareRun` lives in `worker/src/run/execute/run-preparation.ts` and is
called from `prepareRunExecution` (`run-setup.ts:84-504`). It starts as soon
as the trigger message and the agent record are in hand (after `:99-109`) and
runs **beside** the reads setup already makes — the MCP and executor toolset
builds (`:250-264`), the conversation load (`:299-310`), recall (`:342-356`)
and the checkpoint read (`:373-382`) — not after them. Its three reads are
independent of one another:

- the conversation context read feeds `loadConversation`, which today runs at
  `:299-310` and now takes the cut and decisions instead of a window size;
- the structural preload sources are database reads (the previous run's row,
  `tool_calls` for history, the skill rows);
- the Jev request goes out immediately and is awaited once, at the **seed
  point**: in `runExecutionAgentLoop` after the catalog is built
  (`agent-loop.ts:114-120`) and the crash restore has run (`:123`), before the
  snapshot the loop is handed (`:136`). A crash restore wins over any pick,
  and preparation is skipped on a resume: the checkpointed active set and the
  run's existing preparation record stand.

**One timeout.** `RUN_PREPARATION_TIMEOUT_MS` = 4,000, measured from the
start of preparation, the figure every run decision uses
(`run-decisions.ts:29`; `orchestrate-one-on-one.ts:76`). Because preparation
runs beside setup work that itself takes hundreds of milliseconds to seconds,
the wait at the seed point is normally nothing. An answer that has not arrived
by the seed point is dropped, never applied later: nothing changes the tool
set or the prompt after the first call.

## One Jev request

The skill question and the capability questions travel in **one** evaluate
request, built from the decision helper's composable halves
([decisions.md](decisions.md)):

- `pickQuestion` over the agent's switched-on skills, with `none`, when the
  picker is on ([skills.md → The picker](skills.md#the-picker));
- `checkQuestions` with one yes/no per capability the run's catalog holds
  ([tool-preloading.md → The Jev pick](tool-preloading.md#the-jev-pick)).

Both share one state: the agent's name and role, the latest message with its
attachment inventory, and the last five turns excerpted to 600 characters —
the window the engagement and one-on-one judges already read
(`engagement-decisions.ts:69-83`; `one-on-one-decisions.ts:158-173`). The
helper packs the questions under Jev's caps; at 23 capabilities and up to 40
skills that is one request. Metered under `systemComponent: 'run-preparation'`.

**In a one-on-one room the request is folded, not added.** The room already
asks Jev once per human turn before any run exists and pins the answer on
`Message.channelDecision` (`orchestrate-one-on-one.ts:256-268`;
`packages/schemas/src/channel-decision-snapshot.ts:18-41`). `questionsFor`
(`one-on-one-decisions.ts:90-123`) gains the skill question and the
capability questions when the input carries the agent's skills and the
organisation's capability list; the reply decision gains `skill?: { skillId,
revision, probability }` and `toolPreload?: { capabilities: [{ id,
probability }] }`; the run reads them from the trigger's snapshot the way it
reads the reply plan (`run-job.ts:256-258`; `one-on-one-plan.ts:25-48`) and
asks nothing. The capability list is static enough to ask about before the
catalog exists — the 21 categories plus `deep-crm`, `connected-apps` and
`local-computers` when the organisation has such rows — and the run
intersects the answer with what its catalog holds. The `one-on-one`
fingerprint is unchanged; a snapshot without the fields is a turn judged
before this landed. The folded usage stays under `one-on-one-replies`.

The engagement call in shared rooms is not folded: it runs before the
answering agent is chosen (`engagement-decisions.ts:98-101`), so those runs
make preparation's own request, in parallel with setup as above.

**Without Jev** — a personal-subscription or local-model run, no Ledger
route, the mock-LLM harness — the helper answers `unavailable` without a
request; the structural sources apply in full and the model chooses skills
through the `skills` capability. Nothing is logged as an error.

**Runs that spend the request:** every conversational run, a trigger's or a
ticket's first wake (no history yet), the Designer DM (verbs preloaded, the
guide behind `open`). Runs that do not: Task Set items (a two-operation
catalog, seeded whole), `history_lookup` and `delegate` sub-agents (parent's
set), crash resumes.

## One record

`run_preparations`, one row per run (`runId @unique`, the side-table shape of
`RunCoreDocumentSnapshot`, `schema.prisma:7659-7672`), written in the same
transaction as the seed, validated by `RunPreparationSchema` in
`packages/schemas`:

```
{ context: { source: 'checkpoint', generation, cutMessageId, leftOut, shortened }
         | { source: 'raw', leftOut }
         | { source: 'resume' },
  tokenRatio: { value, model } | null,
  skill: { skillId, revision, source: 'jev' | 'one_on_one' | 'model', probability? } | null,
  tools: { seeded: string[], bySource: Record<PreloadSource, string[]>,
           dropped: [{ id, source, reason }], shrunk: string[], revision },
  jev: { outcome: 'answered' | 'folded' | 'unavailable', reason?, ms, choices: ChannelDecisionChoice[] } }
```

`choices` is the audit shape every Jev caller records
(`decision-questions.ts:28-37`; `ChannelDecisionChoiceSchema`), so an
operator can tell a confident "no" from an abstention. In a one-on-one room
the row copies the pinned snapshot's answers with `source: 'one_on_one'`; a
redelivered job or a restarted run reads the row, never asks again, and a
resume re-reads the pinned skill revision rather than the skill's current
text. There is no other store: not a `ToolCall` row, not a `TaskEvent`, not a
skill snapshot table.

`Run.activeToolIds` is written at the terminal transition, as the run's
**outcome**; the preparation row is its **start**. The next run's seed reads
the previous run's outcome and this row's `context.generation` decides
whether the shrink runs
([prompt-layout.md → The tool set](prompt-layout.md#the-tool-set)).

## One quiet line

`ThinkingStatusSchema` (`packages/schemas/src/realtime-sse.ts:183`) gains
`prepared`, written by `thinkingRecorder.appendStatus` right after the seed,
beside `checking_completion`. The thought-process dialog
(`admin/src/components/features/channels/ThoughtProcessDialog.tsx`, status
rows at `:236-241`) renders that status from the run's preparation row, which
the run read model returns beside the thinking log:

> Prepared: following *Launch checklist* (0.91) · Projects & tickets and
> Conversation tools ready · conversation from the checkpoint, 14 earlier
> messages shortened.

The skill name links to `/admin/skills/:skillId`, the doorway Rule zero asks
for. A run with nothing picked and nothing seeded draws no line. Nothing about
preparation ever appears in chat, and a wrong pick is silent: the model
ignores a skill that does not fit and never calls a tool it does not need.

## Tests

- `worker/src/run/execute/run-preparation.test.ts`: the request built from
  skills and capabilities, one request under the caps, the folded path reads
  the pin and sends nothing, the timeout drops the answer and seeds the
  structural set, `unavailable` without a lane, the row written with the
  seed, a resume skipping preparation, the shrink running exactly once per
  new generation.
- `one-on-one-decisions.test.ts`: the two question sets present only with
  skills or capabilities in the input; an old snapshot still parses.
- Fixtures in Czech ("hoď mi to do ticketu na boardu Sales"), casual English
  ("can u ping the channel n tell em its done"), misspelled English ("serch
  the knowlege base for the onboarding doc") and one that needs nothing, with
  the header note that the code never reads them
  (`engagement-decisions.test.ts:13-14`).
- The `prepared` line screenshotted headless at 1280 and 390 px on this
  worktree's admin port before the PR is called done.

## Settled by the build (N4)

- **The handle starts in `executeRunJob`**, right before `prepareRunExecution`,
  not inside it: the reads run beside setup all the same, and setup's own
  file stays untouched for the layout work that follows.
- **`jev.outcome` has a fourth value, `skipped`**, with `reason` `off` or
  `structural`, for a run that asked nothing; `context` is `{ source: 'raw' }`
  with `leftOut` optional until the window is token-bounded.
- **The receipt carries `capabilities`** (id and label) so the quiet line
  names them from the record alone; the record is returned beside the thought
  log (`RunThinkingLog.preparation`) rather than by a read model of its own.
- **`Run.activeToolIds` is written in the fenced completed transition**
  (`commitSuccessfulRun`), not beside the `run.timing` event: a run that never
  completed writes none, and the sticky read asks only completed runs.
- **The thought-process dialog renders the line client-side** from the
  record's capability labels through `Intl.ListFormat`; the status chunk
  itself is the plain word `prepared`.
