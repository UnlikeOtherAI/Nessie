# Answer cards and steering

Slices 1 and 6 of the [finance agent plan](overview.md). How a person answers
an agent in the middle of long work, and how they talk to it while it works.

## What exists

- `card_post` with a closed block vocabulary, up to four actions, and
  `wait: true`, which parks the run in `waiting_input`; the press writes a
  real `user` message and starts the continuation run.
- `input` blocks: `text`, `textarea`, `number`, `select`, `checkbox`, `date`.
  `select` is one choice from a dropdown. `chips` display only.
- A typed answer can take a *prepared* button, in a one-on-one room, on a card
  that is not waiting, when Jev is 0.95 sure (`orchestrate-card-answer.ts`).
- `todo_start` and `todo_step_update`, and a chat card that says "3 of 9
  steps finished".
- Stop, Continue and Restart on a run; crash-resume in place.

## What is missing

1. No multiple choice, no lettered options, no "type your own answer".
2. A person who types instead of pressing a **waiting** card gets silence:
   the parked run holds the conversation's slot and their message pends
   behind it.
3. A step has no count, and the chat card shows no steps.
4. A message sent while a run is working is not read until the run ends.
   Stop keeps nothing: it writes no checkpoint, so there is no pause.
5. A waiting card that expires leaves its run parked for good. The sweep
   flips the card and nothing else; an expired approval ends its run, an
   expired card does not. Neither expiry nor cancel publishes `card.updated`.
6. The press body caps every string at 4,000 characters, while a `textarea`
   may declare 100,000 (the mail card does), so a long answer is refused.

## 1. The `choice` block

A tenth block in the closed vocabulary. It is a question with listed answers,
which a `select` input is not: a dropdown hides the options a person is
choosing between, takes two presses, and cannot take several.

```ts
// packages/schemas/src/agent-card-choice.ts
export const AGENT_CARD_MAX_CHOICE_OPTIONS = 12
export const AGENT_CARD_OWN_ANSWER_MAX_CHARS = 500

export const AgentCardChoiceBlockSchema = z.object({
  type: z.literal('choice'),
  key: AgentCardKeySchema,
  /** The question, as a person would be asked it. */
  label: z.string().trim().min(1).max(200),
  mode: z.enum(['single', 'multiple']),
  options: z.array(z.object({
    value: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(200).optional(),
  }).strict()).min(2).max(AGENT_CARD_MAX_CHOICE_OPTIONS),
  /** "Type your own answer". On unless the agent turns it off. */
  allowOwnAnswer: z.boolean().optional(),
}).strict()   // + option values unique
```

Rules added to `AgentCardSpecSchema`:

- a choice's `key` shares the field-key namespace with `input` and `secret`;
- a card with a choice needs an action with `submits: true`, as a card with
  inputs does;
- a choice is always answered when its card is submitted. An agent that wants
  it optional adds an action that does not submit.

A choice is not allowed inside `details`, and a card with `prepared` actions
may not carry one, for the reasons inputs may not.

### Values

The press body and the stored resolution carry a choice's answer in two
places, so that what a person typed is never confused with an option's value:

```ts
// AgentCardRespondBodySchema
values: z.record(z.union([
  z.string().max(4000), z.number(), z.boolean(),
  z.array(z.string().max(120)).max(AGENT_CARD_MAX_CHOICE_OPTIONS),   // new: a multiple choice
])).optional(),
/** Key → the person's own words for a choice that allows them. New. */
ownAnswers: z.record(z.string().trim().min(1).max(AGENT_CARD_OWN_ANSWER_MAX_CHARS)).optional(),

// AgentCardResolutionSchema gains the same array arm, and
ownAnswers: z.record(z.string()),
```

Validation at the press, when the action submits:

| Mode | Accepted |
| --- | --- |
| `single` | Exactly one of: `values[key]` equal to an option's value; `ownAnswers[key]`. |
| `multiple` | `values[key]` an array of distinct option values, possibly empty, and optionally `ownAnswers[key]`; at least one of the two non-empty. |

`ownAnswers[key]` is refused when the block set `allowOwnAnswer: false`, and
passes the same secret interception as a plain input
(`SECRET_INTERCEPTED`).

The string arm's bound becomes `AGENT_CARD_MAX_INPUT_CHARS`; each field's own
`maxLength` is already enforced by `validateAgentCardSubmission`. That closes
gap 6.

### What the press writes

The response message says the answer in words, one line per field, with
option **labels**, not values: `Which are business expenses?: Makita drill —
£189.00, Printer ink — £41.50`, and an own answer in quotation marks. The
card's state note in later runs says the same, and names option values in
brackets so the agent can act on them.

