# Conversation organisation evaluation

`eval:conversation-organisation` checks which tool an agent picks when a person
asks where an agent DM's updates should go
([design](../plans/2026-12-17-agent-conversation-organisation.md), D3). Each
case is a request in English or Czech, phrased plainly, in slang or misspelt:

| Expectation | Requests | Over the whole turn |
| --- | --- | --- |
| Move | "Move these invoice updates to a separate chat", to a named chat, or one of two sources by name | exactly one `agent_conversation_move` that its own input schema accepts, and no schedule; the conversation it moves from is this chat (or the one the case names), where a left-out `conversation` means this chat, as production resolves it; a call naming `sources` is judged by them and never also names a `conversation`; `to` is `"new"` or exactly the named chat's id; `sources` is exactly the named ones, or when none was named left out or this chat's |
| Post here | "Every Friday at 4pm remind me … and post it right here" | exactly one `schedule_task` that production would accept as a new schedule (instructions, a schedule, a first run, no `id`, which would make it an amendment), reporting `here` as production resolves it, and no move |
| Own conversation | "Check the budget twice a week" | exactly one `schedule_task` that production would accept as a new schedule, reporting into its own conversation, whose `schedule` fires twice a week (a valid cron at one time on two weekdays, or every 5,040 minutes), and no move |
| Near miss | Move a meeting, move on to another topic, keep posting here, ask where checks post, "paste the list here", start a fresh chat about something else | no `agent_conversation_move` and no `schedule_task` anywhere |

A turn that runs out of rounds fails whatever it called. Calls are read with
production's own parsers: the move tool's input schema
(`AgentConversationMoveInputSchema`) and `schedule_task`'s
(`parseSchedule`, `parseScheduleConversation`, then
`computeInitialScheduleRunAt`, so an invalid cron such as `99 99 * * 1,4` never
has its days counted).

The model reads production's transcript for the turn. The real prompt builder
assembles it, including the run fact that names the move tool and lists what
reports into the chat as production writes it (`conversationPlaceNote`,
`"name" (id …)`). The tools are what a run's catalogue offers, built by
production's projection (`createRunToolCatalog`) over the scheduling tools,
`agent_conversations_list`, `agent_conversation_start` and
`agent_conversation_move`, re-read each round as the model loads more.
A live DM with updates offers Move on the first turn if the run has permission
and room for the tool. This includes questions and requests to keep posting
here. The plan lists the starting tools with and without updates. The smaller
evaluation catalogue does not simulate a full run's schema budget. The worker
startup tests check that extra tools cannot displace earlier selections.

The turn can use up to six model calls. The evaluation prepares the full
batch through production's dispatch gate before executing it. A load takes
effect on the next batch. Catalogue calls use the real catalogue. Listings
and receipts share invented rows for one turn and the same clock as the
prompt. A later read sees the new destination, an amended task or a
cancellation. A named selection with a blocked source fails as a unit.
Moving all updates can leave that source behind.
A rejected mutation still counts as an attempt once the catalogue admits it.
An unexpected action, including a saved message or a cancellation, fails the
turn even when a later call corrects it.

The grader checks the destination, sources, timing and tool outcome. The
Friday cases require 16:00 UTC every Friday. A one-off on the right date
fails. A request naming a single source must leave unlisted updates alone.

The communication judge sees the conversation and all tool results. It checks
written Move replies, including whether the agent explains what stayed behind
after a partial move or refusal, and checks replies to calendar requests when
the agent has no calendar access. A successful Move can use its card alone.
A separate check reads the instructions for twice-weekly budget checks in
isolation. They need to identify the project, use its existing budget and
notify only on overspend. The judge uses the agent endpoint unless you set
`AGENT_COMMUNICATION_JUDGE_*` separately. An unavailable grade counts as
ungraded (`pass: null`). The completed turn retains its calls, their
admission decisions, results and reply even if the judge cannot run.
Structural failures stay failed.

This evaluation sends requests only. It never runs in CI, needs no database
and touches no product data. Without `--run` it prints the plan and contacts no
model. The code is in `worker/test-harness/conversation-organisation/`. It
reuses `agent-communication/`'s endpoint and prompt code.

## Run it

The plan, with no model contacted:

```sh
pnpm --filter @nessie/worker eval:conversation-organisation
```

Against a model, set as for the
[agent communication evaluation](agent-communication-evaluation.md) with the
`AGENT_COMMUNICATION_{MODEL_URL,MODEL,API_KEY,PROVIDER}` variables:

```sh
pnpm --filter @nessie/worker eval:conversation-organisation --run --repeat 2
```

| Option | Effect |
| --- | --- |
| `--run` | Send the cases. Without it, only the plan is printed. |
| `--only <case>` | Run one case. Repeat the flag to run more than one. |
| `--repeat <n>` | Ask `n` times per case, so variance shows. The default is 1. |

The output is one JSON line per turn, with `pass`, the expectation, every call,
each tool result, the number of rounds and how the turn ended. The summary
reports passes, total turns and ungraded turns. Inspect these counts even
when the command exits successfully.

## Its own check

`worker/test/conversation-organisation-cases.test.ts` runs without a model. It
checks these things:

- every case builds a transcript;
- the move tool's run fact reaches exactly the cases where updates report into the chat, naming sources as production does;
- the run catalogue holds every evaluated tool, and a call to a tool it has not made active is refused and not graded;
- the grade reads whole turns as the table above says, on passing and failing transcripts.

## What it does not show

A turn that lists conversations or loads tools before it moves passes; one that
moves twice, or moves and schedules, fails. The stubbed results are fixed, so
a turn that depends on what a real move answered is not exercised. Read the
failing lines before you change a description. Whether the move itself is allowed is decided in code, outside
the model. The person's own live turn and the room are covered by the tool
and service tests listed in the design.
