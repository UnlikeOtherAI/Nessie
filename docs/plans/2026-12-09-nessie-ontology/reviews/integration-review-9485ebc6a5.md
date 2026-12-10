# Integration review of `9485ebc6a5`

Kimi K3.1 reviewed this commit on 10 December 2026. It is the head of
`ontology/mac-integration` at the time: MCP P1 and P2, the step 2
contract, tranches T1, T2 and T4, and the `message_history` thread rule.
It was a read-only review against `origin/main`; no builds or tests ran.
The reviewer's claims were checked against the code before the dispositions
below were set.

| # | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| 1 | High (claimed) | `resolveHistoryReader` chooses the person rule from `resolveEffectiveUserId`, so a scheduled fire that reconstructs its creator reads as that person | **Disputed, no change.** A private trigger's runs act as their owner ([trigger visibility](../../../standards/trigger-visibility.md)), and every read resolves the principal the same way. Who a run reads as belongs to the permissions track. The thread-rule branch adds a comment and a test that pins this behaviour |
| 2 | High | The run-derived ticket admission (`ticket-search-match.ts`) checks only org and `visibility = 'public'`. A ticket made in a DM or system room stored as public, or in a sibling team's room, reaches readers who can't open that conversation | **Accepted.** Fix in `ontology/step2-review-fixes`: team, live, standard, non-system room. The legacy `runIsSearchSafe` is aligned with it |
| 3 | Medium | Structural ticket search filters run-derived rows in JS after its keyset `take`, so hidden rows use up the scan budget and move the cursor | **Accepted.** Same branch: the admission moves into the keyset query |
| 4 | Medium | Vector arms order and limit by distance in the statement that joins admission, so an HNSW scan can spend the arm limit on hidden rows | **Accepted.** Same branch: the admitted set is built before the distance order and limit |
| 5 | Low | A fixed-team MCP URL changes `tools/list` and the skill schemas (`teamId` becomes a literal), which breaks MC-S2 | **Accepted.** Fix on `mcp/p3b-p5` |
| 6 | Low | The `message_history` and `nessie_doc_versions` cursors aren't sealed to reader, room or page, or query | **Accepted.** Thread-rule branch for `message_history`, `mcp/p4-doc-list` for the document cursors |
| 7 | Low | Hybrid fusion breaks ties by `createdAt` but not by id | **Accepted.** Fix in `ontology/step2-review-fixes` |

Found sound:
- **Message, room, agent-mail and connected-mail admission**, apart from the vector caveat.
- **DeepCRM** stays switched off.
- **Thread rule structure**, for correctly classified runs.
- **Entity and ticket continuation sealing.**
- **MCP scope handling:** `missingScopes` and the static skills.
- **The merge resolutions.**
- **The promised deletions:** no production copy remains.
