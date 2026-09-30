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

## Follow-up at f72496ac8: fixes reviewed, blockers remain

Fetched and integrated `origin/codex/clients-menu-sections` at
`f72496ac874045e1b8efa3b2f6cb8285e2e1a0d2` into this review worktree. The merge
commit is `45f54a2cf`; it was pushed immediately. This follow-up changes only
this report and reviews the committed backend. No runtime tests were run.

### Resolved or substantially improved

- Finding 1: the HubSpot type-selection expression is parenthesized correctly.
- Finding 2: current-turnover updates have an association path, both relation
  entry points validate its business/metric semantics, and observation
  metric/entity edits are restricted. Partial replacement handling remains
  incomplete as described below.
- Finding 3: durable pending intent and restart reconciliation now exist, and
  `replaceSetupId` permits a fresh reviewed setup. This resolves the original
  unconditional rejection pattern for steps whose live completion can be
  reconstructed; it does not cover every composite/native side effect yet.
- Finding 4: pair, label and limit are individual steps; returned label IDs
  are persisted before subsequent steps. This fixes loss after a later limit
  or target failure once the label receipt has been saved.
- Finding 6: sealed canonical record values are revalidated on confirmation,
  including reference targets; relation confirmation repeats turnover and
  non-parent replacement checks.
- Finding 7: generic object definition now has an actor/scope-bound native
  continuation and verifies the created object afterward.
- Finding 8: compatibility checks now cover writable/required fields and
  reference cardinality. Mapping writes and update invariants still have gaps.

### A. P1 — Clean HubSpot setup cannot observe a newly created legal-parent pair

`hubspot-authority.ts:42-48` enumerates pairs from contacts↔companies,
custom-object schema associations, and already mapped relation IDs. Before the
legal-parent label exists there is no mapping for companies→companies, and
companies is not one of `custom`. The `pair` substep creates that standard
self-pair but returns no ID or catalog-discovery hint (`159-165`). Its next
fresh catalog therefore still does not query companies→companies. In
`profile-proposal.ts`, the pair step remains `create`, so setup falls into
`reconcile_required` after a successful native write. Re-review cannot fix the
missing catalog discovery.

**Fix:** explicitly discover each proposed mapped role pair, including
standard self-pairs, as part of the authoritative catalog/proposal. Distinguish
a missing pair from a denied/unavailable metadata read. A native pair receipt
can retain its exact from/to object IDs, which are structural configuration.
Test a fresh HubSpot portal with no prior legal-parent mapping through pair,
label and limit completion; a fixture that always includes the self-pair will
miss this failure.

### B. P1 — Required model fields and affiliation places can be removed after creation

`profile-values.ts:12-16` enforces required profile values and an affiliation
place only when `!input.record`. HubSpot returns `profileRequired`, but
`provider.ts` and `clients-field-values.ts` still test only `field.required`.
Thus a model-required, native-optional observation field such as `money`,
`source` or `basis` can be cleared on update. `source: ''` also passes if the
native field is optional. The required-model flag used to certify setup is
not the same constraint enforced on a later write.

On DeepCRM, an affiliation's optional business and location references can
both be cleared by record update. On either provider the relation API can
unlink the affiliation's person/place associations without checking the
resulting affiliation model. Creation validation alone does not maintain the
promised affiliation.

**Fix:** make effective requiredness explicit in shared validation and enforce
it on changed required fields on both create and update. Validate the resulting
business/location choice on record and relation mutations, including inverse
entry points and continuation. Avoid forcing unrelated edits to disclose
redacted fields; check relevant changed constraints and refuse unsafe changes.
Test clear/null/empty-string updates and unlinking the last affiliation place.

### C. P1 — Partial parent and turnover replacements still lack complete reconciliation

`relations.ts:106-120` catches failure of the new-parent link and bumps the
authority revision, which improves the prior implementation. However the old
parent unlink is outside that catch. A timeout after an accepted unlink or a
process exit before the link still leaves no durable intent/result and no
revision bump. Even the caught path returns only a generic partial error;
the original replacement cannot resume because its displaced-parent predicate
now fails. A link timeout is ambiguous: the new parent may already exist.

The new turnover `updateAssociations` has the same boundary. It unlinks the old
selection and catches a subsequent link error, but no revision invalidation
or exact observed result reaches the service. Additionally `hubspot.ts:update`
changes associations before PATCHing ordinary properties; failure of that
PATCH can leave a changed selection with a generic failure and no invalidation.

