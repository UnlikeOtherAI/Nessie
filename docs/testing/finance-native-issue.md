# Native invoice review and issue admission

From a saved invoice draft, review fixes the draft revision and content hash, issuer configuration version, series and commercial facts. The review has no financial effect.

`prepareNumberedFinanceInvoice(db, actor, command, { crm, files, authority })` resolves each commercial party with the original actor and checks the saved draft again under the team and ledger locks. It commits one `invoice.prepare` receipt along with the number, components, bill-to association, country evidence, retained file pins and reviewed command. Replaying the original key returns that receipt. A second key cannot number the same draft again.

The current writer can freeze human-entered values and supported file-backed values. A draft with a CRM-derived field requires a provider that can preserve field authorization through commit. The writer refuses that preparation. All commercial parties still require live CRM access.

The invoice enters receivables when the legal finalizer records an `invoice.issue` event for that numbered document. Its effective time comes from the selected availability evidence. Preparation, rendering and recording planned availability leave the balance unchanged. [Legal finalization](finance-native-legal.md)

<details>
<summary>Archived qualification of the original source package</summary>

The following notes describe the source package before integration of the numbered document lifecycle.

This source implements the saved-draft admission and original-key recovery path.
New legal invoice issue remains unavailable at the pinned base. A supported country
result is prepared commercial content; it does not prove customer availability,
responsibility, retained output or an admitted correction path. The issue entry
therefore refuses before inserting a native operation, number, document, component,
association or event. No live invoice, payment, customer message or share is enabled.

The intended home is native Finance invoices. The in-context doorway is Issue on
an existing saved CRM-linked draft. Owners 11, 13 and 14 supply those action slots,
navigation and authenticated transport. This worker adds no UI or route and claims
no reachable product capability. The review helper is an internal composition seam,
not a legal issue event or an independently authorised source receipt.

## Exported interfaces

Import from [finance-native-issue/index.ts](../../api/src/services/finance-native-issue/index.ts).
Both direct functions take the existing PrismaClient, original
AuthorizedActionContext, unknown strict input and optional FinanceNativeIssueRuntime.
The input is the landed FinanceNativeInvoiceCommitSchema, including all reviewed
country facts, exact key, saved draft revision/hash, issuer version and series.
There is no second invoice command, caller readiness flag or writable calculation.

| Export | Result and use |
| --- | --- |
| issueFinanceNativeInvoice(db, actor, input, runtime?) | Promise of the existing FinanceNativeMutationResult for an exact committed replay; every new legal issue currently refuses |
| prepareFinanceNativeInvoice(db, actor, input, runtime?) | Promise of FinanceNativeIssuePreparation; source-rechecked saved intent, exact accepted calculation, issuer and series, with issueReadiness unavailable |
| createFinanceNativeIssueService(crm) | Bound issue(actor, input, authority?) and prepare(actor, input, authority?) methods using canonical CrmProfileDeps |
| FinanceNativeIssuePreparationSchema | Strict owned response schema; also exports its inferred FinanceNativeIssuePreparation type |
| FinanceNativeIssueRuntime | Trusted application composition: {crm?: CrmProfileDeps, authority?: FinanceNativeRuntime} |
| FinanceNativeIssueError / FinanceNativeIssueReason | Structural issueReason, inherited core reason rules_refused, safe message and statusCode; cause stays internal |
| FINANCE_NATIVE_ISSUE_BLOCKERS | Immutable list of six unresolved admission requirements |

The direct runtime nests the unchanged native run/sourceDelivery context under
authority. Its CRM dependencies must refer to the same PrismaClient. The factory
constructs the real createFinanceClientService from the existing app dependencies;
it adds no service account, namespace registry, process-local authority store or
mock provider. Never accept runtime, services or an actor carrier from request JSON.
No shared schema export or package subpath was added here.

A missing CRM composition does not prevent exact native replay. It refuses a new
attempt as sources_unavailable. Preparation requires native invoice/create plus
independent saved-draft/view and canonical current CRM/file access. A committed
receipt replays under its own native create action, without adding invoice/view,
draft/view or current CRM prerequisites to that accepted receipt. Agents retain the
landed native disclosure boundary; this module supplies no replacement source stamp.

