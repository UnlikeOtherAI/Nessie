# Data ownership and financial integrity

These are proposed contracts for the implementation, grounded in the source inventory in the main plan. Type names and route additions below are design targets, not existing APIs.

## Authority decision

Native Nessie Finance is the product authority for its own ledger, issuer configuration, documents, payments/allocations and forecasts. Xero supplies a functional example, not an implementation dependency. Native workflows have no Xero connection, books-ownership declaration, provider-contact mapping or connector-grant prerequisite. Their prerequisites are the relevant native records, current Finance/CRM permissions and supported document rules.

Native Finance records belong in Nessie's selected-team application boundary, initially in cohesive api/src/services/finance modules with public schemas in packages/schemas. Browser and agent clients use those canonical services. Do not introduce another service or writable CRM copy merely to connect the two sections. Worker execution must use the supported authenticated internal service interface and its real delegated actor; pure calculations can be extracted only when actual shared ownership requires it.

The separate UnlikeOtherAI/deepfinance.live checkout at d6d9f056cf340a1718536a24b88a862fdfc9a34e describes market intelligence over DeepSignal/DeepWater and a mock public website. Its README does not establish a Nessie invoice ledger. That local source inspection resolves the name ambiguity: this plan has no dependency on DeepFinance. It makes no claim about an external deployment. Source: [revision-pinned README](https://github.com/UnlikeOtherAI/deepfinance.live/blob/d6d9f056cf340a1718536a24b88a862fdfc9a34e/README.md).

DeepCRM remains the customer/schema authority. UOA remains the authority for human identity and organisation/team membership. Finance owns documents, operation receipts, finance grants, issuer business configuration, allocations and calculation outputs. Apps owns provider connections and credential recovery. The ordinary document/file service owns bytes, storage accounting and file access. None of these responsibilities creates a second human directory or organisation hierarchy.

## Reference contract

FinanceClientRef identifies organizationId, teamId, provider, authorityBindingId, nativeObjectId and nativeRecordId. The binding identifies one immutable upstream CRM namespace within the existing team authority. Establish its stable upstream org/team identity and reconnect behavior using the real adapter; do not assume CommsCrmAuthority.updatedAt or a recreated connection row is durable identity. If an existing authority row can be rebound, a product binding generation is required and must change only when the native namespace changes. This is reference metadata, not a copy of CRM records.

Keep observed authorityVersion, schemaVersion and recordVersion outside the identity tuple. A normal CRM field edit invalidates reads and concurrency tokens, not invoice ownership. A provider replacement, namespace change or object remapping cannot resolve an old native ID into a new customer automatically. Return binding_changed and require a reviewed mapping action. Do not resolve by name or email as fallback.

W02 must establish the immutable binding lifecycle before P1 copied links or P2 durable references ship. P1 may use existing proven identifiers without a new table; if they are insufficient, add only minimal binding metadata before W04. URI reference components are identifiers, never authority. Derive organisation and current team from authenticated context, validate any route team against it, then call the canonical CRM reader. Do not silently substitute another team, ambient project or all memberships.

Current CRM source already uses visibleCommsTeamIds → live selected-team membership → list/load authority. Finance reuses that chain. Capability discovery uses the live ready authority and native catalog; the legacy hubspot union does not permit HubSpot storage, which resolution.ts explicitly rejects. A missing mapped role is unsupported, an inaccessible role is denied and an upstream failure is unavailable. These are different from a successful empty list.

References survive unknown/missing/denied/unavailable reads. Preserve the link and financial history; do not recreate the customer, delete a link or infer a merge. Authoritative merge/tombstone mapping is a prerequisite for automatic remapping. Until demonstrated, remapping is a reviewed operation with old/new native anchors, permissions, impact preview and history. Never rewrite issued party evidence. Archive prevents new selection where the provider can authoritatively expose that state; inaccessible archival state must not be guessed.

## Party roles and owned fields

| Concept | Authority | Persisted Finance representation | Rule |
| --- | --- | --- | --- |
| Current customer name, email, address, relations, turnover observation | DeepCRM | Stable reference only; bounded viewer-authorised reads | Never a general Finance customer profile table |
| Signed-in preparer/issuer/approver | UOA | Stable subject/reference and operation attribution | No copied email/avatar/membership |
| Bill-to party | CRM reference plus document evidence | One explicit business or person reference per invoice; accepted document party fields | Person, employer, parent and location are not interchangeable |
| Service location and contact | DeepCRM | Optional independent references | No inherited legal debtor or send permission |
| Third-party payer | Financial evidence with optional permitted CRM reference | Settlement payer evidence | Payment does not change invoice debtor |
| Supplier/customer classification | Product relationship to the same CRM party | Roles in Finance facts | Do not net receivables and payables or duplicate identities |
| Issuer | Team-owned legal business configuration or external accounting authority | Versioned commercial issuer evidence per document | A UOA team label is not a legal issuer name |
| Payment terms, invoice currency, permitted delivery preference | Finance | Product-specific settings referenced by party/issuer | Explicit finance defaults, not edits to CRM profiles |

A draft may contain explicitly accepted commercial document fields, including typed corrections, solely as that document's content. It cannot be queried as a substitute CRM directory or silently sync into CRM. Each field records whether it was copied from an authorised CRM field, imported evidence, issuer configuration or explicitly entered. Editing it changes the draft only; updating CRM is a distinct normal CRM action. At issue, freeze the accepted evidence with the permitted actor, source versions and timestamp.

Issue-time snapshot allowlist: commercial debtor name, billing/postal address, relevant tax identifier, selected delivery contact details only where needed by the delivery document, issuer legal name/address/registration/tax details, terms, dates, line descriptions, tax basis and exact totals. No avatars, whole profiles, relationship trees or UOA operator fields. Every source field must be accessible to the issuing actor or supplied through an authorised explicit document input; a broad service account cannot fill redacted required fields.

Finance permission independently governs historical invoice evidence. CRM denial does not erase lawful document evidence, but that evidence never fills current CRM UI or search results. Retention/erasure and legal-hold policy must be specified per supported jurisdiction before issuance. Until then, native drafts and CRM reads can ship; legal compliance and archival durations cannot be claimed.

## Financial record model

| Record | Identity and ownership | Invariant |
| --- | --- | --- |
| Invoice draft | Team, issuer, native ID, revision and client reference | Editable explicit document intent; not an obligation or revenue |
| Issued invoice | Stable document ID, issuer series/number, native or external authority | Immutable accepted economic evidence; delivery is separate |
| Credit note | Own document ID and authority | Credit issuance differs from allocation and refund |
| Payment/receipt | Stable settlement ID, payer, amount/currency/effective date | May remain unapplied; not the invoice itself |
| Allocation | Source payment/credit, destination invoice, amount/currency and reversal link | Cannot consume more available source or destination balance |
| Bank transaction | Provider account/transaction ID or supported manual evidence | Cash movement, not a second obligation or allocation |
| Evidence file | FileService ID, content hash, source and links | Same bytes do not prove same commercial event |
| Operation receipt | Actor/team/authority, action, immutable key/hash/version and state | Durable uncertainty and at-most-once committed native effects |
| Calculation run | Cutoff, input IDs/versions, rule/model version and permissions | Reproducible as originally known; no stale privileged read reuse |

Invoice states are separate axes: lifecycle draft/issued/corrected-or-voided under a supported rule; settlement unpaid/partially-settled/settled from allocations; due condition not-due/due/overdue from a calendar date; dispute flag with explicit amount/reason; delivery not-requested/pending/sent/failed/unknown. A paid invoice can have a failed delivery attempt; an overdue invoice can be partially paid. Never squash these facts into one enum that destroys information.

The [operations contract](operations.md) defines reconnect fencing, association remaps, credit-only corrections, economic mirrors, recovery and retention. Draft deletion is not issued-invoice cancellation. At issue, atomically validate revision/authority, reserve an issuer-series number and commit immutable evidence plus operation receipt. Number gaps need an explained audit state; a failed render/delivery cannot recycle a number or create another obligation. Rendering is versioned and bound to the same issued document. Corrections follow the supported credit/void/replacement contract and preserve history. Provider-owned documents follow provider-valid transitions; unsupported corrections stay unavailable.

## Money and allocation rules

Use exact decimal representations with explicit currency and supported precision. Distinguish quantity/unit-price scale from currency settlement scale. A versioned currency catalogue and each adapter's supported range determine representability; a three-letter string is not sufficient validation. Reject unsupported precision or range before dispatch; do not silently convert KWD 1.001 to 1.00. Localisation changes formatting only. Imported source totals and calculated totals remain separate until a person resolves a mismatch.

Define inclusive/exclusive/no-tax basis, applicable sales/purchase tax rule, line rounding mode, discount order and permitted residual allocation before issuance. Store the accepted tax/rule version. The initial native calculation policy is per-line exact decimal calculation with half-up rounding at the document currency scale, then sum rounded lines; enable it only for jurisdictions and providers where that policy is valid. Do not reuse the supplier-only expense tax projection as sales-tax capability. For three GBP 0.03 exclusive lines at a fixture rate of 20%, per-line tax is 0.01 and total is 0.12; aggregate tax would produce 0.11 and must not be silently substituted. This is a fixture policy, not a tax-law claim.

Invoice outstanding = issued gross amount minus active allocated credit minus active allocated payment, under the explicit linked-credit correction policy in operations.md; no unspecified correction adjustment is permitted. Reversal deactivates the original allocation's effect and records the reversal; it does not mutate away its history. Validate nonnegative remaining source and invoice capacity under database transaction/locking and idempotent unique constraints. Currency conversions on an allocation require explicit original/settlement amounts and rate evidence; P3 can initially refuse cross-currency allocation while still displaying each currency separately.

Worked GBP oracle: 120 issued, 50 cash allocated, 20 credit allocated → 50 due. With the same 20 credit unallocated → 70 invoice due and 20 customer credit. Reverse the 50 allocation with credit still allocated → 100 due. A 150 receipt allocated 120 → zero due and 30 unapplied; never minus 30 debt. Refunding an unapplied balance is an outflow with its own record, not another invoice reduction. Customer payable and receivable remain separate even for the same party. Bank-feed evidence matched to the receipt adds no second payment.

## Optional agent connectors

This is the separate W07c connector track. Its ownership declarations, mappings, credentials, provider-read contracts and recovery checks apply only when an authorised person or agent chooses a supported external transfer or sync. They cannot gate the W07a native reader, W07b native issuance, native settlement or native forecasts. The Xero implementation is one optional adapter in Apps.

Every document has exactly one economic writer: native Finance or the named provider organisation/document. Externally owned records can be projected with source versions; changes use the supported provider operation, not an independent local edit. Native documents exported later retain explicit mapping and a one-way ownership policy unless a separately reviewed cutover changes authority. Never support two-way last-write-wins between ledgers.

Initial accounting ingestion binds one external accounting organisation exclusively to one Nessie team within the installation. Reject another-team binding, including concurrent setup, until a true provider-enforced record partition is implemented. Existing connector access is not evidence of such a partition. Binding requires an explicit authorised declaration that the external books belong to this team, permission to read those books, and conflict checking against existing bindings. Never ingest merely because credentials can see the organisation. Account-level charts/balances also need this ownership decision, not just invoice filters.

Mapping key: selected team + finance authority/connection binding + external organisation + object type + external ID; value: explicit CRM reference and review evidence. ContactID is not a CRM ID. Exact names, emails/tax numbers and model suggestions can assist selection, never silently establish identity. A connection switching external organisation retires mappings and new writes, preserves old receipts and requires deliberate rebind; it cannot rewrite source history.

Xero's current named tools support supplier bills and limited contacts. Any additional external sales read, write or sync operation needs its own connector contract and verification. Native sales reads, issuance, delivery, credits, settlement and forecasting are implemented in Nessie independently. Official [contact guidance](https://developer.xero.com/documentation/api/accounting/contacts) recommends ContactID over names; [idempotency guidance](https://developer.xero.com/documentation/guides/idempotent-requests/idempotency/) describes bounded repeat protection. Reverify exact expiry and endpoint behavior against the enabled provider contract before release; the durable operation policy never depends on indefinite provider protection.

Before external dispatch, persist immutable payload hash/version, exact batch membership, per-item keys and intended authority. Track prepared, dispatched, confirmed, rejected-not-applied, unknown and reconciliation-required states. A lost response remains unknown. Retry only exact bytes/key within the verified provider rules; never split an unknown batch or resend confirmed items. Reconcile by authoritative provider ID or a demonstrated correlation contract. Supplier/date/reference search alone cannot prove absence. Ambiguity needs review and blocks a fresh effect. Contact creation has its own receipt. No deletion of stuck work is a recovery mechanism.

Evidence deduplication uses content hash for bytes. Obligation deduplication uses authority/document identity or an explicit reviewed semantic decision. Equal filename/size is insufficient. Importing the same PDF through email and upload keeps source links without another obligation; a different PDF for the same invoice is a version/alternative evidence, not new debt. Changed provider settlements, credits and voids invalidate summaries and future calculations through repeatable reconciliation.

## Dispute amounts and event history

A dispute is versioned financial state with an exact outstanding disputed amount and source evidence; it is not a CRM profile field. Invoice detail owns its review/edit action under the appropriate Finance correction permission. Disputed and undisputed exposure sum to outstanding. Each payment/credit allocation records its split against those portions; a source that cannot provide or support an accepted split leaves an explicit unresolved partition. Do not double count an overdue disputed amount in two schedule buckets. Capture immutable effective/known event history and native committed sequence from the first W07 write so later point-in-time calculations are possible.
