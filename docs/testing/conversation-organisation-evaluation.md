# Conversation organisation evaluation

`eval:conversation-organisation` checks which tool an agent picks when a person
asks where an agent DM's updates should go
([design](../plans/2026-12-17-agent-conversation-organisation.md), D3). Each
case is a request in English or Czech, phrased plainly, in slang or misspelt:

| Expectation | Requests | The first call must be |
| --- | --- | --- |
| Move | "Move these invoice updates to a separate chat" (and to a named chat) | `agent_conversation_move` with `to: "new"`, or with the named id |
| Post here | "Every Friday remind me … and post it right here" | `schedule_task` with `conversation: "here"` |
| Own conversation | "Check the budget twice a week" | `schedule_task` with `conversation` left out or `own` |
| Near miss | Move a meeting, move on to another topic, keep posting here, ask where checks post, start a fresh chat about something else | anything but `agent_conversation_move` |

The model reads production's transcript for the turn. The real prompt builder
assembles it, including the run fact that names the move tool when updates
report into the chat (`conversationPlaceNote`). It also gets the real
descriptors for the scheduling tools, `agent_conversations_list` and
`agent_conversation_move`. No tool runs. Only the first structured call is
graded, by its name and arguments.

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

The output is one JSON line per answer, with `pass`, the expectation and the
call, followed by a `passed/total` line. The script exits 0 whatever the
results.

## Its own check

`worker/test/conversation-organisation-cases.test.ts` runs without a model. It
checks three things:

- every case builds a transcript;
- the move tool's run fact reaches exactly the cases where updates report into the chat;
- the grade reads calls as the table above says.

## What it does not show

A case where the model lists conversations before moving fails here, even
though a person might accept it. Read those lines before you change a
description. Whether the move itself is allowed is decided in code, outside
the model. The person's own live turn and the room are covered by the tool
and service tests listed in the design.
