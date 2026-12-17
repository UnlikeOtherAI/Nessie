# Human approval decisions through paired MCP

The `approvals` section has four tools. The general MCP and device grants
can request `approvals_read` and `approvals_write` explicitly. Both start
unchecked in the shared consent panel and are excluded from inherited access.
The public ChatGPT resource has a fixed scope and tool catalogue.

| Tool | Scope | Effect |
| --- | --- | --- |
| `nessie_approvals_list` | `approvals_read` | Read pending requests and optionally the person's decisions from the last seven days |
| `nessie_approval_get` | `approvals_read` | Read a frozen approval target and its reviewed draft, subject to source access |
| `nessie_approval_decide` | `approvals_write` | Decide on the person's behalf. The action it releases can reach external systems |
| `nessie_agent_core_reconcile` | `approvals_write` and `agents_write` | Resolve a draft against both reviewed version IDs |

An opted-in paired credential acts for its authenticated human. Worker and
machine actors cannot use the decision tools. The per-tool selected-team
admission and a fresh human authority check apply before the queue is read.
Approval visibility and the decision service's requester, role and approver
checks still apply. The queue includes readable instruction drafts the person
can edit. A core draft uses its version ID as the approval ID and has no
duplicate approval row. The decision tool can decide that approval with
`approvals_write`. The direct reconciliation tool also needs `agents_write`.
Both call the same reconciler as the About tab.

Finance proposals use the owning Finance service's frozen intent, domain policy
and confirmation fields. A reviewed outreach batch returns its preview and
revision, which the deciding tool passes as `outreachRevision`.
A ticket-coding approval acknowledges the notice after checking the current
writer and pending decision. The person answers the protected question in T3 Code.

The decision transaction rechecks credential status and scopes, selected-team
access, current approval eligibility and applicable policy before claiming the
request. Publication checks the frozen page revision and version again under
the document lock. Core reconciliation checks the exact pair under the agent
and page locks and returns `AGENT_CORE_STALE` when either version moved. The audit
chain records the person, deciding credential and the reviewed version or
frozen action hash in the decision transaction.

An expiry event follows a committed status change. Approving a legacy
publication request expires it once and asks for a new review. A pending
request past its deadline or a malformed version reference returns an error
without an expiry event.

Revoking a paired connection prevents new decisions. A committed decision
still delivers through the shared effect path while the original resolver
retains human access to the selected team and the action is still permitted.
Delivery checks that access independently of the connection. If the resolver
loses team or organisation access, delivery records a terminal refusal and
closes any run waiting on the approval. In the same transaction it settles a
waiting customer service request and hands the conversation to a person. A
waiting customer record entry also ends, and replies continue under their
existing settings. Temporary authority failures remain retryable.