Preparation reports kind reviewed_saved_intent, the unchanged command and its
canonical native inputHash, saved draft/calculation, current named issuer version
and series. It reports countryEvaluation requires_native_operation and
customerAvailability not_evidenced. It creates no operation, document, country-rule
evidence or reserved number. A series nextNumber is an observation, never a promised
invoice number. Preparation neither validates the truth of entered facts nor turns
a transcribed file value into proof of supply or legal responsibility.

## Replay, preparation and fences

1. Strict-parse, detach and freeze the complete command. Invoke the real
   executeFinanceNativeMutation first. The kernel owns current native authority,
   selected-team ledger admission, draft/ledger lock order and the ledger-wide key.
   Matching accepted action/hash/original attribution returns its original receipt;
   a collision refuses before source or domain checks.
2. For a new key only, a private control exception rolls back that empty kernel
   transaction. No operation or event was inserted. Outside all locks, prepare the
   same original human authority, require draft/view, load the exact saved revision
   and accepted preview, then resolve each party through the canonical CRM service.
3. Require the exact reference, business/person role, authority version, schema
   version and nullable record version observed at save. Reuse the canonical draft
   field-admission helper with no historic-copy exemption. This checks current
   permitted CRM field values and file-origin membership without changing saved
   provenance. Do not replace missing/hidden values with current labels or demo data.
4. Admit every evidence attachment through the existing original ACL. Reject
   removed files. Capture holder pointers, storage key, available stored hash/digest,
   kind, exact size and metadata. There is no bare-upload or sibling-team fallback.
5. Re-enter the same native kernel with the same key and frozen command. Even a
   captured source failure is raised only in the writer callback, after another
   replay/collision check. A concurrent accepted receipt therefore wins over a
   source failure; no successor identity or replacement key is substituted.
6. Under the kernel's locks, re-read current saved draft/event/hash/observations,
   issuer/version/configuration hash and invoice series/policy. Recompute the
   accepted calculation through the existing exact-money engine. Compare the full
   prepared snapshot. An existing invoice for this source draft refuses across
   revisions and keys; the landed unique source-draft constraint remains the final
   persistence barrier for a future admitted writer.
7. Reuse the canonical local namespace/binding/authority fence. Lock only the named
   attachment rows in stable order and compare their exact identities. No provider,
   file stream, network refresh or customer send runs under these locks.
8. Call the real prepareFinanceNativeIssueEvidence with the actual kernel-owned
   operation context, current exact issuer/series and complete committed country
   facts. The core matches the issuer commercial profile, saved preview and
   supported GB/CZ country result. An arbitrary Czech responsibility UUID or dated
   UK basis reference is not treated as a human authority or lifecycle receipt.
9. Refuse legal_issue_unavailable before the kernel can insert an operation or
   allocate a number. No false issued receipt, prepared invoice row or fabricated
   availability record is returned.

The read-only review helper follows the same source preparation and local locks,
then repeats canonical original-file and CRM admission outside the transaction
before protected delivery. Native authority checks protect both successful and
failed output. This is a request-bounded observation. Repeated reads are not claimed
as a serialization fence against a later provider or ACL mutation.

Issue errors use sources_unavailable (503), source_not_found (404), source_changed
(409), draft_already_issued (409) or legal_issue_unavailable (503). Existing native
access/core errors remain structural. Transport must handle the owned error before
its FinanceNativeCoreError superclass and must never serialize cause, accepted
facts, provider diagnostics, hidden source IDs or SQL. A timeout or denied output
is not evidence that an earlier accepted effect was absent. Preserve the original
command/key and use exact retry or the core's separately authorised recovery read.

## Required integration before legal issue

The six blockers remain explicit: actual_correction_service_required,
legal_lifecycle_admission_required, durable_retention_admission_required,
source_commit_fence_required, policy_commit_fence_required and
protected_artifact_admission_required. Their presence is not a request to add
configuration booleans. The fixed base lacks these admitted contracts; removing the
refusal merely because sibling modules exist would enable an unsupported action.

