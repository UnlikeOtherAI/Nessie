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
runtime and returns five frozen, zero-argument fixed-purpose functions. Each
consumes its own original claimed tick; the package entry point exposes no
callback, signer or proof supplier. DeepSignal comparison can privately renew
only that same boot's control admission. The runtime task again passed all 73
tests with zero skips, including copied-runtime, unknown-purpose, wrong-tick and
retired-function refusal; focused lint passed. The private purpose bodies still
refuse missing SQL actions, missing manifests and an uninstalled registry
importer. This construction proof does not claim those remaining actions are
implemented or deployed.

Mechanical services use the same genuine runtime and a private frame installed
only around the actual claimed sweep handler. The frozen public functions accept
no target, Team, user or proof. Each matches its fixed kind and consumes the
original claim's freshly renewed authority, receipt and fence. Callers outside
that handler, copied runtimes, another kind and a retired source remain refused.
The runtime task passed 73 tests with zero skips after this addition, including
an actual PostgreSQL original-frame positive and terminal-source denial; the
five-task runtime type check and focused lint passed. These checks establish the
private frame and closed DTO contracts. The mechanical SQL actions and expired
refresh retirement SQL are separate prerequisites still awaiting integration
and actual database verification; this entry does not claim those actions ran.
