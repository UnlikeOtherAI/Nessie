# Authoritative receivables read boundary

Native Nessie Finance is the default product track. W07a must read native issued
records and their components without a Xero connection or books declaration.
That native ledger/reader is still unimplemented. The existing capability
function reports this native gap independently of its optional Xero branch; no
Xero configuration can supply native issued events. The Xero source inventory
and provider prerequisites below belong to the separate optional W07c connector
track for authorised agent-driven transfers or sync.

A later configuration-only tranche implements retained Xero books ownership
metadata and its Apps setup flow; see [books ownership](finance-books.md). Its
database and rendered verification remain pending. It does not supply invoice-read
admission, contact mappings, canonical obligations or component observations,
and does not enable this receivables boundary. The source findings below describe
the original pinned base; configuration now has its own human routes and canonical
connections call, while financial reads remain unavailable.

W07a is **not complete**. At source base
fe707fb5330d03f6545170323adc940454d15979, the existing connector can send a
sales-invoice GET through its canonical transport, but the inspected source
supplies no enforceable exclusive selected-team/books binding or canonical
Finance invoice-read admission. This tranche implements the brief's unavailable
boundary rather than treating connectivity or synthetic fixtures as authority.
No production receivables reader, human route, UI, agent tool or provider call
is enabled. All 117 central implementation cases remain unchecked.

## Home and doorway

The home is [finance-records/service.ts](../../api/src/services/finance-records/service.ts).
Its exported getFinanceRecordsReadCapability() is an internal machine interface
for capability discovery. It takes no arguments and performs no I/O. It is not
an actor-authorisation service or an injectable reader adapter. A browser/model
claim such as verified:true cannot activate it.

The result has status unavailable and authorization not_evaluated. Native issued
records are unsupported; Xero is unavailable with finance_read_prerequisites_missing.
Its booksOwnership is not_evaluated: this no-I/O discovery function cannot assert
that a current declaration is missing. The four missing reader prerequisites are
read admission, reviewed mappings, economic identity and component observations.
Records, exact outstanding and schedule input are null, rather than an empty
ledger or zero. Principal, correction, payment, credit, dispute, association and
economic-identity coverage each remain not_observed. There is no binding
generation, provider as-of time, observation time, known time or source version.
A fresh object is returned on each call; this is no reusable authority receipt.

There is no new person-facing doorway in this tranche. The actual human surface
remains outstanding: the shared Finance/Clients client-context surface must
receive current read admission and authoritative data before a receivables list,
amount or schedule can appear. Provider setup/reconnect belongs in Apps. This
boundary does not change existing live client context or the Finance demo.

## Source proof at the pinned base

These are source findings, not live-account or executed-test evidence.

| Concern | Actual source contract | Consequence |
| --- | --- | --- |
| Sales versus purchases | [xero-read-tools.ts](../../packages/xero-connect/src/xero-read-tools.ts): billsList sends Type=="ACCPAY"; billGet rejects ACCREC. [xero-tools.ts](../../packages/xero-connect/src/xero-tools.ts) has no sales reader in TOOLS. | Neither supplier bill tool can supply customer receivables. |
| Reusable transport | [index.ts](../../packages/xero-connect/src/index.ts) exports createXeroSession, sendXeroRequest, listXeroConnections, xeroAccountingUrl and callXeroTool. [xero-client.ts](../../packages/xero-connect/src/xero-client.ts) sends through pinnedFetch and [request policy](../../packages/xero-connect/src/xero-request-policy.ts). | A later reader must reuse this sender; there is no transport prohibition on sales GETs and no need for a second HTTP/token path. |
| Chosen external books | [first-party-tenant.ts](../../packages/mcp-manage/src/first-party-tenant.ts): FirstPartyTenant is id/name; writeFirstPartyTenant updates transportConfig.tenant after checking the local organisation and first-party catalogue arm. | This identifies the Xero tenant addressed by a connection. It supplies no immutable Finance binding generation, exclusive team owner, retirement fence or installation-wide uniqueness check for those books. |
| Connection storage | McpServerInstance in [schema.prisma](../../api/prisma/schema.prisma) stores organizationId, scopeType/scopeId and transportConfig; uniqueness is catalogue/scope, not provider/books ownership. | Several accessible connection scopes do not prove a provider-enforced record partition. A team-scoped connection alone cannot assert that every invoice in its external books belongs to that team. |
| Existing Apps authority | [mcp-user-access.ts](../../packages/mcp-manage/src/mcp-user-access.ts), [mcp-credentials.ts](../../packages/mcp-manage/src/mcp-credentials.ts) and [first-party-providers.ts](../../packages/mcp-manage/src/first-party-providers.ts) enforce current access, credential custody and explicit per-agent tool projection. | Preserve these boundaries. Creator, admin status, connection name, successful probe or token reach is not exclusive ownership or a new human Finance read grant. |
| Actual grants | [xero-catalogue.ts](../../packages/xero-connect/src/xero-catalogue.ts) declares requested scopes, including accounting.invoices; the [standard](../standards/xero.md) documents them. | Requested scope text does not prove an individual token's current provider grant. Payment-specific scope is not requested. No payment-read coverage is inferred. |
| CRM namespace | FinanceClientBinding in schema.prisma and [finance-clients/binding.ts](../../api/src/services/finance-clients/binding.ts) bind the DeepCRM namespace. [service.ts](../../api/src/services/finance-clients/service.ts) resolves current-viewer FinanceClientRef values. | Reuse that resolver for explicit reviewed CRM references. This binding is not a Xero books binding and ContactID is not a CRM record ID. |
| Finance policy | [governance.ts](../../packages/schemas/src/governance.ts) contains finance_draft. [finance-drafts/access.ts](../../api/src/services/finance-drafts/access.ts) applies current authority and draft policy. FinanceCapabilityId includes invoice_read/external_sales_read as operation identifiers. | Neither operation enum membership nor draft view permission establishes invoice-read admission. The common Finance actor-authority owner's work is not imported or modified here. |
| Native records | FinanceDraft, FinanceDraftOperation and FinanceDraftEvent in schema.prisma retain document intent and its receipts/events. The inspected services contain no native issued-invoice ledger reader. | Draft content, previews and draft events cannot become issued invoices, obligations or settlement history. Nessie subscription billing and CRM customer turnover are also unrelated sources. |
| Economic identities | [finance-issuer.ts](../../packages/schemas/src/finance-issuer.ts) provides FinanceLedgerReference/FinanceEconomicAuthority and hasSameFinanceEconomicAuthority. | These validate anchors; they do not supply durable provider-document aliases, reviewed mirror correlation, unique canonical obligations or current policy. |
| Arithmetic/history | [finance-money.ts](../../packages/schemas/src/finance-money.ts) requires decimal strings with supported precision. [finance-schedule.ts](../../packages/schemas/src/finance-schedule.ts) requires authoritative populations, component coverage, known/effective times and versioned events. | Existing supplier summaries use numeric projections and omit the required history/coverage. Recasting them into these types would invent evidence. |

