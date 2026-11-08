# T03C native association prerequisite

The protected native-association producer is unbound. This record does not
introduce an issuer, accept a receipt or authorize a provider launch.

Source inspected in the assigned `t3-2b296112` checkout: private
`19bc5d5a683063df0f9d4cd82c18d48973b9af61`, public
`fff8fefc662d5d326251d253860540233fe1cc87`. Both exact parent prerequisites were
fast-forwarded without conflict and pushed on `t3/t03c-custody-continuation`.
The private indexed executor pin remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`; no pin advancement is part of this work.

## Existing evidence and missing authority

`executor/windows-common/src/custody.rs::Record` records supervisor and child
process generations, owner SID, session ID, release digest, Job name and runtime
kind. `executor/service-windows/src/custody.rs::HostAcquire` authenticates the
native pipe caller, release and managed parent, stores its controller/runtime
generation and Job, and returns `{acquired:true,nonce}`. `HostRelease` observes
membership independently. These are actual process-custody checks; none binds
the original operation, initiating actor, original source root/generation,
provider session or native conversation association.

`executor/native/src/t3_source/issuer_signing.rs` signs only these domains:

- `nessie.t3.retained-import.issuer-enrollment.v1`
- `nessie.t3.retained-import.approval.v1`
- `nessie.t3.retained-import.live.v1`

Those keys and approvals do not authorize native execution. No execution-purpose
enrollment, protected reservation operation, association signing domain, receipt
intake verifier or canonical prospective launch-target producer exists in the
inspected composition. T07 also confirms its effect route has no association
receipt intake. T08's `consumeT3NativeEffectAdmission` therefore correctly ends
in `T3_ENVIRONMENT_NATIVE_AUTHORITY_UNBOUND`.

Authenticated `operation-initiation.ts` actor provenance is necessary but not
an association. Alias rows, credential-store hashes, raw daemon DTOs, machine
credentials and callbacks asserting trust cannot fill this gap. No duplicate
UOA human or membership records were introduced.

## Required phase boundary

The intended private consumer remains
`packages/executor-manage/src/t3-session/authorization/native-association.ts`:

```ts
consumeVerifiedT3NativeAssociation(tx, {
  actor, credential, initiation, request, requestDigest, selection,
}): Promise<{
  expiresAt: Date;
  associationId: string;
  providerCredentialBindingId: string;
}>
```

This symbol is not implemented as a successful producer. It needs evidence
from an actual protected creator, not a callback supplied to this consumer:

1. Admit the authenticated original operation and canonical prospective
   nonthread graph target before local preparation. The protected service must
   validate that admission and actual managed runtime generation before
   reservation. Reservation never launches providers or opens credentials.
2. Enroll a dedicated execution-purpose protected issuer with the backend.
   Resolve its immutable release/runtime identity from that trust anchor,
   never a key carried by the receipt. Reservation and association require
   distinct versioned signing domains, challenge nonce, expiry and replay rules.
3. Attest actual controller/parent birth identities, source root/generation,
   provider instance, exact original environment/thread/provider-session IDs,
   credential binding, initiating actor/reference, epoch/runtime generation and
   original operation IDs. Bind both digest domains explicitly: T08's original
   request SHA-256 and T07's stored relay HMAC. Copy no human/profile records.
4. Keep reserved runtime identity distinct from established native identity.
   Current `T3EffectSelection` requires an established native ID and
   continuation/history keys. A provider that allocates its ID after a protocol
   request cannot truthfully supply that prelaunch. It needs a separately
   admitted launch phase and protected receipt of the actual provider-assigned
   ID before association. Never insert a placeholder ID or reuse launch grants.
5. T07's authenticated machine intake must verify that protected signature,
   enrolled issuer, nonce, phase and current relay. T08 consumes exact targets
   and stores only product association/receipt references under its transaction.
   Restore additionally requires independent native writer/custody evidence;
   historical ownership does not suffice.

These are requirements, not a wire schema declared trusted by this document.
The execution-purpose trust anchor and phase-specific launch producer require
agreement with T07/T08 before an accepted receipt can be implemented.
`requestT3EffectAuthority(directory, VerifiedT3EffectGrant, signal?)` remains the
legitimate finite-effect consumer after that composition exists. It rejects raw
selections and conflicting issuer enrollment.

## Serializer and release dependencies

The independently supportable byte transport enters through
`startAgentByteProcess`. Its ABI and unrun fixtures are in
[protected provider bytes](../../executor/docs/protected-provider-bytes.md).
Generic SDK stdin remains closed until the original serializer carries an
admitted operation with its concrete frame before queueing. That requirement
and native-association issuance are independent; resolving either alone does
not authorize input.

The installed service baseline
`e799a7aa3dc53d8430a925ba3027b2039adca7ae` must retain its security changes in any
candidate. This source has not established that reconciliation. No service
replacement, downgrade, signing or install occurred. Existing Azure Artifact
Signing remains the path after a concrete compatible package and serial lane
are approved. Preserve `t3-8c00bf26`, its draft04000 and manifest/evidence; the
previous preservation record remains authoritative. No migration was frozen,
invented or applied here.

The pending manual journey needs a disposable synthetic signed route, protected
release manifest and managed parent: launch, bound input, deferred Codex input,
revoked/expired operation, uncertain ACK, crash and child clearance. No personal
provider/session may be its input. UI/WebMCP/internal/external MCP must enter
the same admitted operation and receipt, never a direct process tool. No such
journey ran in this source-only window.
