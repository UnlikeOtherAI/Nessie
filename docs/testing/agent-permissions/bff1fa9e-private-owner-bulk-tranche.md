# Private-owner Trigger resource tranche

The [selection](bff1fa9e-private-owner-bulk-tranche.json) contains 54 distinct keys from the frozen `bff1fa9e81414dd5dbcb53242abcad8604abacb7` inventory. Six resource views share the same private-owner fixture design across nine ingress and recovery lanes.

| Pending subgroup | Keys | Matched source boundaries |
| --- | ---: | --- |
| Knowledge discovery | 24 | Space pages GET and native `kb_list` compare exact document IDs. Knowledge search POST and native `kb_search` compare matching IDs and, as a separate effect, only the bounded snippet marker. Use the same query and selected space. |
| Shared conversation history | 8 | Thread messages GET and `message_history` with an explicit thread ID. Compare plain messages in an entitled room and a restricted room. Do not use restricted derived content, cards or channel-wide paging. The worker history query filters restricted basis independently of the API. |
| Signed direct-agent intake | 6 | The registered signature intake returns to a private-owner agent. Adapt the workflow-shaped fixture before collecting any of the six resource views in this lane. |

**Sixteen of these keys are already independently scored** on the exact product, with eight page reads and eight versioned attachment downloads. Reuse those captures. The combined 21-key score also contains five explicit-launch comparisons that are outside this tranche. [Pinned replay and score](../private-trigger-matrix-evidence.md)

The page harnesses cover signed private Run now, calendar, interval, one-off, failed delivery retry, pending recovery, bearer webhook, and published event. The three calendar/bearer/event attachment keys use the separate versioned attachment packet. Fixture-only overlay `0ad475af43f9b2166a4168c04727c4e5a1589077`, integrated on the PR branch, recorded the manual attachment through `trigger-resource-evidence.test.ts` and the interval, one-off, failed retry and pending recovery attachments through `scheduled-trigger-resource-evidence.test.ts`. Attachment mode uses `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1`. The scheduled harness additionally uses `NESSIE_PRIVATE_MATRIX=1` and the independent checkpoint observer. [Attachment fixture modes](private-owner-attachment-plan.md)

The **38 pending keys** can reuse one isolated migrated stack, signed private-owner sessions, a versioned document and searchable synthetic targets. Seed shared history in separate readable and withheld threads. Preserve distinct attempt IDs and freeze both arms before dispatch. Sequence normal ingress and recovery in separate windows within that stack so the scheduler cannot claim another lane's due work. Different search effects may share one request when each declared result is observed independently.

The scorer cannot count the autonomous team-agent lane through a human REST identity. Provider input, publication and derived recipient retrieval remain separate observations. Parity's HTTP-only microbatch and the already sealed explicit handoffs remain outside this selection.