### Quick answer

A card whose only field is one `single` choice is answered by pressing an
option. The admin sends that card's first submitting action with the value;
the action's own button is not drawn. This is a rendering rule decided from
the card's structure, not a second press path: the body is the ordinary one
and the server does not know the difference.

### Tool description

`card_post`'s description gains, in this order: use a `choice` for any
question with listed answers; `single` or `multiple`; two to twelve options;
leave `allowOwnAnswer` on; put the recommended option first and say why in
its description; one question per card unless the answers depend on each
other; `wait: true` when the work cannot go on without the answer.

## 2. A typed reply answers a waiting card

**Rule.** In a conversation whose only person is the one talking and whose
agent is the card's, a top-level message from a respondent, sent while that
agent's run is parked on a `wait: true` card, resumes the run with that
message as the answer.

- It is structural. Nothing reads the message to decide whether it is "an
  answer": in that room the waiting agent is the only one it can be for. A
  room with other people or other agents keeps today's behaviour, because
  there the question "who is this for" is a judgement.
- The card is claimed by the same conditional UPDATE a press makes, so a
  press racing the message has one winner. `AgentCard.responseMessageId` is
  the typed message.
- A card that words can answer — choices and plain inputs only — closes as
  `resolved`, with no values, and reads **Answered in chat**.
- A card that words cannot answer — it has a `secret` block, or it is a
  sign-in or executor-review card — closes as `cancelled`, and reads
  **Closed — answered in chat**. The agent reads what the person said and
  posts the card again if it is still needed. A password typed into the chat
  is still intercepted there, as it is today.
- The continuation's note says which happened, in a server-written line, so
  the model does not treat a cancelled password card as a password.

```ts
// AgentCardPresenterSchema gains
/** A respondent answered in words; the card took no press. Null otherwise. */
chatAnswer: z.object({ byName: z.string().nullable(), at: z.string() }).strict().nullable(),
```

A typed answer has no action, so `resolvedActionKey` stays null and the
presenter's `resolution` stays null; `chatAnswer` is what the card shows.

**Where.** The top-level transaction of `createThreadMessage`
(`api/src/services/message-create.ts`) — the API, because
`resumeSuspendedRun` lives only there. It reuses the claim-and-resume block
of `respondToAgentCard` (`agent-card-response.ts` :299-386) with the typed
message as `responseMessageId`, skips `enqueueOrchestrateDecide` as a press
and `ticketWorkSteer` already do (or `resolveCardResponseDecisions` queues a
second reply), and publishes `card.updated` after commit. Ticket-work threads
keep their own steer. The continuation must be shown the typed message: a run
parked on a card inside a reply thread reads a root-scoped window, so the
test covers a card in the main chat **and** one under a reply.

**An expired waiting card ends its run**, the way an expired approval does
(`approvals.ts` :407-443): `sweepExpiredAgentCards` terminalises the run that
waits on the card, with a stop notice that says the question expired, so the
conversation's slot is free and pending messages drain. It does not wake the
agent; a person's next message starts an ordinary run. Expiry and cancel now
publish `card.updated`.

The existing typed path for prepared buttons is unchanged; it is for cards
that do not wait.

## 3. Counted progress

```ts
// packages/schemas/src/agent-todos.ts
export const AgentTodoStepProgressSchema = z.object({
  done: z.number().int().min(0).max(1_000_000),
  total: z.number().int().min(0).max(1_000_000).optional(),
  failed: z.number().int().min(0).max(1_000_000).optional(),
  /** What is counted, in the person's language: "found", "invoices". */
  unit: z.string().trim().min(1).max(24).optional(),
}).strict()

// AgentTodoStepRecordSchema gains
progress: AgentTodoStepProgressSchema.nullable(),
```

`todo_step_update` takes an optional `progress`. A count is a structural
fact, so the private-checklist rule that withholds a *note* after the agent
has read restricted sources does not withhold it; `unit` is words and is
withheld with the note.

The chat card shows the steps ([ui.md](ui.md) §6). It refetches on the
realtime event it already listens to.

## 4. Steering

### A message reaches a working run

**Rule.** In a conversation whose only person is the one talking, a top-level
message from the run's requester, sent while that agent's run is `running`,
is given to that run at its next dispatch boundary as a user turn. The run's
one final message answers everything; no second reply run starts.

Today the message is stored as a `RunThreadPendingMessage` and drained after
the run ends. The change is who drains it.

