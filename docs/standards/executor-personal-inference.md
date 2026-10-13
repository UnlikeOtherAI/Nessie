# Executor personal inference authority

Implementation foundation for the [approved ChatGPT plan](../plans/2026-10-13-executor-chatgpt.md).
This foundation does not enable sign-in, store an OpenAI credential or publish a
ChatGPT model. Those capabilities remain unavailable until the prerequisites below
are implemented and verified.

## Source and capability contract

`ExecutorInferenceSource` names computation, separately from transport. Existing
local hosts may omit it; that absence belongs only to the existing local-weights
contract. ChatGPT must declare `kind: chatgpt`, `processing: openai_cloud`,
`billingSource: personal_plan`, a local opaque profile id, account generation and
consent revision. Its selected provider is `executor/chatgpt`, never `local/ollama`.
Ordinary OAuth refresh does not change account generation.

The source projection is available on discovered models, capability snapshots,
signed attempt requests and result receipts. The existing host still refuses
ChatGPT attempts until a source-aware backend is integrated. Direct Desktop
Ollama hosting remains local-only. A transport connection or a binding id is
never proof of local computation.

Provider capacities are factual metadata. ChatGPT's source-specific model contract
admits the documented reference capacities without widening the existing local
weight bounds. Missing ChatGPT context or output capacity rejects the model.
Application input budgets and required output caps are separate future admission
decisions; this schema does not claim the SIWC wire accepts `max_output_tokens`.

## Private authority

`personalInferenceAuthorityDecision` is the shared structural predicate. A trusted
caller supplies live authenticated facts: server origin, identity issuer, stable
UOA subject reference, organisation/team/owner, private agent or the existing
sole-reader built-in overlay, original run root, and initiating person. An owned
team agent is insufficient. A background origin additionally names its durable
automation authorization and exact local background consent revision.

The predicate validates the projection; it does not look up live membership or
prove an automation exists. Control-plane admission must derive these fields from
live records and validated lineage, never model arguments or a caller's visibility
claim. The signed executor payload carries `personalAuthority` beside `args` and
`owner`. The local dispatcher binds its run/agent/owner ids to that envelope.
Reserved `nessie/personal-authority` metadata passes it to local code only. Detached
session metadata retains the original proof; launch/resume rechecks the current
local protection fence. Fresh server dispatch must still revalidate live authority.

## One OS-account admission guard

`PersonalInferenceGuard` uses the canonical owner-private
`~/.nessie/personal-inference` directory. Every packaged daemon registers; host
terminal/coding and custom stdio-MCP admissions register under the same exclusive
`admission.lock`. Credentials are written only by `activate`'s callback while that
lock remains held, after independent runtime-inventory verification and existing
session checks. The protection fence is durable before the callback runs. A failed
write retains it. `deactivate` clears credentials before lifting the fence; failure
retains protection. A missing guard beside a profiles directory fails closed.

Registrations carry process identity and a guard version. They are cooperative
runtime evidence, not OS isolation or a complete independent process inventory.
An uncertain process tree keeps its registration; transport closure alone must
not release it. Explicit contained-tree close paths release their leases. Runtime
compatibility verification must reconcile any remaining registrations against
actual process/session evidence; it must never discard them simply to permit login.

Custom MCP catalogue discovery executes host code and therefore requires private
owner-run authority while protected. A cached MCP process receives the same check
on every call. Only the exact control bridge generated for this running executor's
runtime bypasses that discovery restriction; its execution and existing-session
Queue/Push/Steer paths still check the private authority. A similarly named custom
program receives no exemption.

Unpackaged development/test runtimes retain inactive behavior and are not eligible
credential holders. Independent activation verification must reject such a live
participant rather than pretending it is a protected packaged runtime.

## Protected files and exports

`personal-inference-paths.ts` is the one exclusion policy. It resolves real parents,
including aliases and missing destination tails. Workspace grants cannot overlap
the canonical protected subtree in either direction. Existing reads and writes
recheck the root; an old HOME-sized grant is refused. Sandbox snapshots, guest
copies and DeepTest source snapshots reuse that same workspace admission. No
provider credential is placed in a COW copy or a product file result.

## Prerequisites before authentication

There is deliberately no production default for `verifyRuntimeInventory`.
Authentication is not allowed to substitute the registry itself or a constant
successful verdict. It must independently account for old/unmanaged daemons and
detached host sessions and establish their compatible executable/runtime identity.

Windows SYSTEM/service connections cannot select a separate guard by their own
HOME. Authentication must prove the interactive-user connection context and
account for privileged service participants against that same protection scope;
unknown context blocks activation. Service-pipe OAuth token transport is forbidden.

The next tranche must supply that verifier/context boundary, fresh server authority
projections, scoped profile lifecycle and source-aware backend before any credential
write becomes reachable. Cloud disclosure/region policy, billing and unknown-usage
settlement remain separate required consumers of the source contract.

The standalone executor ChatGPT backend uses only the documented public SIWC
catalogue and Responses endpoints through a mandatory scoped auth consumer.
Its composed backend keeps local and cloud discovery independent and dispatches
only to the explicit source. Production composition remains local-only until
the verified auth consumer and source-aware server resource admission are wired.
Provider wire details and fixture evidence are in
[ChatGPT backend verification](../testing/executor-chatgpt-backend.md).

Focused authority regression invocation and the limits of its evidence are in
[personal inference tests](../testing/executor-personal-inference.md).
