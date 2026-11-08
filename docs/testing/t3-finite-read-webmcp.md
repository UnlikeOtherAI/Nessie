# T3 finite-read page consumer

`admin/src/lib/t3-finite-read-site-agent.ts` exports
`createT3FiniteReadSiteAgentCapabilities(transport, page)` for the canonical
`T3FiniteReadTransport`. This is a consumer implementation with authored tests,
not a mounted production registration or a positive source-admission claim.

The admitted prerequisites were merged from private
`ee5ce6c79ab1b9569ff392217e2ec08ccf05dac4` and public
`0d92328de464355d6ef676db0230047edb5e1bdc`. The private merge is
`80b7620cb936ef3a3d230cb82bc35ef2df784362`. The indexed executor pin remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`; only the parent advances it.

## Original contracts and dispatch

The adapter intersects `executorT3ToolOperations()` with
`T3FiniteReadMethodSchema`, finite classification and receipt `none`. It does
not maintain a second five-method list. Tool names and input schemas come from
the original inventory. `decodeExecutorT3ToolInput` decodes with the original
method codec; `executorT3RpcInputPolicy` checks the decoded receipt policy.
`vcs.listRefs`, commands, stream handles and all other methods remain outside
this boundary. Descriptor hints never grant read or owner authority.

The page supplies its exact executor/environment and original-host lifetime.
The adapter captures those values, rejects mismatching tool targets, combines
the host and call signals, and forwards them to the root-owned authenticated
facade. It decodes and then re-encodes using the same original Effect codec;
decoded options, dates or branded values are not directly JSON-stringified as
wire input. The body remains the correlated `T3FiniteReadBody` containing only
`environmentId`, `method` and original encoded `input`. The original payload is
not flattened, filtered, reordered or shortened. Every target still needs
canonical server admission.

The only additional tool-schema restriction excludes `commandId`, which the
finite browser doorway does not carry. There is no actor, token, epoch, grant
list, encryption key, runtime authority or alternate endpoint in this adapter.
The facade uses `t3FiniteReadPath(executorId)` through the normal selected-team
`ApiClient.post`, with its captured context and late-response/error fences.

Successful projected text remains inside the canonical finite result envelope.
An `isError` reply is unavailable, never an observed successful read. Input is
bounded to 16,000 UTF-8 bytes and the complete page result to 24,000 bytes. The
server's 128 KiB result ceiling does not override that smaller page limit;
oversized content refuses without truncating original history or IDs. Transport
diagnostics and invalid input are not echoed. A retry is a new explicit read
with fresh server admission. It allocates no command receipt and never replays
a mutation. Host, page or account cancellation withholds late results.

## Exact registration gap

The intended home is the existing `T3SessionDetail`, alongside its original
history surface. `ExecutorSessionWatch` and its native WebMCP hooks are unchanged.
At this admitted revision, `useT3Thread` returns
`{...read,loadEarlier,readItem}`. Its actual host AbortSignal remains private in
`host.current`, and no atomic host identity/scope accompanies the returned state.
After a resolution change, the previous state can remain until the effect resets
it. Combining that state with the new route resolution could incorrectly enable
tools for another thread or capture.

Detail6 must expose the actual original-host lifetime and bound identity/scope
paired with its current original state. That scope must retire on host closure,
route/source/account change and authority expiry. Bootstrap completion,
`state:'connectable'`, a caller-written `ready` boolean or populated metadata
cannot substitute for that port. This adapter defines no replacement readiness
producer and mounts no hook while the port is missing.

The parent must also integrate the actual human UI admission and registered
finite-read endpoint. The MCP actor path's rejection of a pure human actor must
remain intact; the page cannot borrow MCP authority. Root's browser facade and
the static method schema alone do not establish endpoint availability. No
production tools are advertised by this tranche until both prerequisites land.

The pushed T07 route source checkpoint is now
`7c173f3fa455ef3e2b64dfadc06c5a88523a9529`, inspected through Git objects only.
It mounts the shared path with genuine selected-team user admission through the
distinct `createT3FiniteReadGateway`; MCP keeps
`createT3CodingSessionToolGateway` and its actual agent-grant checks. This does
not change the facade body or provide the missing original-host scope port.
Parent integration and actual HTTP qualification are still pending here; no
sibling commit is merged independently.

## Authored qualification

`admin/test/t3-finite-read-site-agent.test.ts` registers the real consumer
definitions in the hosted registry and calls the actual facade/ApiClient with
controlled HTTP replies. Seven tests cover canonical inventory intersection,
original encoded IDs/order, rejected authority/receipt fields, wrong computer
and environment, invalid original input, caller/host/team retirement, bounded
projected replies, explicit same-input read retry and safe HTTP denial.
Synthetic fixture scope is not original-host readiness or production admission.

The file is registered in the existing `test:site-agents` Turbo task. It is
render-free. No compiler, suite, dependency install, server, database, browser
or native job ran. Builtin syntax parsing and whitespace checks are source-only
checks and do not establish type compatibility or passing behavior.

After prerequisite composition and a serial Maxis grant, run the existing
focused build/typecheck/lint and `test:site-agents` gates with assigned isolated
`DATABASE_URL`, concurrency 1, compiler heap at most 5120 MiB and test heap at
most 512 MiB. No dependency/output sharing with another checkout is permitted.

The pending browser journey must open the actual Computer Sessions → T3 detail,
observe original ready state, then discover and invoke the five finite tools
through hosted and native WebMCP. Exercise denied access, every original target
in a multi-target request, host closure, source/capture replacement, account/team
switch during a read, result bounds and explicit retry. Confirm no tools appear
from bootstrap alone and old registrations are retired. It cannot honestly run
against this unmounted consumer; no alternative fixture readiness or browser
API should be installed to make it pass. Record actual parent-integrated private
and public revisions and leave the native-session journey intact.