**Fix:** retain a scoped structural mutation intent and reconcile the exact
old/new association states after failure/restart, or implement an equally
explicit reauthorized recovery contract that exposes the observed state and
handles ambiguous timeouts. Invalidate after every confirmed partial write.
Do not label an unknown outcome “removed” or “linked” until re-read. The same
machinery should own parent and turnover replacements, rather than separate
incomplete two-call sequences. Test failure/process death after unlink,
accepted-link timeout, and property-PATCH failure after a turnover change.

### D. P1 — HubSpot composite setup restart loses its presentation intent

The durable `pendingStep` stores only its key and unaffected fingerprint.
For a new HubSpot currency/location/hours field, the provider creates a native
string property. Its presentation mapping is added only after the provider
call returns (`profile-setup.ts:185-193`). If the process exits or the native
response times out after creation but before that mapping is persisted, the
next snapshot sees an ordinary text property. It does not recognize the step
as `existing`, so the restart reconciliation rejects the changed fingerprint.
A fresh review also sees a type conflict. The saved pending step does not
currently restore its own intended typed presentation during reconciliation.

**Fix:** persist the structural intended presentation before issuing the native
write, or reconstruct it from the frozen versioned step after verifying the
exact newly created property's native shape. Scope that trust to this pending
operation, not any similarly named existing string property. Test process death
and timeout immediately after creation of each encoded composite and repeated
primitive field, before the post-call mapping save.

### E. P2 — Direct mapping writes bypass the new compatibility checks

`profile-setup.ts:verifyMapping` remains an existence check for object/relation
IDs plus a writable-field check for presentations. The `mapping` endpoint
persists that result directly; it does not run the revised
`compatibleProfileField` or validate relation role endpoints/direction. It can
save `legal_parent` pointing at a person-to-company relation or map multiple
incompatible roles to the same object. Provider `references()` chooses the
first matching role, making those aliases ambiguous. The setup proposal's
better checks do not protect this separate write path.

**Fix:** share semantic mapping validation between review, install and mapping
writes. Validate role object compatibility, allowed role aliasing, each mapped
relation's from/to role IDs, cardinality and direction, and the native encoding
required for a presentation. Permit deliberate partial mappings explicitly;
do not silently certify a partial map as a complete usable model. Test the
mapping route itself with swapped endpoints, wrong cardinality and conflicting
role aliases.

**Follow-up verdict:** retain the design approval, but do not consider these
backend flows complete until A–E are addressed and the focused provider/service
cases pass. Existing fixes are meaningful; this list targets remaining concrete
paths rather than reopening the accepted architecture or unfinished UI.

## Final focused follow-up at a6c9a42b2

Reviewed pushed integration `a6c9a42b2`, containing feature commit
`177b19918`, after merging into the dedicated review branch (`9001d6d1e`,
already pushed). No implementation changes were made by this reviewer.

**Backend verdict: prior blockers A–E are addressed in the inspected source.**
One concrete creation-draft UI defect remains below. This is not a claim that
the unfinished headless journeys have passed.

| Prior blocker | Inspected resolution |
| --- | --- |
| A: standard self-pair discovery | HubSpot catalog explicitly includes companies→companies and enumerates mapped/proposed profile pairs before setup needs their label receipts. |
| B: required updates and affiliation unlink | Effective requiredness combines native and profile requirements in `validateCrmValues`; `validateProfileValues` checks resulting affiliation places; shared relation policy checks the resulting source values before unlink, including inverse entry points. |
| C: partial replacement recovery | Parent and turnover replacement use a durable actor/scope-bound intent before unlink, fresh exact reads before subsequent writes, persisted recovery state on failure, a pending-read endpoint and a continuation that revalidates current mapping and semantics. HubSpot turnover is protected from the ordinary record-write path. |
| D: lost composite presentation | Setup saves intended typed presentation in its journal/mapping before the native property write, allowing the post-restart snapshot to classify the resulting string field correctly. |
| E: direct mapping validation | Mapping writes reject role aliases and validate mapped relation endpoints, cardinality and applicable presentation constraints through the proposed mapping's provider view. |

