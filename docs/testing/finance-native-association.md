# Reviewed native Finance associations

This source tranche implements one explicitly reviewed invoice or credit linkage
change. It adds no enabled route, UI, agent tool, migration, issuance, allocation,
refund, bank execution, customer message or sharing path. Native Finance remains
unavailable until the parent integrates and verifies the authority, legal,
retention, source and protected-output chain. Source readiness is not acceptance.

The owning product surface is the native Finance document detail. Its contextual
doorway is a reviewed association action on the selected document, also reachable
from the same client-filtered document reader. The parent owns those doorways and
transport registration. This worker deliberately supplies machine-only service
composition and authored evaluations, without an adjacent UI or framework.

## Interfaces and parent composition

Import from api/src/services/finance-native-association/index.ts:

| Export | Contract |
| --- | --- |
| remapFinanceNativeAssociation | (PrismaClient, original AuthorizedActionContext, unknown strict FinanceNativeAssociationRemap, runtime?) -> Promise<FinanceNativeMutationResult> |
| prepareFinanceNativeAssociationReview | (PrismaClient, original AuthorizedActionContext, unknown strict ReviewQuery, runtime?) -> Promise<FinanceNativeAssociationReview> |
| FinanceNativeAssociationReviewQuerySchema | Existing remap fields without key/reviewHash: contractVersion, ledgerId, documentId, expectedRevision, target and reason |
| FinanceNativeAssociationReviewSchema | query, immutable document anchor, previous association, target version observation, reviewHash and meaning: reviewed_linkage_only |
| FinanceNativeAssociationDocumentAnchorSchema | id, kind, issuerId, issuerVersion, immutable economicDebtor and evidenceHash |
| FinanceNativeAssociationTargetObservationSchema | exact reference/role, authorityId/namespaceId, authority/catalog/schema versions and nullable actual recordVersion |
| financeNativeAssociationReviewHash | Canonical SHA-256 commitment over the parsed query, document anchor, previous association and target observation, versioned finance-native-association-v1 |
| financeNativeAssociationTargetObservation | Strict canonical CRM resolution -> identity/version observation, dropping current names/contact fields/observation time |

The corresponding inferred ReviewQuery, Review, DocumentAnchor and
TargetObservation types are exported. FinanceNativeAssociationError extends the
kernel's FinanceNativeCoreError, with a separate closed associationReason:
stale_association, review_mismatch, target_not_found, target_changed,
target_unavailable or source_admission_unavailable. Transports must handle this
subclass before the generic core error when presenting its precise structural
reason, and must never serialize error causes, Prisma rows or provider diagnostics.

FinanceNativeAssociationRuntime is {crm?: FinanceNativeAssociationCrmDeps,
native?: FinanceNativeRuntime}. crm is trusted server configuration using
Omit<CrmProfileDeps, 'prisma'>: secretResolver, deepCrm, encryptionKeyRing and the
existing optional canonical provider factory override. The writer constructs
createFinanceClientService with its actual database client; neither the request
nor a saved command can supply a resolver or authority boolean. The optional
provider override is the canonical service's established server/test adapter,
not a new source-admission mechanism. native passes the original native run and
source-delivery context through unchanged. No configuration, callback or human
carrier is persisted.

The parent/API owner must supply this CRM configuration to review/new remap calls.
Missing configuration refuses new effects. An exact accepted replay still works
without CRM configuration. Do not put runtime configuration into a DTO. Shared
package/barrel/Turbo wiring belongs to the parent. API-only review schemas remain
owned here; a shared transport must reuse their inferred contract rather than
invent a second shape. No user-facing product copy changes, so no locale namespace
or central locale registration is needed for this tranche.

## Review, admission and commit

Both operations require the canonical selected-team pilot, current original
human authority and finance_invoice/assign. No finance_invoice/view,
finance_credit/create, CRM Create, Xero connection, books declaration or role
bypass is added. Conditional policy still refuses through the existing approval
path. The helper returns preparation only; its hash grants no permission.

