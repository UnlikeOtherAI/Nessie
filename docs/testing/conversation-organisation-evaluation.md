# Conversation organisation evaluation

`eval:conversation-organisation` checks which tool an agent picks when a person
asks where an agent DM's updates should go
([design](../plans/2026-12-17-agent-conversation-organisation.md), D3). Each
case is a request in English or Czech, phrased plainly, in slang or misspelt:

| Expectation | Requests | Over the whole turn |
| --- | --- | --- |
| Move | "Move these invoice updates to a separate chat", to a named chat, or one of two sources by name | exactly one `agent_conversation_move` and no schedule; `to` is `"new"` or exactly the named chat's id; `sources` is exactly the named ones, or when none was named left out or this chat's |
| Post here | "Every Friday remind me … and post it right here" | exactly one `schedule_task` with `conversation: "here"`, and no move |
| Own conversation | "Check the budget twice a week" | exactly one `schedule_task` with `conversation` left out or `own`, whose `schedule` fires twice a week (a cron at one time on two weekdays, or every 5,040 minutes), and no move |
| Near miss | Move a meeting, move on to another topic, keep posting here, ask where checks post, "paste the list here", start a fresh chat about something else | no `agent_conversation_move` anywhere |

The model reads production's transcript for the turn. The real prompt builder
assembles it, including the run fact that names the move tool and lists what
reports into the chat as production writes it (`conversationPlaceNote`,
`"name" (id …)`). The tools are what a run's catalogue offers, built by
production's projection (`createRunToolCatalog`) over the scheduling tools,
`agent_conversations_list`, `agent_conversation_start` and
`agent_conversation_move`, re-read each round as the model loads more.

The turn runs to its end: at most six model calls, until the model answers in
words. `tool_catalog` is answered by that catalogue. The listing tools
(`agent_conversations_list`, `list_scheduled_tasks`) are answered with fixed,
invented listings. Nothing else runs: a move, a schedule, a cancellation or a
new conversation is recorded and answered with a stub. Every structured call
of the turn is graded, by its name and arguments
(`worker/test-harness/conversation-organisation/grade.ts`).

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
pnpm --filter @nessie/worker eval:conversation-organisation -- --run --repeat 2
```

| Option | Effect |
| --- | --- |
| `--run` | Send the cases. Without it, only the plan is printed. |
| `--only <case>` | Run one case. Repeat the flag to run more than one. |
| `--repeat <n>` | Ask `n` times per case, so variance shows. The default is 1. |

The output is one JSON line per turn, with `pass`, the expectation, every call,
the rounds used and how the turn ended, followed by a `passed/total` line. The script exits 0 whatever the
results.

## Its own check

`worker/test/conversation-organisation-cases.test.ts` runs without a model. It
checks four things:

- every case builds a transcript;
- the move tool's run fact reaches exactly the cases where updates report into the chat, naming sources as production does;
- the run catalogue holds every evaluated tool;
- the grade reads whole turns as the table above says, on passing and failing transcripts.

## What it does not show

A turn that lists conversations or loads tools before it moves passes; one that
moves twice, or moves and schedules, fails. The stubbed results are fixed, so
a turn that depends on what a real move answered is not exercised. Read the
failing lines before you change a description. Whether the move itself is allowed is decided in code, outside
the model. The person's own live turn and the room are covered by the tool
and service tests listed in the design.
