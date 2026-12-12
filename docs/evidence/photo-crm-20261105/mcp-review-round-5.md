# CRM MCP adversarial review — round 5

Base: coordinator integration `7fdff5a2c158db64d964e9e7b3b4627f3310fa89`,
merged into the reviewer branch without resetting prior work. Source was edited
on Windows Minis; the coordinator owns heavy execution and live Full Send.

## Photo failure-path checkpoint

Three concrete failure paths were corrected together:

- An initial native confirmation response could be lost before the browser had
  its token. An exact original-body retry now rechecks current rights and the
  actual authority/native schema, then returns the same sealed pending token
  and native message. It neither creates a second challenge nor confirms it.
- An unrelated authority cache revision bump stranded a valid pending create
  confirmation. Its canonical human continuation now locks the selected team
  and validates the durable receipt's actor/subject, exact original input hash,
  actual authority signature, native object/schema and idempotency key. Only
  cache revision drift is tolerated; an actual authority/schema change or a
  changed/superseded token refuses. A completed receipt reads its original
  native record instead of issuing another confirmation.
- Hours presentation was saved before native field definition. The shared
  finish now applies product presentation only after native success, including
  confirmed completion. Native failure or a still-pending definition changes
  neither presentation nor authority cache revision.

The retained token is encrypted pending-operation intent, including original
arguments/values, not a CRM record authority or cache. It is unusable after its
original 14-minute expiry, never renewed by recovery, cleared on success, and
physically cleared by the existing cluster-locked API approval maintenance pass
every 60 seconds while services are available. During downtime encrypted bytes
remain until the next successful pass. Expiry clears only this intent, never
the durable receipt or an unknown outcome. No new CRM-value read surface exists.

The retired HubSpot storage path remains unsupported. A rejected pre-dispatch
entry now supplies explicit `not_applied` proof so it cannot freeze a new form;
no HubSpot provider write or second storage path was restored.

Canonical PostgreSQL regressions cover lost initial challenge, same token/no
expiry renewal, cache-only bump, exact human confirmation, original-body done
readback, ciphertext clearing/expiry, foreign actor refusal, failed/pending
Hours definition and successful confirmed presentation. The focused gate owns
these cases; syntax/diff checks pass, execution awaits coordinator verification.
The two reviewer-owned tool files were normalized to LF as requested.

Follow-up review corrected confirming-state Retry to use the recorded exact
human continuation instead of unconfirmed Create. Its regression models a
provider that always challenges unconfirmed calls, commits the first Confirm
and loses that response: recovery must use the identical continuation, retain
one challenge and one record. Exact deployed DeepCRM SHA `4b36421288493df4f262519a8b98df1cc651feba`
was also read: standard `crm_record_create` directly calls the record service,
without structural confirmation/`withApproval`; record authorization precedes
key replay. The regression therefore does not invent a claim that today's
standard company create elicits a confirmation.

A separate direct photo blocker was found: JSON.stringify-based Hours-schema
comparison depended on object-key order although native JSONB reorders keys.
Typed Hours now recognizes the exact canonical JSON contract regardless of key
order; changed schemas stay JSON. A late accepted native definition can finish
its product presentation after a fresh reviewed schema read only when all
relevant native field identity/definition facts exactly match. A conflicting
existing field refuses and the native definition is never issued twice.

## Exact private preparation requests

The primary one-use proof now covers canonical PA template/outreach/profile
writes with family-owned target facts. Templates and settings perform no CRM
authority lookup. Wording and HTML retain the canonical limits, without the
photo scalar/16 KiB cap. The model judges the full exact request and values;
unknown/foreign private authors, delegated or deleted triggers, revoked sources,
changed arguments or target contracts still refuse. Profile actions consume
their normal per-call approval first, and internal native self-confirmation
remains impossible. Cancellation binds batch identity/revision without delivery
counts or provider timestamps that change while the person asks to stop it.

The existing outreach tool now has readonly channel/contact-list discovery.
Public channel discovery was extracted unchanged to a domain service before
internal reuse; contact lists reuse the existing selected-team service. Target
resolution uses these services and canonical template/batch/profile/CRM reads.
References to record audiences require their current canonical person-record
read grant; templates used by a batch require the template read grant. Those
prerequisites remain explicit entitlement checks. The generic source guard and
customer Send/Resume paths are unchanged. Canonical DTOs conservatively add
requester-private source evidence because they do not certify native visibility.

Core private record writes deliberately keep the existing scalar/typed-Hours
subset and 16 KiB exact proposal bound. Arbitrary JSON documents, file export,
non-Hours schema edits and internal self-approval are not granted by this proof.
Large record audiences may fail current reads, the utility model's context
capacity or the 30-second consume deadline; they are never truncated or silently
sent. Public human MCP and ordinary team-source canonical paths retain their
full input contracts. No blanket private-workflow completion is claimed.

New fixtures cover full-length HTML without CRM, exact template/source changes,
settings revisions, changing delivery counts during cancellation and reviewed
profile changes. PostgreSQL/SDK coverage compares internal/public channel and
contact-list discovery and excludes another team. Profile mapping now uses the
same exact Hours JSONB-order-independent schema comparison as typed records.
Tool guidance explicitly describes fresh-schema/exact-definition recovery after
a lost Hours-definition response. Changed-file ESLint, syntax and diff checks
passed on Minis; execution and integrated typechecks remain coordinator-owned.

## Bounded public native decisions

The existing generic approval API has no MCP adapter. Its policy explicitly
rejects device-grant approval for Clients Send, while native CRM decisions use
their own exact-person/different-approver/current-role predicate. The new public
adapters therefore expose only native CRM list/get/answer, not generic approval
resolution. They reuse canonical visibility, display and effect services and
accept only the request id/resolution/note. A separate product-record confirm
accepts only its sealed continuation plus explicit confirmed:true. Public
profile advance now permits the canonical exact reviewed pending confirmation;
the internal PA path remains unable to self-confirm.

The public surface now has 17 base CRM operations plus watches, profiles and
three native decision operations (28 CRM-prefixed tools in total). SDK/DB
regressions cover original-person confirmation, different owner-only approver,
foreign team/person, absent Clients write scope, missing request, native-only
listing and refusal to answer a protected generic publication request. These
tests remain controlled transport; real human/native decisions are coordinator
acceptance. The focused gate also runs the existing full native approval suite.

The native decision builder depends only on Prisma, human admission and the
domain-owned display port. The existing display projector was refactored to
that explicit port before reuse; neither service imports route-layer types.
