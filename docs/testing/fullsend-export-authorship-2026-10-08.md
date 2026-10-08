# FullSend generated export authorship repair

The live printer export succeeded, but its generated attachment post was stored
as a human message. `sheet_export` reused the explicit delegated `send_message`
entry point, which persists a user author, captures human-message memory and
queues an ordinary human wake. That directly explains the incorrect member
attribution and extra follow-up run. The generated artifact now selects a named
agent-output wrapper over the same destination/claim/disclosure implementation;
model arguments cannot select its author or delivery mode.

Upload ownership remains the admitted effective requester. The message author
is the actual producing agent (`role=assistant`, `agentId`, no `userId`). General
agents do not acquire Personal Assistant provenance from that requester. The
existing structural PA presence principal is retained only for a PA. Existing
run metadata, source basis and original private-conversation lineage remain
atomic with the message and upload claim. Generated output does not create a
human wake, ticket steer, mention alert or user-authored memory. The explicit
`send_message` entry point keeps its existing delegated-human contract.

A bounded read-only production metadata check observed the completed export
run `4385acb3-dfbf-4073-9a8d-665834336bf6` with five retained source receipts,
zero unknown private authors and zero missing private source scope bindings.
The unintended follow-up `ba63292d-c80a-49d7-9bc7-63887388342d` had seven
receipts, one unknown private author and no missing private source scopes.
The generated post itself retained one known original private source, with
no unknown private source. This check does not identify which source in the
follow-up caused its refusal; it does not establish a lost export lineage.
The existing context refusal is therefore an authority boundary, not grounds
to invent an author or relax tracing. This patch prevents the spurious wake;
it does not silently repair legacy unknown source records.

The focused `test:sheet-export` selector adds canonical private-agent-DM real
DB proof of correct author, requester-owned linked upload, original source
lineage, no raw-human author promotion, no ordinary wake, assistant realtime
identity, and an unchanged positive explicit delegated-message wake. Existing
wrong-owner, linked, executor-owned, restricted, sibling-team and no-person
negatives remain. Unit cases also exclude user-memory capture and shared-agent
PA misattribution. On Minis with the dedicated migrated
`nessie_document_result_links_test` database, that selector passed 14/14 with
zero skips at `4e576f3a4`. The knowledge package's forced full test task passed
209/209 with zero skips at `ed42c2ed6`, including the head-origin and staged
import case. The earlier `4e576f3a4` build/lint/typecheck graph passed 108/108
tasks. The final `ed42c2ed6` static graph passed 108/108 tasks (knowledge,
worker and API build, lint and typecheck). The new API origin refusal test is
included in the package's normal CI test glob; a separate local API suite was
not run. The branch still requires the integrated PR's required checks and a
production acceptance retest after deployment.

The spreadsheet indexing follow-on captures the admitted writer's scoped UOA
identity with the exact workbook head sequence. A later compaction supplies
that same origin to the normal knowledge indexing path. It will not reuse an
earlier writer's authority after an unadmitted edit; legacy heads stay null.
The additive `inference_origin` column is not backfilled. Focused tests cover
head binding, worker-style compaction, clearing and mismatched actors/scopes.
Production embedding and downloadable `.xlsx` bytes remain unverified here.

No production mutation, paid provider call, prompt/schema instruction change,
identity copy, budget reset or authority fallback is part of this repair.
