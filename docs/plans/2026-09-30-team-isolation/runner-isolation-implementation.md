# Original worker runner registry

Migration `20260930131000_original_runner_registry` keeps the existing execution
allocation surface while separating deployment capacity from product content.
The registry is machine-only. Every runner belongs to one live deployment boot,
with generated boot labels and only compiled provider/mode/availability metadata.
Serving logins cannot enumerate either the registry or historical runner labels.

Registration and heartbeat consume the genuine runtime's original
`runner_registration` tick. Reaping consumes `stale_runner_reap` and changes only
registry state; it cannot read or retire a Team's execution leases. Copied
interfaces, another runtime, a different tick, retired leases and extra fields
remain refused. Both runner registration and the startup DeepSignal comparison
have per-boot cadence keys: another replica's successful check cannot substitute
for this replica's configuration or prevent its own runner heartbeat. The other
global cadence keys retain their original cluster semantics.

The actual worker startup consumes that original `runner_registration` tick
before opening its remaining services. A missing tick refuses startup and closes
the boot; calling the runner writer outside a tick is still refused. The complete
local application evaluation exercises this index path rather than supplying a
test tick around an otherwise incorrect startup call.

Capacity requires an exact execution instance and the original job/sweep claim
on the same genuine deployment boot. An ordinary scoped content transaction
first verifies the instance's current private ancestry and emits a short-lived,
one-use metadata purpose. The fixed control operation consumes that exact
principal, Team, source receipt/fence, instance revision and provider. It returns
only runner ID, provider, availability, compiled modes, boot ID and whether the
runner belongs to the requesting boot. No hostname, free-form metadata, label,
other-Team workload or source content reaches the result.

The focused actual PostgreSQL evaluation checks two boots in one cadence bucket,
registration updates, closed fields, unsigned RPC refusal, private registry
enumeration, original execution capacity, sibling instance denial, replacement
boot refusal, completed receipt refusal and stale registry retirement. This
also proves that lease renewal discovers only the requesting boot's registered
runner, and that job and sweep handlers receive only the frozen fresh-authority
function. Their private nonce and boot token remain inside dispatch.

On the independently provisioned restricted PostgreSQL fixture
`nessie_team_isolation_db_api_0930_fcb6972e`, the runtime Team-isolation Turbo task
passed 73 tests with zero skips (five successful tasks). Those tests combine
actual database proofs with controlled provider and source tests. All five
restricted-role catalogue checks, the focused lint and the runtime Turbo type
check passed. Full integrated login, migration, maintenance, native delivery and
production cutover verification remain required before backend deployment.

`createWorkerControlServices` now accepts only the genuine registered dispatch
runtime and returns four frozen, zero-argument fixed-purpose functions. Each
consumes its own original claimed tick; the package entry point exposes no
callback, signer or proof supplier. DeepSignal comparison can privately renew
only that same boot's control admission. The runtime task again passed all 73
tests with zero skips, including copied-runtime, unknown-purpose, wrong-tick and
retired-function refusal; focused lint passed. The private purpose bodies still
refuse missing SQL actions, missing manifests and an uninstalled registry
importer. This construction proof does not claim those remaining actions are
implemented or deployed. The duplicate global builtin descriptor intention is
removed after actual complete local startup showed its RPC had no implementation.
Builtin tool surfaces use their existing admitted Team registry; the separate
three-row public connector seed retains its original native producer.

Mechanical services use the same genuine runtime and a private frame installed
only around the actual claimed sweep handler. The frozen public functions accept
no target, Team, user or proof. Each matches its fixed kind and consumes the
original claim's freshly renewed authority, receipt and fence. Callers outside
that handler, copied runtimes, another kind and a retired source remain refused.
The runtime task passed 73 tests with zero skips after this addition, including
an actual PostgreSQL original-frame positive and terminal-source denial; the
five-task runtime type check and focused lint passed. These checks establish the
private frame and closed DTO contracts. The mechanical SQL actions remain a
separate prerequisite; this construction entry does not claim those actions ran.

`20260930131500_expired_original_auth_retirement` installs the closed
`expired_refresh_retirement` purpose. The genuine original BOOT and tick may
retire at most one hundred currently expired families per call. The private
NOLOGIN owner reads scalar family/expiry metadata only, removes the exact
encrypted upstream handle and private cookie-use receipts, and revokes the
family's local tokens and push bindings. No family selector, cutoff, token hash,
encrypted credential or retired identifier is accepted or returned. An expiry
extension under the original family lock preserves the family.

The shared tick proof now checks elapsed database time after a lock wait,
including the signed control assertion, original BOOT and exact claimed tick.
A statement's earlier timestamp cannot keep an expired lease alive. Six actual
PostgreSQL checks passed with zero skips on the root-owned `79f23255` fixture,
including natural lease expiry while held on a family lock, retention of live
own/sibling families, and all five restricted-login catalogue checks. Full
committed-history replay and serving-process integration remain separate
verification steps.

The combined original-admission/runtime task on the same fixture passed 75 tests
with zero skips, and all ten selected Turbo build/type-check/test tasks passed.
This includes strict current UOA role admission and the existing two-Team queue,
realtime, runner, source and credential-comparison regressions. Focused lint
passed. Provider exchanges remain controlled; backend production has not been
cut over.
