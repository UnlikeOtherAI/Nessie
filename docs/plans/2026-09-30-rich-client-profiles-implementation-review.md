# Astra implementation review: provider and setup boundaries

Reviewed committed revision `13b31d3c5` only, using `git show`; the integration
worktree's uncommitted changes were not read or modified. UI integration is
still underway and is deliberately outside this verdict. No tests, builds or
servers ran. This is a source review against the accepted rich-profile plan.

**Verdict: implementation has blockers.** The scoped adapters and shared
service are the right structure, but the issues below prevent safe complete
provider flows. File references below are relative to
`api/src/services/comms/crm-records/` at the reviewed revision.

## 1. P1 — Every mapped HubSpot presentation becomes unsupported

`hubspot.ts:38-42` computes:

```ts
presentation?.type ?? ['file', 'html'].includes(property.fieldType) ? 'unsupported' : ...
```

The nullish expression is the ternary condition. A mapped type such as
`currency`, `hours`, `location`, `email` or `url` is truthy, so its resulting
type is `unsupported`. Such fields become read-only, bypass their typed decode,
and conflict with setup compatibility. This breaks the principal HubSpot
composite path.

**Fix:** parenthesize the fallback ternary or use an explicit branch for the
presentation, preserving native file/html read-only restrictions. Test each
mapped presentation through schema, read, write and setup's next snapshot.

## 2. P1 — Selected turnover has no valid HubSpot write path, while the relation path bypasses its validation

`hubspot-authority.ts:65-77` marks every reference `immutableOnUpdate: true`.
`provider.ts` rejects an update of such a field. `profile-values.ts:17-23`
rejects current-turnover selection on create because there is no existing
business record. Consequently a HubSpot business can never acquire its
selected turnover through the record API.

Meanwhile `relations.ts:50-105` accepts an ordinary link for the mapped
`current_turnover` relation without calling `validateProfileValues`. Given an
empty selection, a caller can attach an observation for another business or
with metric `revenue`, contrary to the invariant enforced by record writes.
The ordinary unlink/link workaround therefore is both incomplete and unsafe.

**Fix:** give selected-observation changes one shared semantic mutation that
works through the provider's association mechanism, checks metric and entity,
and is called by every entry point (including confirmation). Allow explicit
selection, replacement and clearing, without making every reference freely
mutable. Verify business A cannot select business B's observation through
either route or a reversed direction. Verify selection can succeed on an
existing HubSpot business and survive a reload.

Also protect the invariant when editing an already-selected observation:
changing its metric or entity must not leave another business's selection
silently invalid. Either constrain those identity changes or explicitly
resolve the affected selections under current authorization.

## 3. P1 — Setup cannot recover across process death or a failed reread after success

`profile-setup.ts:109-112` rejects a differing fingerprint before examining
whether the current pending step is now complete. Reconciliation occurs only
inside the mutation's catch block (`132-141`). If upstream accepts a write and
the process exits before persist, or its following snapshot fails, the next
advance sees the changed fingerprint and throws forever. The journal still
has the old fingerprint and no receipt. Provider idempotency is never reached.

Additionally, `advance` immediately returns for `approval_required` and
`reconcile_required` (`110`), while `install` rejects any unexpired incomplete
journal. An expired native confirmation becomes an error/reconciliation state
rather than offering a fresh review. There is no action that transitions these
states back to a reviewed runnable operation before the one-hour expiry.

**Fix:** persist a structural pending operation before the external request.
On each resume, reconcile that exact pending operation against live schema
before treating fingerprint drift as unrelated. Keep a verified before-state
fingerprint for unaffected structures. Add explicit re-review/reconcile/resume
transitions that retain structural receipts, invalidate old continuations,
and recheck the actor/admin/current schema. A reconciliation read failure must
leave a retryable state, not a journal that cannot advance. Test process death
and read failure immediately after every successful external write, plus
approval completion and continuation expiry.

## 4. P1 — HubSpot reference setup is an unjournaled multi-write operation

`hubspot-authority.ts:136-162` defines the object pair, creates a label and
sets its maximum cardinality, repeating for every target role. It returns
`relationIds` only after all calls succeed. If label creation succeeds but
limit creation or a later target fails, the journal loses the already-created
label's exact returned ID. Setup then cannot resume safely without duplicate
creation or manual remapping. This is a normal partial-success boundary,
not merely an unknowable timeout after a request.

There is a second reconciliation concern: `unaffectedProfileFingerprint`
excludes the mapped label IDs for the step, but defining a previously absent
object pair can introduce provider default associations as well. Those
legitimate side effects are not in the mapped-label exclusion, so a successful
step can be marked `reconcile_required`. Pin this with an actual provider-shaped
catalog before/after fixture rather than a fixture that returns only the new
label.

