# T15 workspace source handoff

Status: source implementation with runtime prerequisites unbound. Public source,
contracts, operation inventory and qualification limits are in
[workspace operations](../../../executor/docs/t3-session-workspace.md).

Owned worktree: `C:/Users/ondre/.t3/worktrees/Nessie/t3-dd6ab0bd`.
Private branch: `t3/t3-workspace-operations`, base
`426cafa72642f6addd72712779e3da639bb26084`. Public branch:
`t3/workspace-operations`, base `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.
The coordinator owns integration and the private executor pin.
Public source checkpoint: `7a90ddb6d5061dbfd21a069ab0e60a9884270e97`, pushed.

This tranche preserves the pinned original launch/workspace contracts, exposes
original Git/review/checkpoint layers through the normal engine package, maps
service operations without registering an unadmitted slot, and preserves every
repository/path/run/checkpoint resolution obligation. Conversation-only rewind
no longer recreates a missing worktree or deletes checkpoint refs. Queue
lifecycle, generic API handlers and shared UI are unchanged.

Required coordinator registration hunks are limited to the public engine barrel,
authored-input list, workspace patch composition, lint input list, expected
package composition digest, and two public package/Turbo test entries. Existing
public/private engine cache inputs already include the whole patch family.
For private execution, add `test:t3-session-workspace-source` with no dependencies
and `T3_WORKSPACE_SOURCE_REPOSITORY`, and `test:t3-session-workspace` depending on
the executor build to private Turbo. The coordinator owns that root configuration
and the focused-gates index; this worker has not changed them.

T05/T14 must provide held workspace and repository roots, safe filesystem access
and admitted Git/setup/forge commands. T07/T09 must claim/reconcile receipts and
apply current authority to all requirements and streamed output. T12 retains
original launch/dispatch, setup lifecycle, provider rollback and PR watch reactors.
T17/T18 and tool workers consume the published original operation table. No
callback-supplied trust, normalized path, capture descriptor or passive T04 lease
stands in for these producers.

The generic ledger currently classifies all `vcs.listRefs` as receipt-free.
`refresh:true` performs remote refresh; T15's requirements additionally demand a
receipt for that case. T01/T09 must reconcile the generic admission rule before
enabling this route. The current ledger requires owner authority for all T15 RPCs;
the adapter's read/control effect labels never widen that rule.

The parent received a request for a serial Maxis qualification window. Until it
grants the window, no install, compiler, Turbo run, test suite, server, browser,
database, native job, release or personal session mutation is authorized here.
Only pinned-source authoring, builtin syntax/import probes and Git checks ran.
The final integration still owes P07/P21/P26 main and failure/recovery journeys
through UI, WebMCP and internal/external MCP. No rendered UI changed in this
tranche; there are no screenshot or translation claims.
