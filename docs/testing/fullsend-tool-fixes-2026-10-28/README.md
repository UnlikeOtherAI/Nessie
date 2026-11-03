# FullSend To-do and provider repairs

This continues the [language pilot](../tool-group-language-live-2026-10-28/report.md)
and [three-model baseline](../fullsend-skills-tools-2026-10-28/README.md).
The requested exact routes remain `deepseek/deepseek-flash`,
`alibaba/qwen3.8-27b` and `vercel/anthropic/claude-haiku-5.5`.

## To-do source finding

The three original runs' retained context receipts contain exactly the expected
home, requester and agent scopes before the first `todo_start`. Their canonical
core versions belong to that same agent. The original private-write predicate
accepted the home and requester but rejected the agent scope. The bounded,
read-only metadata is in [todo-source-baseline.jsonl](todo-source-baseline.jsonl);
it contains scope/version identifiers and hashes, without document bodies.

A verified requester-private checklist already requires access to its exact
agent. Recall admission and private payload writes now accept that audience and
its server-resolved canonical parent. They retain all scopes in the source
sink. Other agents, users, homes, projects, teams and unknown scopes still fail;
an agent-owned document retains every narrower version basis and private author.
Shared checklist writes retain their original restriction.

## Provider repairs and verification

DashScope requests with thinking disabled omit `reasoning_effort`, including
JSON follow-up review. Vercel Anthropic continuations keep existing later
application instructions in their chronological protocol position, labelled
as application instructions. Original source messages and human authorship are
preserved; the adapter adds no invented human continuation.

At revision `e53bb0c3efa44d31d0d23014aa93609b391935ee`, Maxis passed the focused
`test:provider-compatibility` Turbo gate: **59 tests, zero failures or skips**.
It captures final emitted HTTP bodies for main, worker-shaped, tool
continuation, silent and JSON/review requests. Focused ESLint also passed there.
These use mock transports and do not establish live provider acceptance.

At revision `a975834e22b592bba814af065241f5153f33773a`, Maxis passed the focused
`test:todo-source-admission` Turbo gate against the exclusive migrated Windows
PostgreSQL fixture: **26 tests, zero failures or skips**. It verifies persisted
private instances, templates and progress, with refusal for unrelated and shared
sources. This is controlled database evidence, not live-model acceptance.
The gate also retains the existing project-write recall database cases, including
a private Designer that saves intrinsic material and refuses a later foreign read.

Deployed exact-model replays and the full FullSend matrix remain pending at this checkpoint. The
[matrix guide](../fullsend-tool-group-matrix.md) defines separate synthetic
selection and real native-To-do acceptance. Post-deployment receipts and the
final matrix report belong to the repair PR's evidence; no whole-matrix pass is
claimed from the case count or mocked transport checks.