Review names one document and exact association revision. It binds that document's
immutable economic debtor, issuer/version and original evidence hash; the prior
association ID/client/revision/reason/operation; and the exact target reference,
role and canonical source versions. Query reason is committed too. A changed
revision, target binding/schema/record/authority observation or reason requires a
new review. The readback schema rejects mixed documents, targets, revisions and
unverified hashes. It never replaces historical commercial values with a current
CRM name. A null record version remains null rather than becoming an invented
revision. Current source values live only in the bounded attempt-local resolver
result and are not written to another CRM store.

Before provider I/O, the service prepares and consumes original native authority
and checks the selected ledger/document/revision. Canonical createFinanceClientService
then resolves the exact target with the actual viewer, currently configured role
object and binding. Hidden/deleted targets share target_not_found; sibling scope
refuses before provider I/O. Unsupported providers/objects, merged-record
substitutions, source schema changes and unavailable admission refuse. No request
can change the economic debtor, issuer, money, evidence, payer or settlement.

The preliminary ledger/key observation only decides whether source work is
needed. It is not outcome reconciliation. Every attempt, including one whose
source admission failed, still enters executeFinanceNativeMutation. The real
kernel owns the ledger lock, selected-team check, global ledger/key collision,
original actor attribution, immutable receipt, operation and event. Its replay
check precedes the writer's source/revision checks. Thus an identical accepted
attempt recovers after a later remap, target deletion/outage or lost response;
a changed payload/action/actor cannot reuse the key. A source failure racing an
accepted same-key operation cannot hide that accepted receipt.

Inside that kernel, the writer consumes its prepared original after waits, takes
the canonical shared namespace lock and SHARE row locks on the exact scoped CRM
authority and Finance binding. It rechecks namespace, active binding, authority
version and namespace hash. It reloads the current association revision and
recomputes the review commitment. No remote I/O occurs under those locks.

The only domain write is one financeNativeAssociation.create with revision + 1,
exact target reference, reviewed reason and kernel operation ID. The receipt's
resultId is this new association ID. The kernel appends the matching event and
commits atomically. Native database append-only/revision/open-operation guards
remain in force. Existing associations, documents, legal evidence, line
components, credits, settlements, allocations, reversals and refunds are never
updated. No SQL candidate or canonical migration is added.

Remapping groups a record for display. An invoice/credit's original economic
debtor, issuer, currency, correction basis and original commercial snapshots stay
unchanged. A settlement's debtor and third-party payer stay independent. Reusable
credit/cash eligibility still uses immutable economic compatibility, never the new
association. The writer accepts invoice/credit document IDs only; a settlement ID
cannot borrow this path. Unknown obligation/transfer fields fail strict parsing.
Actual cross-debtor allocation refusal belongs to the allocation owner and its
integrated tests; unchanged anchors here are not that runtime proof.

## Freshness and enablement limits

The CRM contract explicitly does not claim a distributed transaction with
DeepCRM. This writer commits the exact identity/version evidence resolved before
the local fence and serializes local namespace/authority retirement. A later
remote record deletion, rename or ACL change cannot be atomically fenced by the
local database; subsequent resolution must use the canonical source again. No
remote lease or permission guarantee is manufactured, and there is no provider
I/O under ledger locks.

Preflight and kernel both use the same original carried app authority; no JSON
reconstruction or later login is substituted. Attempt-local preflight authority
is consumed after lock waits and before/after the append, and protected success
and failure delivery are rechecked. The shared kernel still owns its final
commit check. Repeated consumes do not solve the known final policy/run/tool
serialization race; owner 16 and the parent own that separate blocker. This
tranche does not claim a new serialization fence over policy or remote ACLs.

Canonical CRM resolution is currently original-human only. Agent attempts whose
native/source/CRM lineage cannot be represented remain refused. No human is
derived or impersonated to make agent admission pass. Source receipt variants
and retained result-card delivery remain owner 15/parent acceptance work.

## Authored evaluations and parent gate

