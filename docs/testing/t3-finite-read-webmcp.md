# T3 finite-read page consumer

`admin/src/facades/executors/t3-session/finite-read-site-agent.ts` exports
`createT3FiniteReadSiteAgentCapabilities(transport, page)` for the canonical
`T3FiniteReadTransport`. The existing `T3SessionDetail` now mounts this adapter
through `useT3ThreadPageTools` and `useSiteAgentCapabilities`, using only its
atomic original-host port. This is source composition with authored, unrun
tests; it is not a positive source-admission or browser qualification claim.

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

## Atomic detail registration and remaining runtime limit

The home is the existing `T3SessionDetail`, alongside its original history.
`ExecutorSessionWatch` and its native WebMCP hooks are unchanged. Authorized
parent private `eb66e16820f35ea3fdb5752cf5df55315a64300e` and public
`5adb1c19361d6302b3e601b29dfafe378e0488db` are merged. They include the actual
human finite-read route, original host and consumer adapter. The human route
keeps `createT3FiniteReadGateway`; MCP keeps `createT3CodingSessionToolGateway`
and actual agent-grant checks. No page code borrows MCP authority.

`useT3Thread` exposes `port?: T3ThreadPort` from `thread-port.ts`. Each port
contains the checked source/computer/index-session/environment/thread/root/capture
identity, route key, public credential scope, authorization deadline, unique
host scope key, actual signal passed to the original host and corresponding
original `EnvironmentThreadState`. There is no connection envelope, credential
or readiness boolean. Publication requires both an original state callback and
the returned original handle. A synchronous render fence rejects a previous
opening before effects reset it, including reopening identical route IDs.

`assertCurrent()` returns the latest original state for that same host or
throws. Original history/item handlers bind to that handle and check before
dispatch and after completion. Lazy bodies retain exact viewed-thread admission;
inherited rows do not widen it. Layout cleanup aborts the old lifetime on
route/source/account/team replacement. `closed` aborts the same signal and clears
state before durable cleanup finishes. Expiry also retires state; Retry performs
new canonical detail/connect admission and allocates a new scope key.

The page advertises the existing finite definitions only for original `live`
state with data and no error. Its transport checks the latest same-host state
before and after each canonical HTTP read. Registration uses the same host
scope key; changing it retires same-schema callbacks through the existing
registry. Snapshot updates within one live host do not spuriously cancel reads.

**The finite retained runtime supplies no subscriptions.** It cannot establish
the original host's live state and therefore cannot enable these page tools.
Bootstrap success, metadata, cached data and synchronizing state remain
insufficient. No synthesized state, alternate reducer or readiness producer is
installed to bypass this limitation. Runtime and browser qualification remain
pending; source composition is not evidence of a successful mounted read.

## Authored qualification

`admin/test/t3-finite-read-site-agent.test.ts` registers the real consumer
definitions in the hosted registry and calls the actual facade/ApiClient with
controlled HTTP replies. Seven tests cover canonical inventory intersection,
original encoded IDs/order, rejected authority/receipt fields, wrong computer
and environment, invalid original input, caller/host/team retirement, bounded
projected replies, explicit same-input read retry and safe HTTP denial.
Synthetic fixture scope is not original-host readiness or production admission.
`session-detail-thread-port.test.ts` separately exercises synchronous opening
separation, retired scopes, pre/post handler fences, exact-thread lazy refusal
and original-state gating through the production port functions. It is part of
`test:session-detail`; those fixtures are also authored and unrun.

The file is registered in the existing `test:site-agents` Turbo task. It is
render-free. No compiler, suite, dependency install, server, database, browser
or native job ran. Builtin syntax parsing and whitespace checks are source-only
checks and do not establish type compatibility or passing behavior.

After prerequisite composition and a serial Maxis grant, run the existing
focused build/typecheck/lint and `test:site-agents` gates with assigned isolated
`DATABASE_URL`, concurrency 1, compiler heap at most 5120 MiB and test heap at
most 512 MiB. No dependency/output sharing with another checkout is permitted.

The pending browser journey must open the actual Computer Sessions → T3 detail,
observe original live state from a subscription-capable source, then invoke the finite tools
through hosted and native WebMCP. Exercise denied access, every original target
in a multi-target request, host closure, source/capture replacement, account/team
switch during a read, result bounds and explicit retry. Confirm no tools appear
from bootstrap alone and old registrations are retired. The finite retained
source must instead demonstrate unavailable tools; no alternative fixture
readiness or browser API should be installed to make it pass. Record actual parent-integrated private
and public revisions and leave the native-session journey intact.
