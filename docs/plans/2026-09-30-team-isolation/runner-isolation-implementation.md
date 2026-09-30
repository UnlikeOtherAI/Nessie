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