The ordinary API test glob discovers finance-native-association.test.ts and
finance-native-association-db.test.ts. The dedicated fixture is
finance-native-association.fixture.ts. All four pure cases and twelve PostgreSQL
cases are authored and UNEXECUTED by this worker. They cover:

- Strict reviewed commitments, source-version changes, discarded current names
  and contacts, nullable actual versions, mixed readbacks and extra obligation
  or transfer fields.
- Assign without a view prerequisite; invoice and credit remaps with unchanged
  complete documents, legal evidence, component values and settlement anchors.
- Denied/deleted/sibling/mismatched targets; unsupported settlement IDs; source
  admission configuration missing; stale revision and re-review after a record
  version changes.
- Actual provider overlap plus PostgreSQL lock waiters: same key commits once;
  distinct stale-revision keys accept one append and refuse the loser.
- Binding retirement, authority mutation, policy withdrawal and original custody
  revocation while waiting; no operation or association is written on refusal.
- Lost committed response, exact replay after a newer remap and CRM outage,
  cross-action/payload collision, copied actor claims, another current human's
  attribution collision and protected output refusal after accepted commit.

The dedicated fixture uses the real canonical CRM adapter and original-authority
fixture with synthetic provider transport, and the landed kernel/full legal
contracts for test-only invoice/credit/settlement seeds. Those seeds are not
actual source-admitting financial handlers. It retains all immutable test
history; close releases only its own app, authority transport and Prisma client.

The parent must register test:finance-native-association for @nessie/api with
node --test --test-concurrency=1 --import tsx "test/finance-native-association*.test.ts",
a matching Turbo task using ^build and uncached local database semantics, the
existing DATABASE_URL/TZ/hosted encryption-ring environment, and a row linked to
this guide in docs/testing/focused-gates/clients-finance.md. Run that focused gate
through Turbo on Maxis with compiler concurrency one, the exclusively reserved
migrated clients_finance database and all corrected native candidates. Verify
that database cases execute rather than skip. Parent integration owns generated
Prisma/declaration checks and the full issuer/credit/settlement/allocation graph.

Before any user capability is complete, the parent must exercise the actual
review -> remap -> filtered document read -> exact receipt recovery flow through
the authenticated native route and real document doorway, including refusal and
held-delivery recovery. No browser, API server or manual user flow ran here.
There is no changed rendered UI and no screenshot claim.

## Worker source evidence and self-review

Host: Minis, Windows. Prepared worktree:
C:/Users/ondre/.t3/worktrees/Nessie/t3-515c49c7, branch t3/515c49c7. Initial status
was clean at exact HEAD 37660de36560fa645cba1f03c2a42e2455a7389d before edits.
All writes remain in that worktree. ChatterBox was unavailable; no board,
resource or inbox evidence is claimed. No delegation, PR, merge or cleanup ran.

Bounded checks used TypeScript 5.9.3 syntax transformation on all eight authored
TypeScript files and exact repository ESLint 10.2.0 with a 256 MiB heap. An isolated
strict source program checked the five service roots and pure contract evaluation
against actual Finance/actor schema sources and minimal typed external boundaries
for Prisma, canonical CRM, native access and the transaction kernel: six roots,
202 source files, zero diagnostics, 384 MiB heap. It loads no runtime test, database
or generated client. The review-contract-only check also passed independently
against actual Finance sources. These are source checks, not package typechecks,
runtime authorization, generated Prisma or transaction acceptance.

Self-review covered scope on every lookup/join, strict target identity, exact
review/revision commitment, ledger/key/actor replay before domain checks,
source-failure reconciliation, immutable debtor/evidence/eligibility, local
namespace/authority lock order, protected structural errors and output recovery.
The five service files each remain below 500 lines. No shared schema, core/access
module, package/barrel/Turbo file, locale, route, UI, Prisma model, SQL candidate,
canonical migration, acceptance register or release audit changed.

Unexecuted: all package/Turbo tests and typechecks, PostgreSQL evaluation and races,
Prisma generation, server/browser/native flows, builds, installs and releases.
The parent owns every one of those checks within its changed-component scope.
