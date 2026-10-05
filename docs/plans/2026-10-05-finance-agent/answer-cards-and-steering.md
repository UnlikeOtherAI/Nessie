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
4. A message sent while a run is working is not read until the run ends, and
   there is no pause.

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
/** A respondent answered in words; the card took no press. */
answeredInChat: z.boolean(),
```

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

Filled in below once the run-loop seams are pinned; see "Seams".
