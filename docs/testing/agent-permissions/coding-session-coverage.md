# Coding session permissions

## Entry points and comparators

| Variant | Entry and protected operation | Comparator and coverage |
| --- | --- | --- |
| 17.03 | Dev start options and start use an authenticated human as the private pairing owner in the selected team. The HTTP start persists a human message, a Trigger delivery, a Run, and a prepared `coding_session_start` call through the shared computer launch producer. | `executor-session-starts-postgres.test.ts` covers the service boundary, including exact prepared input, owner/team denial and retry. Queue admission and provider delivery are separate events. |
| 17.03 | The worker's structured bridge sends `session_start` through a run-owned `mcp.call` binding. That command can create a new independently running Claude Code or Codex session. | `executor-coding-session-tools.test.ts` exercises the ordinary worker tool and the local scripted bridge. `executor-session-boundary-postgres.test.ts` uses a synthetic signed computer and the canonical bound effect check. A human REST caller creates its own Personal Assistant Run, so that HTTP start is a same-human comparison only when the worker is acting for that person and the run/agent, computer and launch input are matched. There is no direct HTTP start as an autonomous agent. |
| 17.04 | The HTTP action route addresses an existing executor/session and accepts `managed`, `queue`, `push`, `interrupt` and `answer`. An independent `resume` verb is absent. | The HTTP custody fixture submits `resume` and expects 400. It submits an advertised `managed` continuation, checks its single action receipt and existing session reference, and takes a Run count. |
| 17.05 | HTTP input persists the saved requester and exact original session selection for the daemon. The worker's `coding_session_steer` goes through the bridge's `session_steer` operation for an existing source session. | The HTTP custody fixture checks owner input, retry and denial to an explicitly shared reader. The signed action fixture checks withdrawal before publication. An advertised worker steer currently refuses at either bridge boundary. The bound bridge rejects native continuity and the local `ExistingSessions.send` dispatcher accepts only `queue` and `push`. The worker schema's `expectedTurnId` reaches neither a steering producer nor a provider effect. HTTP managed continuation has a distinct comparator. |
| 17.06 | HTTP list, view and transcript read use user authority. File operations and byte reads additionally require a signed file transport. Paired MCP and worker T3 catalog use per-call read grants and canonical original-source projection. | The custody HTTP route fixture covers discovery/view, denial and revocation. The file route fixture verifies 503 while transport is unbound. The MCP endpoint's catalog fixture checks read-scope and team withdrawal and runs the real producer to refusal on absent source. Positive worker vs API projection and authenticated signed file reads remain open. |
| 17.07 | The worker waits by polling `session_status` and returns bounded status or a completed turn summary. Polling uses the existing binding and target and does not begin a provider turn. | The local scripted bridge fixture checks successful wait, same-run tool call attribution yielding to a new message or run stop, and denial to the same Run after its binding revision changes. HTTP view/transcript are snapshot comparisons. There is no REST equivalent that waits under the same autonomous agent principal or matches the worker's wake conditions. |

New agent-issued structured bridge starts require the binding's verified run
admission with retained, current Trigger deliveries before command creation and
at delivery. On UOA-bound computers the existing signed per-effect check
reconsumes both the Trigger and the independent computer/session authority.
The local unbound daemon has no signed server callback before provider work.
Its last server-side check is command delivery. Existing continuation, read
and inspection use their existing session authority. The terminal has its own
command policy.

## Canonical T3 broker follow-up

`attachRunT3Tools` registers `orchestration.launchThread` through the same
`createT3CodingSessionToolGateway` used by paired MCP. This is a different
launch from the structured bridge. It uses original-thread inspection and
the native launch graph to admit provider work. Inspection and reconciliation
of a recorded attempt have zero new provider starts.

Bind the worker origin at `attachRunT3Tools`, which has the trusted Run
context, through the broker's fresh launch branch into `prepareT3BrokerExecution`
and the existing `enqueueT3Operation` relay. The graph and its consuming
`prepareT3ExecutionOffer` remain the durable launch authority. Carry the persisted Run/Trigger reference through
effect consumption, where the graph's current custody and origin must still be
valid. The actor context currently provides tool/agent grant scope, and the
command ID preserves replay, but neither identifies an admitted Nessie Run.
Keep the attempt and graph as the sole launch owner. Paired MCP starts from an
authenticated paired-agent credential and scoped tool grant with no Nessie Run
to inherit. Qualify it under that credential. The human Dev HTTP start and
finite UI gateway provide no same-principal native launch comparator. That
comparison remains open.

## Minis verification

The isolated PostgreSQL 16.16 fixture applied all nine migrations at the base
revision. A rolled-back SQL probe used the actual admission predicates and
verified the explicit start delivery, absence of a receipt for a bare Run,
and contributor denial after a configuration change advanced the Trigger's
revision. Worker, signed daemon route and browser results remain open. Builderella submission returned no job ID. The MCP workspace scope
excluded this worktree, and the LAN CLI submission timed out.
