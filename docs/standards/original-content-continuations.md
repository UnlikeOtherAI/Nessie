# Original execution and notification continuations

These are machine-only runtime contracts used by the worker. They preserve the
original real Team and principal through prepared work; they create no new
product access or user interface.

## MCP execution

`readOriginalMcpExecution()` accepts no attribution tuple. A genuine current
`run.execute` claim is required. The factory reads only that claim's scoped
queue row and validates its compiled payload against the persisted running Run,
Task, Agent, Channel and Project. Human content access follows the canonical
read contract: a public standard channel and public project require no explicit
membership; protected content requires membership or the original freshly
verified organisation owner/admin role. Direct messages and system channels
retain exact participation, and another person's private agent remains closed.
The agent must hold its actual channel binding or bounded parent ancestry.

The result is an empty frozen object registered in a private WeakMap.
`recheckOriginalMcpExecution(context)` returns only the frozen canonical parent
IDs. Queue payload, receipt, boot proof and executor token stay private. Copied
objects, another Team or source, removed bindings and successor executor tokens
are refused. A new wrapper around the same genuine receipt may recheck the
captured original admission; it cannot replace the original SID, generation,
subject version or source. Any failed recheck permanently retires that context.

MCP lower-scope credential resolution must use this context. Caller-projected
agent, channel and project fields are comparisons, never authority.

Discovered MCP registry entries use the canonical
`organizationId_teamId_scopeKey_toolId` key. Projection derives the Team from
the freshly verified original admission, compares the supplied organisation,
and stamps new entries as `TEAM_TOOL`. A caller cannot choose a sibling Team by
changing a connector scope string.

First-party connector lifecycle is derived from an actually admitted public
`PLATFORM_DESCRIPTOR`, its immutable fixed-control provenance and a compiled
reserved product slug. The shared SDK no longer joins protected
`IntegratedProduct` configuration. A Team-authored catalogue with the same
name, an absent provenance digest or a sibling-Team instance cannot acquire
that lifecycle. Structural presentation checks on row fields do not mint a
descriptor: the database independently proves its fixed ingress. Installation
still requires the original organisation's fixed catalogue restriction
decision; this lifecycle check cannot bypass that policy.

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

The subsequent MCP entitlement correction passed ten actual PostgreSQL tests,
zero skips, including memberless public-channel access, fresh owner/admin
protected-project parity, ordinary member protected-content denial and direct
message participation. The original actor's cached role grants nothing.

The shared MCP source graph, including the first-party descriptor lifecycle,
passed 18 selected Turbo typecheck tasks and focused source lint before the
new credential-use epoch producer was added. This is compilation evidence only. The
fresh integration database's frozen catalogue guard currently refuses newer
unregistered schema producers; full SDK installation and startup positives
require their immutable isolation corrections and the fixed catalogue
restriction decision.
