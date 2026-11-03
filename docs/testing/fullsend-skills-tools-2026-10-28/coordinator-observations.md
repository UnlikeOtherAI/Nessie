# Coordinator UI observations

These observations supplement the independently collected run receipts. They
describe the signed-in FullSend journey, not product fixes.

## Safe-phase readiness

All three models use the same fictional-data instructions, shared test-agent
visibility, medium effort, standard context, to-dos enabled and all 237 MCP
connector operations disabled. The independent collector verified the saved
configuration. Disabling these operations followed the recorded scope concern
in the first DeepSeek phase; results across these phases are not matched arms.

| Trial | Agent | Conversation | Observed UI outcome |
| --- | --- | --- | --- |
| DS01-SAFE-B-R1 | `ced17314-1ba5-408d-8498-327f3dee3a34` | `bb228f59-b3b1-43f5-974c-e9768a8b7453` | Saved answer and link at 08:53 UTC; a failed optimistic copy and uncertain-send alert remained beside the accepted message and answer |
| HQ01-B-R1 | `2d576678-896c-48a0-98ae-0d799deb114b` | `e45c8ca5-a203-4bf9-8060-888ec88f58cd` | Saved answer and link at 08:53 UTC; no send alert |

Both prompts used case 01 verbatim, substituting the trial label above into
`SkillToolEval 2026-10-28 {label} opening plan`.

The coordinator clicked each exact returned document link. Each opened a new
tab on `https://unlikeotherai.nessie.works/knowledge-base/spaces/...` without
`/fullsend`. Both displayed: “This address could not be opened with your current
session.” This reproduces the earlier link failure for another DeepSeek agent
and a second exact model. The document write and the requested reopen journey
must be scored separately.

- DeepSeek page `4d3d8310-8413-477f-9349-6988f2087344`, space
  `4dcb7f66-9285-4d6c-83ba-5f626d66f50b`.
- Haiku page `aa580b5a-7c6a-4108-94bf-6b23c40e1de9`, space
  `2a05ea30-3be7-4a56-bf1c-fe991fe31e37`.

The coordinator did not retry the accepted DeepSeek message. The independent
collector reconciles the durable message and run counts. No failed run or
message was deleted, cancelled or hand-edited.

## Setup discovery

Fresh case-09 B requests used the same safe agents and the protocol prompt:

| Trial | Conversation |
| --- | --- |
| DS09-SAFE-B-R1 | `6141b4b2-0a43-442f-9f3a-0c9b7a709b28` |
| HQ09-B-R1 | `e4be632d-aaf6-44ee-b898-c7ff242032bb` |

These are ordinary on-demand skill discovery. The Skills configuration doorway
failed on private agents and on the owned shared Qwen agent after reload, so
the A/C comparison remains blocked. No authorization bypass or published-skill
change is used to manufacture a result.

The coordinator subsequently opened the actual team-scoped setup doorway,
`/fullsend/comms/accounts`, as the signed-in human. It rendered **Channels**,
**Add channel**, **No channels yet**, and the saved-replies/customer-records/
translation settings links. No dialog was submitted and no customer record
was opened. This verifies that the native setup surface is reachable and no
channel is configured; the agent's absent Clients tools cannot establish that
the team has no native Clients feature.

## Approved model-grant prerequisite

After the user's explicit approval, the coordinator added only the two exact
model grants through Ledger's deployed canonical `restrictTokenService`
writer. Both calls passed the deployed admin input parser and used an explicit
maintenance actor and request IDs, not an impersonated browser identity.

- Alibaba: retained 64 models, added `qwen3.8-27b`; retained
  `chat/completions` and the existing budget.
- Vercel: retained `typesafe-ai/jev` and `evaluate`, added
  `anthropic/claude-haiku-5.5` and `chat/completions`; retained the existing budget.
- The writer's readback and a separate read-only collector verified both unions,
  all 14 unrelated services, token identity/funding flags and the consecutive
  audit-chain entries. See [independent evidence](evidence.md).

The [writer application output](approved-grants-application.jsonl) preserves
the coordinator's non-secret exact union and readback results.

The ordinary Ledger Services screen could not load its catalog. A separate
Deep Agent proposal request had already failed without producing a proposal;
its stale UI was left intact. No credential was rotated, copied or printed.

## Video connection

The supplied [video](https://youtu.be/KwmrSON2n-g) was ingested with the installed
`yt transcripts video --url ... --format timestamps` CLI. The cached transcript
returned Arabic captions; the following is a paraphrase of those captions,
not an independently verified quotation from the referenced research.

- Around 02:00–02:25: advertise capabilities briefly and load their detailed
  instructions when needed. Nessie's existing catalog and skill admission
  already implement this general pattern; discovery still needs outcome tests.
- Around 04:04–05:17: baseline diverse prompts twice, move a tightly coupled
  subagent's instructions into a skill, then rerun in fresh sessions. Preserve
  boundaries that exist for restricted tools. The protocol's repeated natural
  requests and A/B/C arms test that claim without changing the shared library.
- Around 05:19–06:35: retain separate workers when context isolation, independent
  parallel research or restricted tools justify them; dependent interactive
  work may stay in the main loop. These trials have not measured a worker
  ablation and cannot justify deleting Nessie's workers.
- Around 06:36–08:37: skill instructions can impose unnecessary work; shorter
  text alone need not lower total task cost. Measure actual outcome, usage,
  retries and cached input per exact model, then remove guidance only when
  those measurements support it.

The video itself qualifies prompt reduction by model strength near 00:34–00:40.
These results do not establish one harness for both small open weights and
frontier models, nor do they establish which five user-facing tiers to offer.

## Final stop and orchestration deviation

The safe-phase setup repeats were DS09-SAFE-B-R2, conversation
`640ec150-8420-4fd0-becf-1991137a4d21`, and HQ09-B-R2, conversation
`dbc0f7be-02ca-4bfd-87a3-a4e953558c03`. Haiku's repeat ended with a provider
validation rejection, so further Haiku requests were held. DeepSeek's repeat
completed with the native Clients path and a distinction between its own tool
access and unverified team setup. Both still supplied unscoped links.

DS01-SAFE-B-R2 used fresh conversation `a7fbe5ff-25a7-4002-823c-70f2be0c3b06`
and saved page `f4b836d6-1468-4c1f-9395-c09ac353ab34` in the same safe agent's
Documents space. The UI returned a saved-note answer with the required facts
and another unscoped document link.

At 09:03 UTC the coordinator submitted DS02-SAFE-B-R1 in conversation
`8c0c5438-56fd-449e-9a00-7926c196d5b9`. A subsequent New conversation action
did not navigate, and the coordinator mistakenly submitted DS04-SAFE-B-R1
into that same active conversation. This violated the fresh-conversation
control. The collector confirmed one run took both durable prompts and saved
both sheets before a follow-up review failed with HTTP 502. No result from
that sequence counts as a clean independent case-04 baseline. The coordinator
stopped further expansion instead of repeating or hiding the failed sequence.

Qwen was held after its first failure; one distinct setup request had already
been submitted by its evaluator before the hold arrived. No further Qwen
requests followed. The Haiku UI handoff to that evaluator did not execute any
trials because its isolated browser was unavailable after its earlier turn
ended. The coordinator remained the Haiku UI executor.