The existing [Xero tests](../../packages/xero-connect/test/xero-tools.test.ts)
assert the ACCPAY query and ACCREC bill_get refusal. The existing
[request-policy tests](../../packages/xero-connect/test/xero-request-policy.test.ts)
exercise canonical destination, tenant and non-draft transport behavior. Their
[transport double](../../packages/xero-connect/test/xero-double.ts) sits beneath
the real sender/pinnedFetch. They were inspected, not executed in this tranche.
They establish no live Finance ownership or sales-ledger completeness.

## Provider contract checked on 8 November 2026

Official [Xero types](https://developer.xero.com/documentation/api/accounting/types/)
distinguish sales ACCREC from supplier ACCPAY, and DRAFT/SUBMITTED from
AUTHORISED, PAID, VOIDED and DELETED. Preserve direction and exact status;
draft/submitted intent is not an issued receivable. Paid and voided snapshots
must remain distinguishable rather than disappearing from reconciliation.

The official [invoice API](https://developer.xero.com/documentation/api/accounting/invoices)
documents InvoiceID, ContactID, CurrencyCode, Total, AmountDue, AmountPaid,
AmountCredited and UpdatedDateUTC, plus page/pageSize. These are current provider
fields, not proof of a consistent multi-page snapshot or complete allocation
history. Preserve raw financial meaning and exact decimal/currency precision;
never sum invoice currencies or infer a generation from an updated timestamp.
The existing sender parses JSON into JavaScript values. A later adapter must
prove exact representability of numeric values or refuse them, without blindly
rounding provider amounts through binary arithmetic. A document snapshot must
not be relabelled as an immutable principal/payment event.

Official [payments](https://developer.xero.com/documentation/api/accounting/payments)
distinguishes payment identifiers/types, status and reversal by deletion.
Official [credit notes](https://developer.xero.com/documentation/api/accounting/creditnotes)
distinguishes remaining credit from allocations. Neither total credited nor a
paid status proves cash received or a complete active allocation stream.

Official [contacts](https://developer.xero.com/documentation/api/accounting/contacts)
recommends ContactID, unique within the external organisation, instead of names.
This does not establish an association to a DeepCRM business or person.
There is no proven dispute source/split contract in the inspected connector.
Dispute absence, an omitted nested array or a successful invoice page is never
zero or complete dispute/settlement evidence.

These documentation checks establish endpoint vocabulary only. No account,
credential, provider scope, external organisation or live response was tested.

## Optional connector reader tranche — W07c

Books ownership now has its own optional connector configuration service. An
external Xero reader must evaluate its current declaration and the remaining
external read prerequisites before replacing that branch’s unavailable result.
These are not prerequisites for the native reader. The original external
dependency plan is:

1. **exclusive_team_books_binding_missing:** persist one immutable provider/books
   binding generation to the selected local organisation/team. Enforce unique
   external-books ownership across the installation, including concurrent setup,
   or demonstrate a real provider-enforced record partition. Require the actual
   authorised ownership declaration and Apps access. Serialize admission and
   retirement with reconnect; pin credential resolution and every outbound page
   to the original generation/tenant. Never derive ownership from a creator,
   admin, label, browser JSON or the mutable current tenant selection.
2. **current_finance_read_admission_missing:** establish exact current selected-team
   Finance record-read policy and provider permission using the canonical actor
   authority and Apps credential resolver. Distinguish denied from unavailable
   authority, rejected credentials, missing binding and unsupported operation.
   No new permission enum/default or substitute actor adapter is supplied here.
3. **provider_contact_client_mapping_missing:** persist reviewed mappings keyed by
   selected team, immutable accounting binding, external books, object type and
   ContactID to the landed FinanceClientRef. Preserve unmapped/ambiguous refs for
   review and re-resolve current CRM details as the viewer. Retire mappings on
   namespace replacement; names/emails/tax text never establish identity.
4. **canonical_economic_identity_missing:** persist the one economic writer and
   canonical obligation identity with unique provider-document aliases. An
   exported native invoice and provider reimport must contribute once. Unknown
   mirror correlation stays unresolved; matching names, amounts or document
   numbers cannot suppress a separate obligation. Provider settlement changes
   remain observations until the native owner's supported import accepts them.
5. **versioned_component_reader_missing:** implement the strict sales projection
   through createXeroSession/sendXeroRequest/xeroAccountingUrl, with bounded pages,
   validation, pinned source generation, duplicate/version checks and truthful
   component coverage. Keep principal, correction, payment, credit, dispute,
   association and economic identity independent. Capture observation/known time,
   actual provider version/as-of semantics and supported precision. Complete
   principal pagination alone never admits an exact schedule. Prove the remaining
   balance contract or reconcile all required components. Preserve snapshots as
   observations; native issued events/storage are a separate prerequisite.

No trusted adapter taking arbitrary verified:true input is proposed. The actual
binding/admission stores and their read/retirement operations must land first;
a callback whose only evidence is caller-supplied JSON is not that contract.
Do not enable an entire shared Xero organisation for one team while these
contracts are absent. Root owns human API/UI wiring after these prerequisites.

The dependent reader's exported-interface fixtures must use the canonical pinned
transport double and cover ACCREC/ACCPAY and all statuses; ownership races and
reconnect drift; multiple pages, duplicates and conflicting versions; missing or
ambiguous mappings; unsupported currency/precision and rounding; partial payment,
credit, correction and dispute streams; provider/native mirrors; and malformed,
401, 403, 429, redirect and timeout results. Source failures retain distinct safe
states without raw payloads, profiles, headers, tokens or provider error text
leaking into the result. No such reader fixtures are claimed by this boundary.

## Verification and limits

[finance-records.test.ts](../../api/test/finance-records.test.ts) exercises the
exported unavailable interface: no empty-success ledger/amount/schedule evidence,
explicit prerequisites, refusal to enable from untyped claimed authority/pages,
and isolation of returned objects. It does not pretend to exercise a provider
adapter, pagination, money calculation, database race or user journey.

No install, package/Turbo suite, database/migration execution, server, browser,
native build or live provider call is authorised for this tranche. The new test
file remains **unexecuted** until root reserves resources on Maxis. This task
must not touch root's frozen d17687320a5971a8ef64d0485faabe9ab2bf1e6b job,
compiler or PG56456. ChatterBox tools were absent; no identity was fabricated.

Only bounded syntax and direct in-memory exported-interface checks may run here.
They do not replace package lint/typecheck/tests. Root must register any focused
package/Turbo/focused-gates command; this tranche edits none of those shared
files. After reservation and integration, run the registered Finance records gate
through Turbo with DATABASE_URL exported, TZ=UTC and concurrency=1 under
[the testing standard](../standards/testing.md). No not-yet-registered command
is reported as executable or passed. Human entry-point and rendered-flow
verification remain pending with the actual capability.

Bounded local checks passed on Minis (Windows x64) with Node v24.17.0: native TypeScript
syntax checks for the service and test file, a direct in-memory import/call of
the exported interface, and line-cap/whitespace inspection. The direct probe
observed unavailable status, null financial outputs/provenance times, separate
unobserved coverage, ignored forged input and isolated results. It did not run
the test file or establish semantic TypeScript/lint/package coverage.

Self-review: only the new service, its owned test and this guide changed. No
shared schema/barrel, actor-authority files, transport, permissions, storage,
configuration, central acceptance register or progress file changed. No native
component inputs or visible UI changed.

The coordinator registered test:finance-records on @nessie/api through Turbo; see the [focused catalog](focused-gates/clients-finance.md). It executes only the structural unavailable-boundary tests. This supplies none of the five missing production-read prerequisites above.

After books configuration integration, the internal discovery result reports booksOwnership as not_evaluated and lists only the four unimplemented read contracts. It performs no binding lookup and grants no access. Historical pinned-base findings above remain source evidence.
