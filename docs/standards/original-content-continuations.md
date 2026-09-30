# Original execution and notification continuations

These are machine-only runtime contracts used by the worker. They preserve the
original real Team and principal through prepared work; they create no new
product access or user interface.

## MCP execution

`readOriginalMcpExecution()` accepts no attribution tuple. A genuine current
`run.execute` claim is required. The factory reads only that claim's scoped
queue row and validates its compiled payload against the persisted running Run,
Task, Agent, Channel and Project. It checks current human membership, protected
project membership, private agent ownership and the agent's actual channel
binding or bounded parent ancestry.

The result is an empty frozen object registered in a private WeakMap.
`recheckOriginalMcpExecution(context)` returns only the frozen canonical parent
IDs. Queue payload, receipt, boot proof and executor token stay private. Copied
objects, another Team or source, removed bindings and successor executor tokens
are refused. A new wrapper around the same genuine receipt may recheck the
captured original admission; it cannot replace the original SID, generation,
subject version or source. Any failed recheck permanently retires that context.

MCP lower-scope credential resolution must use this context. Caller-projected
agent, channel and project fields are comparisons, never authority.

## Notification recipients

`readCurrentTeamNotificationRecipient(userId)` uses the fixed AUTH212 family and
push registration receipt. It independently admits the recipient's exact
registered SID, generation, principal, real Team and fresh UOA role. The author
cannot supply that role or substitute its own session.

`runWithCurrentTeamNotificationRecipient(projection, body)` accepts only the
actual frozen projection registered by that read. It retains the genuine
original author admission and the independently admitted recipient. It checks
both before and after the body, installs only the freshly rechecked recipient
for content reads, and supplies that recipient's fresh role proof to alert
visibility. A copied projection, another author, sibling-Team registration,
successor SID or generation, retired source, or a role change during the body
prevents the private result from returning. Failure retires the projection.

Delivery callers must retain the same projection and compare prepared content
again before sending; looking up a new recipient session cannot authorize an
old payload. Standalone and embedded worker composition must install the actual
personal-settings relay exactly once.

## Verification

The focused runtime commands are `test:mcp-execution-isolation` and
`test:notification-recipient-isolation`, invoked through Turbo with all protected
fixture variables from [the testing standard](testing.md). Both use real
restricted PostgreSQL and fixed AUTH/DISPATCH sources. Only UOA network responses
are deterministic in the recipient fixture.

On 2026-09-30 both suites passed together: 16 tests, zero skips, on a fresh
ordered fixture through core34, AUTH214 and runner310. This proves the runtime
contracts; it does not prove connector provider delivery, the pending full SDK
integration, a browser flow or production deployment.
