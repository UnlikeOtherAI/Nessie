# Agent Store moderation display contract

## Approved requirement and implementation status

Authorized Nessie staff must see the publishing person and organization in the
existing cross-organization Agent Store moderation queue, submission detail and
its nested listing preview. This product requirement is approved. No further
product approval is needed to design this purpose-specific access.

The interface below is a **proposal, not an existing or accepted UOA API**.
There is no Nessie adapter or runtime cutover for it. Current queue code still
reads local profile/hierarchy copies; that remains an open N03 violation.
No UOA files, credentials, grants or data were changed. No UOA validation was
run or requested; the previously rejected validation action remains untouched.

## Existing seams checked

Read-only source inspection used UOA revision
`eda87af37bdc30f76f7fdb93e767a593da478de6`, not runtime evidence:

- `Docs/Auth/profile-authority.md` and `API/src/routes/root/schema.profile.ts`:
  exact-org historical display requires current actor standing in that same
  organization. A reviewer's product super-admin flag does not provide that.
- `Docs/Auth/directory-provisioning.md`, `schema.directory.ts`,
  `directory-grant.service.ts` and the Prisma directory models: `DISPLAY_READ`
  is a separately issued directory credential with a live **exact-org owner
  grant**. Issuance creates no organization permission. The permission enum
  contains no moderation-purpose grant or cross-org organization-display read.
- `schema.internal-admin.ts` and `schema.internal-admin-apps.ts`: the existing
  internal Admin surface uses its own Admin-domain superuser token and canonical
  superuser role. Its limited app API key cannot authorize other admin routes.
  This operator session is not the Nessie reviewer's original product credential
  and must not be substituted for it.

None of those checked contracts supplies the required product moderation
purpose, independent reviewer entitlement and minimal target organization name.
Source inspection is not deployment, grant provisioning or validation acceptance.

## Smallest missing UOA contract

One minimal, bounded **display-only** operation is needed. A candidate name is
`POST /moderation/v1/agent-store/submissions/display`; that path is proposed only.

Authorization requires all of the following:

1. The active registered Nessie client/domain pairing.
2. Exactly one current original reviewer person credential through the accepted
   person-token/short-lived subject-assertion transport. Validate the reviewer's
   actual subject, own org/team, lifecycle, epoch and product standing. Never
   rewrite that proof to a publisher's org or select another staff account.
3. A live UOA-managed entitlement scoped to that reviewer, Nessie client and
   the sole proposed purpose `AGENT_STORE_MODERATION_DISPLAY`. UOA must define
   its deliberate issuance, expiry/revocation and policy enforcement. It is
   not an existing `DirectoryPermission`, a Nessie-generated claim, implicit
   membership, an operator credential, or a grant to read other products.
4. Nessie's existing `requireSuperAdmin`/`assertReviewer` checks and submission
   admission before invoking the BFF adapter. The UOA display grant does not
   grant review decisions, publishing, membership or product administration.

The reviewer need not belong to each publisher's org **only because this new
UOA purpose explicitly authorizes that display**. Existing org/self/directory
routes and their authorization must not be relaxed to simulate it. A domain
bearer alone is insufficient. No broad Admin token or backend directory secret
is introduced into the product request.

### Request and minimal response

The BFF derives at most 100 tuples from admitted stored submissions, matching
the current queue bound; browser callers cannot supply arbitrary identity
targets. Each tuple contains only:

- Nessie's stable submission/version ID, for response association and audit;
- the listing's stable original UOA organization ID;
- the publisher's stable UOA subject from the retained principal reference.

The same-org subject and org IDs must come from the actual submitted record's
lineage, never an email/name match, current session org, latest account link or
operator identity. UOA enforces exact current/retained target-org provenance;
a domain-wide association is insufficient. Duplicate subject/org targets are
deduplicated within the request without losing submission rows.

For a resolved tuple, return its submission ID and only the original org
ID/canonical nullable name and publisher subject/canonical nullable name, plus
minimal UOA-defined historical/deleted resolution. Reuse existing U3 target
rules where applicable: canonical null stays null; former/deleted people use
canonical tombstones; unknown, erased or unproven targets are unresolved. UOA
must additionally define minimal historical organization-name resolution.
An unresolved result keeps its submission association and nullable names;
it must not reveal an unrelated target or reuse a last-known copy.

No email, avatar, factors, roles, membership lists, team hierarchy, organization
enumeration or identity mutation is needed. No lookup/search endpoint is needed.
No profile or organization labels are persisted in Nessie or audit snapshots.
Responses, including errors, are private/no-store; use bounded request memory
only. Audit IDs, reviewer, client, purpose and product resource references,
not returned names or credentials.

Invalid/revoked reviewer or purpose authority fails closed with 401/403;
dependency failure is retryable 503. Never replace either with copied names,
operator authority, a different grant, empty-string success or silently filtered
submissions. Per-target unresolved results do not reduce the queue's product
rows or totals. Exact response/error schemas and grant lifecycle are missing
upstream prerequisites, not invented implementation facts.

## Bounded Nessie plan after a real contract exists

1. Add a strict adapter for the real published purpose/auth/response contract.
   Existing reviewer product checks run first. Derive tuples from selected
   `submittedByUserId`/`User.uoaSub` and listing organization reference; replace
   the queue's `User.displayName` and `Organization.name` joins. A bound legacy
   reference with no canonical subject is an explicit migration gap, not an
   invitation to guess by email or reuse a mirror.
2. Use one reader for queue, detail and nested `presentSubmissionListing` preview.
   Preserve version/listing/submission IDs, history, ordering, totals and review
   actions. A missing display must never turn an admitted submission into 404
   or remove it. Whole-request refusal/outage uses the existing error surface;
   it neither mutates submissions nor changes review-decision authority.
3. Make `AgentStoreSubmissionRow.organizationName`/`publisherName` and the
   corresponding detail fields nullable. The nested listing's `publisherName`
   is already nullable; its presenter input must accept canonical null and keep
   existing `showPublisher`/audience rules. This moderation purpose must not be
   reused by public catalogue/install reads.
4. Only then release a concrete prerequisite to the existing Admin owner:
   `ReviewQueue`, `AgentStoreSubmissionPage` and `ReviewDecisionBar` consume
   canonical/null labels at their existing captions/note help. No new UI,
   profile doorway, fallback directory or persistent cache is needed.
5. Keep review decision transactions and committed acknowledgements free of
   profile I/O. `review/decide.ts` currently returns decision and stable product
   facts, not a profile DTO; preserve that boundary. Genuine local no-IdP
   organizations/principals keep their locally owned names through an explicit
   local path, never a fallback for refused or unavailable UOA authority.

Integration is gated on the actual endpoint, reviewer-purpose entitlement,
organization display policy, schemas and permitted acceptance evidence. This
plan schedules, delegates and executes no UOA action, including the blocked
validation. No Nessie source integration, schema cutover, dependent Admin work,
compiler run or stored-copy neutralization starts merely because this proposal
exists. The broader writer/background/migration gaps remain open.