The original expression-precedence and generic native-object confirmation
fixes remain present. Sealed canonical values are revalidated on native record
continuation, and relation continuation uses the shared live policy checks.

Relation direction is now separate from pagination: the browser sends
`relationDirection`, while the pager owns `direction=forward`; the route
validates and translates them. The shared detail/related components are keyed
by account identity, authority revision, object and record. Mutation results
check the mounted identity fence before callbacks, and object-definition
confirmation uses `/objects/continue` with the shared feedback controls.

### Remaining P2 — New-record drafts collide across parent contexts

`admin/src/components/features/comms/crm-records/CrmRecordForm.tsx` builds its
draft key from identity, authority/schema revisions, object and
`record?.id ?? 'new'`. It does not include the contextual parent or
`initialValues`. `CrmRelatedRecords.tsx` prepopulates related creation with the
current business/person/place reference, and `CreateCrmRecordDialog.tsx` passes
that as the form's initial draft.

Reproduction from the actual state flow:

1. From business A, start a new address or affiliation. Type a name or other
   value, then close without submitting. The saved draft includes A's
   prepopulated reference plus the edited value.
2. Open the same related-object creation from business B under the same
   authority/schema revision.
3. The create draft key is identical. `useDraft` restores A's saved values in
   place of B's initial values, so the form opened from B can submit a record
   belonging to A. This does not require an account switch or forged request.

**Fix:** give contextual creation an explicit stable draft context containing
the authoritative parent object/record identity and relationship/initial-value
purpose. Pass it through the shared creation dialog into the draft key. Keep
global creation distinct. Do not use the display name as identity, and do not
remove safe draft restoration to fix the collision.

**Required browser regression:** edit and close A's contextual draft, open B
and verify B's reference with no A values, then reopen A and verify its own
draft is restored. Exercise address and affiliation entry points, including
global create after a contextual draft.

### Verification status

The orchestrator reports 14 provider/disposable-Postgres tests with zero skips,
39 typecheck tasks and 2,963 admin tests passing before the latest small UI
feedback edits. I did not rerun those suites and do not independently certify
those run results. This review is source-based. The requested rich headless
flows, responsive screenshots and real-provider claims must retain their
separate observed verification status. After the draft collision is fixed and
its regression passes, this focused review has no other concrete blocking
finding at the inspected revision.

## Narrow follow-up at 48c3a3166: contextual draft finding resolved

Reviewed the committed contextual-draft fix and new setup notices/browser
orchestration cases at `48c3a3166` (the subsequent integration `0dc66e4ab`
adds this report). Source was read through Git without editing the integration
worktree. This review changes only the report.

**Verdict: the remaining contextual-creation P2 is resolved.**

- `CreateCrmRecordDialog` requires a stable context key and label whenever
  initial values are supplied; global creation has its own explicit default.
- `CrmRelatedRecords` derives that key from source object ID, source record ID,
  target role and target field. Display names are labels, not identity.
- The dialog's form mount key and the persisted new-record draft key both
  include that context, alongside the existing account/authority/schema scope.
  Therefore A and B no longer share an address or affiliation draft; reopening
  A retains A's own draft. Contextual prefilled fields are also visible in the
  form's primary group, and the dialog names its parent.
- The new browser assertions check A→B→reopen A with distinct draft names and
  the expected native parent reference. The orchestrator reports this passed
  for HubSpot at 1440, 820 and 390 pixels. I inspected the assertions but did
  not rerun them.

The new setup capability notice uses the catalog's individual capability
states, and the orchestration cases cover reviewed mapping fidelity, explicit
native confirmation, stopping after an ambiguous response, status restoration
on reload, separate approval-required behavior and unavailable capabilities.
Those fixtures explicitly scope themselves to browser commands; they do not
pretend to exercise native setup persistence. I found no clear blocking
mismatch in these additions. Their still-running results are not certified by
this review.

Minor copy refinement, not a delivery blocker: the unauthorized notice says
“Your CRM account does not have permission.” For HubSpot the configured
connection's permissions are the relevant authority, so “The CRM connection
does not have permission for this operation” would describe both provider
paths more accurately. Keep this wording separate from subscription support.

No new evidence reopens backend findings A–E. This focused review has no
remaining concrete blocker. Completion still requires the orchestrator's
outstanding rich-flow/setup-flow verification and normal delivery checks;
no test or production result is inferred from this source approval.