**Fix:** split pair definition, each label definition and each limit write
into individually recorded structural steps. Persist each returned identity
before the next call; on retry, reuse only that verified exact identity. Model
the verified expected native side effects in fingerprint comparison. Do not
recover by matching display labels. Test failure after every substep and after
the first target of a multi-target reference.

## 5. P1 — HubSpot parent replacement can remove the old parent and leave no recoverable result

`relations.ts:98-105` first unlinks the old parent, then links the new one.
If the second call fails or its result is lost, `finish` is not reached. No
partial mutation state or authority revision is recorded. A retry of the
original replacement fails the old-parent check because that parent is now
gone. The `CRM_PARENT_REPLACEMENT_PARTIAL` branch only handles a non-done
unlink; it does not handle the common partial outcome after a successful
unlink.

**Fix:** explicitly journal/reconcile the two-step operation, or use a proven
provider atomic replacement if available. Return a distinct partial result
that states the actual relationship state and supports reauthorized resume;
advance cache/revision state for the confirmed unlink. Do not blindly roll
back against potentially concurrent changes. Test timeout/failure after
unlink, after link, and a concurrent external parent mutation.

## 6. P1 — Record confirmations do not repeat profile/reference semantic validation

`service.ts` validates profile values during `write`, but `confirm` only
rechecks the source record's version and writable fields before forwarding
native arguments. It neither reruns profile validation nor reconstructs and
reauthorizes the selected reference semantics. For example, after a turnover
selection requests confirmation, its observation can change metric or entity
upstream without changing the source business version. Confirmation still
accepts the now-invalid selection.

`relations.ts:126-143` reruns parent checks, but non-parent cardinality
replacement checks from the initial write are not repeated. An initially
empty many-to-one source can acquire a link upstream while confirmation is
pending. A later native link can replace that newly existing relationship
without the explicit replacement path the initial write would require.

**Fix:** share preflight validation between initial and continued writes,
using sealed canonical intent rather than trusting only low-level native args.
Recheck affected endpoints, profile semantics, current cardinality and possible
displaced links immediately before continuing. Keep provider-native policy
checks as an additional boundary. Test source-unchanged/target-changed turnover
and an external relation added during a pending confirmation.

## 7. P1 — Custom object confirmation is discarded and has no resume path

`profile-setup.ts`'s `defineObject` throws
`CRM_OBJECT_CONFIRMATION_REQUIRED` whenever the provider returns confirmation
or approval. Its comment says to resume through a setup proposal, but setup
is generated exclusively from `CLIENT_PROFILE_OBJECTS`; an arbitrary custom
object definition is never part of that proposal. The pending requestState
and arguments are discarded. The generic object capability therefore cannot
complete on a DeepCRM policy requiring native confirmation.

**Fix:** return and retain an actor/scope/schema-bound continuation for generic
object definition, or include explicitly reviewed custom object steps in the
same resumable setup machinery. Reauthorize before continuation and re-read
the created object's identity afterward. Test a custom object unrelated to any
profile role under native confirmation and approval-required policies.

## 8. P2 — Compatibility can certify definitions that do not satisfy the model

`profile-proposal.ts:8-20` compares type/multiplicity and selected target or
option metadata, but ignores requiredness, writability, relevant limits and
reference relation cardinality/direction. An existing read-only currency field
or optional financial source can be accepted as compatible with the writable,
required model. The initial install records all such steps as completed.
`profile-setup.ts`'s `verifyMapping` also checks relation existence, not that a
relation actually connects the mapped semantic roles in the required direction.

HubSpot field creation does not update custom-object requiredProperties, and
its schema obtains requiredness from that list. Therefore merely setting
`required: true` in `ProfileFieldSpec` does not make `source`, `money`, `basis`
etc. required in the resulting live form. Current `validateProfileValues`
checks dates, not these other required model fields. An affiliation can also
be created with a person but neither business nor location, despite the
promised person-to-place affiliation contract.

**Fix:** make compatibility and mapping validation include the actual semantic
requirements. Either configure them in the provider when supported or enforce
clearly declared model requirements in the shared server validation without
claiming they are native schema constraints. Require an affiliation to target
at least a business or location and define whether both is valid. Refuse an
incompatible existing definition with an explicit mapping/remediation choice;
never silently alter it. Test optional/read-only/incorrect-cardinality existing
fields, swapped mapped endpoints and missing required observation values.

## Verification to run after fixes

Use narrow service/provider tests with provider-shaped catalogs and actual
state transitions, not one permanently successful mock return. The critical
journeys are a complete clean setup, interrupted setup resumption, native
confirmation, turnover selection on HubSpot, and parent replacement failures.
The accepted browser and real-provider verification remains required when UI
integration is ready. This review does not question already-verified HubSpot
standard object IDs or API paths; its findings concern the local implementation.