The coordinator must integrate actual correction, retained legal availability and
responsibility evidence, the longest retention/hold chain, frozen authenticated
output and the canonical policy/run/tool commit fence. Canonical CRM and original
file authority also need a supported commit serialization contract; the existing
local draft-binding fence protects local identity, not remote record/field ACL
changes or every holder's ACL. This source deliberately does not claim that gap is
closed by another current read.

Then extend this writer to consume those real immutable, exact-attempt contracts
and materialize the invoice/components/initial association/full legal evidence
inside its one admitted core apply. That effect materialization and successful new
legal issuance are still outstanding. This tranche does not include an unreachable
unguarded persistence function or a test-only enablement switch. Keep immutable
commercial debtor, preparation/availability, numbering and retained evidence
separate. No Xero connection or books declaration belongs in that admission.

Owner 14 can compose createFinanceNativeIssueService from ordinary route CRM deps
and parse the owned preparation schema. Owner 11 can use that typed result to retain
the exact attempted key/facts and explain unavailable prerequisites. Neither owner
may convert it into legal issue success. There are no new visible strings or locale
files here; no central locale registration is needed for section 01.

The parent owns an API test:finance-native-issue script selecting
node --test --test-concurrency=1 --import tsx "test/finance-native-issue*.test.ts",
its uncached Turbo task with ^build and DATABASE_URL/TZ/hosted-ring environment,
and a focused-catalog entry linked to this guide. The ordinary API test glob already
discovers both test files. None of that shared wiring is changed here. Run the real
gate through Turbo on reserved Maxis with an exclusive migrated clients_finance
database, TZ=UTC and the hosted test encryption ring. Confirm database cases execute.

## Authored evaluations and actual checks

The owned unit cases cover strict full-facts/unknown-field refusal before I/O,
selected-team projection from richer internal contexts, saved hash/current-content
mismatch and self-conserving but incorrectly calculated money. The source fixtures
use the real Finance contracts and exact calculation; their database adapters are
explicit test doubles, not an authority acceptance claim.

The database cases use the existing canonical original-human/CRM fixture and real
kernel. They cover GB/CZ exact review with no effect; unsupported facts/profile
mismatch; CRM version/denial/outage; same-version field redaction; removed evidence;
local binding withdrawal after proven PostgreSQL lock overlap; exact replay before
changed drafts/missing CRM/outage; cross-revision one-draft refusal; two simultaneous
original-key waiters; committed response loss/recovery; original credential
withdrawal; independent draft/native policy loss; and sibling-team refusal.

Accepted receipts in replay/response-loss cases are seeded solely by the existing
explicitly test-only core writer. They prove expectations for recovery, not that
this product entry can issue a new invoice. Those tests retain all committed
records and failed history. Cleanup closes only their owned transports/connections;
no candidate, receipt, event, operation or stuck item is deleted to hide a failure.

Worker: C:/Users/ondre/.t3/worktrees/Nessie/t3-40115433. Initial verified branch:
t3/40115433. Final branch: t3/native-invoice-writer; the branch name changed during
the active turn without a worker rename. The checkout and base stayed unchanged.
Initial clean HEAD: 37660de36560fa645cba1f03c2a42e2455a7389d. Host: Minis, Windows.
ChatterBox is unavailable; no registration, resource reservation or inbox evidence
is claimed. All writes stay inside this assigned worktree.

Actual bounded checks on Minis: TypeScript 5.9.3 syntax transformation and exact
repository ESLint passed on the eight owned TypeScript files. An isolated strict
TypeScript program checked the five source modules and owned unit suite against
actual Finance/actor schema sources, with typed declarations standing in for
Prisma and external service/runtime implementations. It checked six roots/212
source files with zero diagnostics. It is not generated-Prisma or package graph
verification. Staged git diff --check and final source self-review passed
before the scoped commit. Read-only tooling is reached through an ignored local
node_modules junction; no dependency installation ran.

All authored package/database tests remain UNEXECUTED here. No package/Turbo test,
full typecheck, build, install, generator, database, server, browser, PDF, native,
SSH, live issuance or release workload ran. The parent must verify the actual
integrated revision on Maxis, preserve earlier failed candidate history and
exercise the eventual real saved-draft entry/recovery flow before enabling it.
No UI changed, so no screenshot or native-app build is claimed.

</details>