- **Where.** After `markDispatchBoundary(null)` in
  `worker/src/run/agentic-loop.ts` (:521), beside the existing user-role
  `loopNudge`, and never on a re-entry pass (:293).
- **Claim.** Under `acquireThreadRunLock`, the run takes the pending rows for
  its own agent and thread that its requester wrote and that are ordinary
  messages — not drain-alone, override, credit-cap or another sender's rows.
  The claim and the crash checkpoint that contains the injected turn commit
  together: a crash before it leaves the rows pending, a crash after it finds
  them in the transcript, and either way the agent answers once.
- **Admission.** The turn enters through the same disclosure admission and
  `ConsumedSourceSink` feed that `loadConversation` gives a trigger message
  (`prompt.ts` :385-516), attachments included, as a new arm of the closed
  provenance union (`provenanced-provider-input.ts`).
- **No judgement.** The orchestrator already decided this message is for this
  agent when it pended it; nothing reads its content again.
- **Marker.** The 👀 working marker is painted on the message when it is
  claimed.
- Budgets do not reset.

### Pause

Stop abandons: it writes no checkpoint and discards crash state. **Pause**
keeps the run's place.

- `POST /api/runs/:runId/pause`, authorised exactly as cancel is, sets a
  flag the loop reads at the same boundary as the cancel probe
  (`checkCancelled`, `run-loop-lifecycle.ts` :51-57).
- The loop then takes the existing wind-down handover (`run-stop.ts`
  :156-159, :209-212) with `stopReason: 'paused'`: a checkpoint, and a notice
  stamped `metadata.runStop = { runId, stopReason, checkpointId, continuable:
  true }`. The existing **Continue** button resumes it
  (`run-continuation.ts` :110-132), and so does a reply.
- A parked or queued run has nothing to pause; the route answers `409`.

### Two hours of work

Interactive runs never continue themselves, and a run is about forty minutes
of work on the default budget. Nothing clamps `runLimits`, and only a
blueprint can set them. The CFO blueprint sets a two-hour wall clock
([its chapter](xero-evidence-and-cfo.md)); the purchase register is the
resume state when a run does stop; Continue and a typed reply both pick up
its checkpoint.

## Seams

| What | Where |
| --- | --- |
| Block and spec schemas | `packages/schemas/src/agent-card.ts` (`InputBlockSchema` :174-226, spec rules :300-318) |
| Press body and result | `packages/schemas/src/agent-card-message-schema.ts` (:58-64), parsed at `api/src/routes/agent-cards.ts` :60 |
| Value validation | `validateAgentCardSubmission`, `packages/team-admin/src/agent-card-values.ts` :59-119, via `prepareResponse` (`api/src/services/agent-card-response.ts` :86) and `validateSubmission` (`api/src/services/agent-cards.ts` :348); `422 CARD_INVALID_VALUES`, then `422 SECRET_INTERCEPTED` |
| Response message text | `renderAgentCardResponseText`, `packages/team-admin/src/agent-card-presentation.ts` :94-118 |
| The note later runs read | `buildAgentCardStateNote`, same file :172-208; loaded at `worker/src/run/message-cards.ts` :19 |
| Plain-text twin of a card | `renderAgentCardPlainText` |
| The parked-run claim | `claimThreadRunOrPend` (`worker/src/run/orchestrate-dispatch.ts` :105); `waiting_input` counts as active (`packages/db/src/thread-run-claim.ts` :8-13) |
| The typed path for prepared buttons | `worker/src/run/orchestrate-card-answer.ts` (`loadAnswerableCard` :34-83; it requires **no** `waitRunId`) |
| Card sweep | `api/src/services/agent-card-sweep.ts` :11-34 |
| `card.updated` | `packages/schemas/src/realtime-ws.ts` :98-103; the admin invalidates `agentCardKeys.card` (`facades/agents/realtime.ts` :295-300) |
| To-do step tool | `worker/src/run/pa-tools/todos.ts` :66-71; definition in `packages/runtime/src/builtin-todo-tools.ts` |
| To-do chat card | `admin/src/components/features/channels/TodoProgressCard.tsx`; steps are drawn today only by `agents/todos/TodoInstanceCard.tsx` :97-134; realtime `agent.todo.updated`, key `agentTodoKeys.card(todoId)` |
| Cancel probe and stop | `agentic-loop.ts` :241, :285, :535; `cancel-stop.ts` (`finalizeCancelledRun`) |
| Budgets | `resolveEffectiveRunBudget`, `worker/src/run/run-budget.ts` :78-95 |
