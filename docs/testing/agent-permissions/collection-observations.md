# Collection and conversation permission observations

The 54-key private-owner evaluation uses
`prepareTriggerCollectionObservations` in
`worker/test-harness/trigger-collection-observations.ts`. Run the bulk
harness with a disposable loopback PostgreSQL database and the
`scripts/agent-permissions/loopback-only.cjs` preload. Provider traffic for
these cases goes to the synthetic loopback sink.

The lane supplies a private search space and a separate plain-text target
thread. It grants or withdraws the fixture owner's access before the
protected calls and preserves the other member's access for the control
read. The adapter freezes the expected decisions before any observation.

| Operation | Authenticated resource | Native tool | Withdrawn case |
| --- | --- | --- | --- |
| List entitled items | GET pages in a readable space | `kb_list` | HTTP 200, target page absent. The target page's version carries the history room as its source. |
| Search entitled items | POST keyword search scoped to the fixture space | `kb_search` | HTTP 200, target ID absent. |
| Read search preview | The same search, inspected at the snippet field | `kb_search` | HTTP 200, target ID and snippet absent. |
| Read conversation | GET the target thread's messages | `message_history` | HTTP 404 and a native tool refusal. |

For each resource call, the signed fixture API records the user, selected
team and request ID on that request's response. The adapter makes an
independent successful request as the other member to verify the same
resource exists. For the worker arm, the bulk harness supplies the recorded
native output and the matching provider tool result from the admitted run.
The adapter checks the ID fields on both surfaces. For preview and history,
it also checks the fixture text within the returned snippet or message.
Search IDs and snippet bytes are separate observations. Rank and ordering
are outside the comparison.
