# Native recorded settlements and source readback

This section implements the machine-only settlement service assigned by
[native wave three](../plans/2026-11-07-clients-finance/native-wave3.md#03--recorded-settlements).
It does not register a route, UI action, agent tool, grant or enabled financial
capability. Finance's native settlement home and its invoice/client doorways
belong to owners 12/13; authenticated transport belongs to owner 14. The parent
owns integration, canonical migrations, current authority serialization, source
output support and actual Maxis verification. No settlement was recorded by this
worker, and no bank, Xero, messaging or public sharing operation is present.

## Integration interfaces

All exports below live in api/src/services/finance-native-settlement/index.ts.

| Export | Contract and purpose |
| --- | --- |
| recordFinanceNativeSettlement(db, actor, input, runtime?) | Fixed effect seam, returning the core FinanceNativeMutationResult with immutable receipt and replayed flag. New attempts require private source preparation. Exact accepted attempts replay without it. |
| createFinanceNativeSettlementService(deps) | Takes existing CrmProfileDeps and constructs canonical CRM admission, using the same Prisma client for source preparation and the effect. No ambient configuration or module-level authority cache. |
| service.reviewFinanceNativeSettlement(actor, baseCommand, runtime?) | Parses the existing FinanceNativeSettlementRecordSchema; returns FinanceNativeSettlementReview, never a grant or an effect. |
| service.recordFinanceNativeSettlement(actor, commit, runtime?) | Recommended transport/agent composition seam. Prepares sources outside financial locks and invokes the fixed export through the real kernel. |
| FinanceNativeSettlementCommitSchema | Strict existing settlement command plus required reviewed source comparisons. |
| FinanceNativeSettlementReviewSchema / FinanceNativeSettlementPartyReviewSchema | Canonical CRM reference, explicit role, authority/catalog/schema/record revisions and nullable original file-holder/metadata commitment. No CRM names, contacts or human identity profiles. |
| createFinanceNativeSettlementReadService(db) | Exposes listSettlements(actor, query, runtime?) and getSettlement(actor, query, runtime?). |
| FinanceNativeSettlementInventoryQuerySchema / FinanceNativeSettlementDetailQuerySchema | Strict finite snapshot, bounded cursor/filter or settlement identity. Inferred query, result and service types are exported. |
| FinanceNativeSettlementError | Core-preserved structural failure with code; never raw SQL, source names, hidden amounts or provider diagnostics. |

The factory receives trusted application dependencies, never a request payload.
The optional fixed-export FinanceNativeSettlementRuntime carries a genuine
request-scoped PreparedSettlementSources object beside the existing native run
and source-delivery context. Its private constructor/state bind the exact Prisma
client, original actor object, full immutable command commitment and bounded
source observations. JSON, a receipt UUID or a caller boolean cannot recreate it.
The factory supplies this object internally; transports must not deserialize or
accept runtime/source-preparation fields from a person or agent.

## Recording and recovery

The debtor is the immutable economic beneficiary. The payer has its own nullable
CRM reference and mandatory observed description; a third-party payer never
changes the debtor. receivedDate is an explicit observed UTC calendar date,
separate from the database's knownAt. Future dates and year zero refuse.
Manual reference/sourceKey and optional existing file identify the observed
receipt; none of them establishes a bank transaction or executes one.

The existing executeFinanceNativeMutation kernel owns selected-team scope,
ledger serialization, original actor/action/key/hash collision checks, operation
and event insertion, rollback and protected delivery. This service creates only
one settlement row. It never adds an allocation, refund, invoice reduction,
customer availability claim or another transaction kernel.

The factory first invokes that kernel without source preparation. An accepted
original replays immediately, before current issuer, dedup, source or domain
checks. A new attempt refuses source_preparation_required inside the kernel and
rolls back without operation/event writes. Only that refusal starts canonical
source preparation outside the transaction. The factory then invokes the same
kernel with private preparation. If source preparation fails, it reconciles once
through the same kernel before returning the original failure: another exact
attempt may have committed during the source read. A different action, actor or
input cannot take over a key. There is no view prerequisite for create/replay.

The ledger/key operation identity and ledger/sourceKey deduplication are separate.
A retry with the exact accepted key returns its original receipt. A different key
using a recorded source refuses source_collision; it is not reported as a replay
or used to manufacture a second operation. A reused settlement ID refuses within
the selected ledger. A fresh sourceKey cannot prove that an unrecorded real-world
receipt differs; this is explicit manual recording, with no invented bank import
or automatic statement deduplication.

Never replace an uncertain attempt with a new key. Preserve the whole parsed
commit, its original key/hash and actor. Response/transaction loss is not proof
of non-acceptance. Use exact retry or the existing recoverFinanceNativeOperation
with current settlement view for read-only receipt recovery. A successor's view
can read a retained receipt but does not recreate its original writer authority.

## Canonical source and currency admission

reviewed is an exact comparison against canonical FinanceClientService.resolve,
not a second CRM store. Debtor and linked payer are resolved independently as the
original human, including current selected-team binding, supported role and
record visibility. Names are not copied. The reviewed file carries its original
supported holder and a commitment to storage identity, name, MIME and byte length.
Bare uploads, unsupported holders, removed files, hidden or sibling-team files
refuse through the existing requireFinanceDraftFile/canAccessAttachment boundary.
A file commitment is a metadata commitment, not a hash of content bytes.

The original source observation window starts before CRM I/O and expires after
15 seconds. After the ledger wait, and again immediately before the row insert,
the service uses the existing finance draft reference fence to lock/check exact
local endpoint namespace, authority version and binding retirement. It locks an
attachment's row FOR SHARE, then rechecks its original holder, metadata and
canonical current file ACL as the same actor. Source changes refuse and preserve
the command for deliberate review; no replacement debtor, payer or evidence is
selected. No provider or UOA refresh is requested inside the financial locks.
The local fence is not a claim of distributed serialization against an external
CRM policy change after its last response. It retains the existing canonical
source contract and its bounded observations.

Issuer configuration must be the exact current version under the core helper,
with a matching stored configuration hash and selected organisation/team.
Settlement currency must be admitted by that configuration's actual supported
GB/CZ ruleset and issuing country. The default currency is not treated as a grant
or an FX policy. Unsupported currency/country/rules combinations refuse. Exact
money uses the existing bigint-backed normalizer and database decimal text;
amounts never pass through JavaScript number. No issuer legal profile is inferred
from an operator's identity or country, and no Xero connection is consulted.

Structural codes are source_preparation_required, source_changed,
source_unavailable, source_retention_unavailable, source_collision, settlement_collision,
currency_unsupported and received_date_invalid. Existing core/access failures
remain distinct. Source errors disclose no underlying record particulars.

## Inventory and detail

Both readers require current finance_settlement/view independently, including
empty results and protected error delivery. They reuse the existing native
snapshot, cursor, settlement mapper and authority owners. Scope comes from the
admitted selected team, never ambient project or an owner-role bypass.

listSettlements accepts a null filter for all admitted settlements in that team,
or {basis: economic_debtor, client: exact FinanceClientRef}. Payer and display
association do not participate. Page size is 1–100, default 25. The query fetches
at most size + 1 IDs and maps only the bounded page through the canonical reader.
UUID ordering, exact filter/page-size identity, watermark, known/effective cutoffs
and selected scope are pinned in the existing committed cursor. Continuations
reauthorize. Changing any of those inputs refuses invalid_cursor.

getSettlement accepts the finite snapshot and exact settlementId. Sequence,
knowledge and effective boundaries each apply to the original committed event.
Read-only REPEATABLE READ pins every query; foreign ledgers/records refuse.
Results preserve debtor, payer, received date, original manual evidence, amount,
issuer version, operation and event. evidenceMeaning is recorded_observation,
bankExecution is not_performed, and coverage is native_recorded_only with external
books not_assessed. An exhausted page is not a financial aggregate certificate.

Allocation/refund/current and historical capacity readback remains in the
existing createFinanceNativeReadService.getSourceCapacity. Its independent
invoice/credit/settlement view requirements are retained. These settlement
readers never silently turn a denied capacity into zero, and never fetch current
CRM profiles or substitute mock/provider data during an outage.

## Storage and enablement limits

The landed settlement row retains only the strict manual evidence fields:
kind, sourceKey, reference and attachmentId. The exact reviewed source facts are
bound into the operation inputHash, but that hash cannot reconstruct the reviewed
holder, metadata commitment or CRM observations. This service does not disguise
those facts as reference text, edit another owner's schema, create a parallel
identity store or claim durable reviewed-source readback from the hash.

New attachment-backed commits therefore refuse source_retention_unavailable after
current source checks and before any operation/event/settlement insertion. The
original command remains unchanged. Source review and old accepted-key recovery
remain available; no attachment UUID is accepted as durable evidence by this
writer. Plain manual observations with no attached file retain the existing
strict manual evidence contract.

Before supporting attachment-backed recording or a workflow that promises retained
reviewed-source readback, the parent must supply an owned shared schema/storage
extension and verification for those facts. Returning the retained attachment reference here grants no file
bytes or current CRM authority; original-source preview/download must use its
separately admitted canonical file doorway. The known final policy/run/tool
serialization gap and exact agent receipt-source variants also remain central
release blockers until their owners integrate and verify the real contracts.

## Authored evaluations and parent wiring

The three test files are finance-native-settlement.test.ts,
finance-native-settlement-db.test.ts and finance-native-settlement-read-db.test.ts;
finance-native-settlement.fixture.ts is their dedicated fixture. They author
18 cases: strict commands/exact large money; missing/forged reviews; bounded
snapshots; independent create/view; debtor/third-party or unlinked payer; source
key versus attempt key; actual same-key and competing-source-key lock overlap;
response loss/replay; source/config changes; file/authority/binding withdrawal
after source I/O and lock waits; explicit attachment-retention refusal; hidden
sources; pinned pagination; all three
historical cutoffs; foreign scope; independent capacity grants; CRM outage reads.
Fixture records and failed operation history are retained. No guard bypass or
cleanup deletion is added.

Parent wiring: register an API test:finance-native-settlement command selecting
node --test --test-concurrency=1 --import tsx test/finance-native-settlement*.test.ts,
a matching uncached focused Turbo task with ^build and DATABASE_URL/TZ/hosted-ring
environment, and a focused catalog row linking this guide. Ordinary API test
discovery already selects these files. The parent edits shared package/barrel/
Turbo/catalog files and transport wiring. No locale namespace registration is
needed for this service-only tranche; it adds no user-visible product strings.

Run the focused task through Turbo on Maxis with a reserved migrated exclusive
clients_finance database, DATABASE_URL exported, TZ=UTC, hosted test encryption
ring and bounded compiler concurrency one. Confirm database cases execute rather
than skip. Apply only the parent's verified canonical candidates and generate
Prisma there. Then use the actual owning settlement doorway and its failure/
recovery paths at the integrated revision. No machine-only source check replaces
that runtime or user-flow verification.

## Worker checks and self-review

Verified initial clean worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-6b3b5e4f,
branch t3/native-recorded-settlements, exact base
37660de36560fa645cba1f03c2a42e2455a7389d. executor was already initialized at
7939fa6b156cd010541181f07a9f81eea91a9660. Writes remain only in this section's
new service, dedicated tests and guide. No canonical migration or failed history
changed. ChatterBox was unavailable; no board evidence is claimed.

On Minis, bounded in-memory TypeScript syntax transformation passed all nine
owned TypeScript files. Exact repository ESLint passed those nine files with a
256 MiB heap. An isolated strict TypeScript check of the owned contract and
render-free test used the real seven Finance schema modules and native read
boundary through a reduced schema export overlay: two roots, 189 source files,
zero diagnostics, 384 MiB heap. It does not typecheck the API/generated Prisma or
execute the tests. A read-only existing tooling installation is reused through
an ignored node_modules junction; no install ran. git diff --check passed.

Self-review covered selected-team predicates, immutable economic debtor, payer
separation, source and operation key independence, replay before source checks,
source failures racing accepted receipts, source observation expiry, metadata
and original-holder fences, exact currency/money, finite historical readers,
private authority state, structural failures and disclosure/retention limits.

UNEXECUTED here: all authored package/DB tests, API compilation/typechecking,
Prisma generation, SQL and race execution, server/browser/native/PDF flows,
builds, installs and release checks. The assignment forbids those worker jobs;
they remain parent-owned on Maxis. No UI changed and no screenshot claim is made.

## Integrated shared transport

The exact review, commit, inventory and detail schemas now live in the browser-safe
@nessie/schemas/finance-native-settlement subpath. The API-local contract module re-exports
that canonical definition. Snapshot/filter/point definitions are shared through
@nessie/schemas/finance-native-read. No reviewed fields are discarded at transport.

POST /api/finance/native/settlements/review accepts the strict original record and calls the
canonical CRM factory using current authenticated source authority. POST /settlements accepts
only the full reviewed commit. Inventory/detail return the actual settlement-only coverage,
source identity, filter, page coverage and observation/bank-execution labels. Independent
financial capacity readers retain their own admission. Context effects remain unavailable.

The admin adapter calls those real review/record endpoints and retains attachment refusals.
This source integration is not package/database/browser acceptance; the registered Maxis
gates and actual reachable flows still need execution.
