# Native Finance authenticated API

This source binds native Finance to the ordinary authenticated API under `/api/finance/native`. It does not enable legal issue, agent output, customer availability, customer messages, public sharing or bank execution. Xero is not a prerequisite. The owning user surface is the native Finance home and its `/finance/live/*` routes, composed by wave-three owner 13; client views supply contextual Finance links.

## Authority and selected team

`registerFinanceNativeRoutes` is called by `api/src/register-api-routes.ts`. The route boundary uses the real request actor and carried human-authority factory, canonical selected-team membership, current UOA entitlement and the existing Finance pilot gate. It never treats an owner role, service account, agent credential, request body or public receipt identifier as human authority. Unbound installs use the same canonical local authority contract. No identity, profile or membership is copied into Finance.

Each operation independently prepares its resource/action through `prepareFinanceNativeAccess`. Writes do not acquire an extra view prerequisite. Protected success and failure delivery rechecks the original current authority. The transaction kernel and each actual service retain responsibility for admission under their locks, replay, CAS, source authority, country/legal facts and retention. The known commit-serialization gap remains owner 16's responsibility; the route's delivery recheck is not a commit fence.

`GET /context` returns the selected organisation/team, its existing ledger reference or null, and independently admitted resource/action pairs. A missing allow and an approval-required rule omit that pair. An authority outage or pilot refusal remains an error, not an empty success. Ledger discovery is withheld when no native action is admitted. Ambient project/channel scope never narrows the selected team's ledger. Discovery is read-only and creates neither a ledger nor a grant. It always reports `effects: unavailable` and `customerAvailability: not_asserted`: an admitted policy pair is not legal or output admission.

## Routes and payloads

Paths below are relative to `/api/finance/native`. Responses use the standard `{ data }` envelope. All responses are private/no-store. JSON POST queries are reads; they use the existing permitted-origin and nonempty JSON guard, as do mutations. All query/body/parameter objects are strict. Unknown authority fields, numeric money or numeric sequence values refuse. Issuer history's URL version is parsed from a canonical positive integer; money and watermarks remain exact strings.

| Method and path | Canonical service / contract |
| --- | --- |
| GET /context | readFinanceNativeTransportContext; FinanceNativeTransportContextSchema |
| GET /issuer?ledgerId[&version] | readFinanceNativeIssuer; FinanceNativeIssuerQuerySchema; nullable FinanceNativeIssuerStateSchema |
| PUT /issuer | configureFinanceNativeIssuer; full FinanceNativeIssuerSetupSchema including nullable commercialProfile |
| POST /series | createFinanceNativeSeries; FinanceNativeSeriesCreateSchema |
| GET /series/:seriesId?ledgerId | readFinanceNativeSeries; nullable FinanceNativeSeriesSchema |
| POST /invoices/query and /credits/query | readers.listDocuments; FinanceNativeTransportInventoryQuerySchema |
| GET /invoices/:documentId and /credits/:documentId | readers.getDocument; flat snapshot query |
| GET /invoices/:documentId/balance | readers.getInvoiceBalance; flat snapshot; all three financial view grants required by the canonical reader |
| POST /events/query | readers.listEvents; FinanceNativeTransportEventsQuerySchema; issuer and financial view grants |
| POST /allocations/query | readers.getSourceCapacity; FinanceNativeTransportCapacityQuerySchema; capacity, recorded allocations/full reversals and recorded refunds |
| POST /settlements/query | integrated listSettlements adapter; inventory query; absent until the actual owner-03 reader is bound |
| GET /settlements/:settlementId | integrated getSettlement adapter; flat snapshot; absent until the actual reader is bound |
| GET /operations/:key?ledgerId&action | recoverFinanceNativeOperation; original action's current view only; no resubmission |
| POST /invoices | issueFinanceNativeInvoice; FinanceNativeInvoiceCommitSchema, including all reviewed facts |
| POST /credits | issueFinanceNativeCredit; FinanceNativeCreditCommitSchema, including exact correction facts/components |
| POST /settlements | recordFinanceNativeSettlement; FinanceNativeSettlementRecordSchema |
| POST /allocations | allocateFinanceNativeSource; FinanceNativeAllocationCreateSchema |
| POST /allocations/reverse | reverseFinanceNativeAllocation; FinanceNativeAllocationReverseSchema |
| POST /refunds | recordFinanceNativeRefund; FinanceNativeRefundRecordSchema; recorded observation only |
| POST /associations | remapFinanceNativeAssociation; FinanceNativeAssociationRemapSchema |

A flat snapshot contains `ledgerId` and optional `throughSequence`, `knownThrough` and `effectiveThrough`. POST inventory bodies contain `snapshot`, optional `limit`/`cursor` and nullable `filter`. The filter explicitly chooses `economic_debtor` or `reviewed_association` and an exact canonical client reference. A null filter reads the permitted selected-team population. The server does not invent a client or use the session's project.

Document/read results retain the actual canonical finite snapshot, historical commercial evidence and native-recorded-only coverage. External books remain not assessed, and disputes remain unavailable at this base. Detail does not replace immutable commercial names with current CRM values. Allocation/source capacity preserves immutable economic anchors and exact currency amounts. The API adds no totals across currencies.

All writes return `FinanceNativeMutationResultSchema`: the committed immutable receipt and replay indicator. The transport verifies the returned ledger, original key, action and full input commitment. It never generates a key, rewrites failed intent, performs an automatic retry, fabricates success or infers customer delivery. After uncertain response delivery, retain the exact attempt and use read-only `/operations/:key` recovery. A null receipt is a scoped read result, not proof that a concurrent command cannot commit.

## Parent integration required

The new shared module is `packages/schemas/src/finance-native-transport.ts`. Root must add the browser/API-only `@nessie/schemas/finance-native-transport` package subpath, its dependency/native-input audit, and any chosen barrel exports. This worker does not edit shared package/barrel/Turbo wiring.

`FinanceNativeRouteOptions` exports typed `services`, `commands` and `settlements` seams. Core issuer/series/recovery and the existing read service bind directly by default. The seven named financial services above are typed in `FinanceNativeTransportCommands`, but are deliberately unbound at this pinned base because their actual reviewed implementations are not present. An admitted caller receives structural 503 unavailable for these writes, with no financial operation. Root binds the actual fixed exports after source, legal, retention, artifact and commit-fence admission are integrated and verified. Passing a service is not acceptance or a legal-enable flag. The context stays unavailable until the central acceptance decision explicitly changes it.

The owner-03 settlement inventory/detail interface was absent at this base. `FinanceNativeTransportSettlementReaders` specifies a typed adapter: `listSettlements(actor, inventoryQuery)` and `getSettlement(actor, { snapshot, settlementId })`. Root must reconcile it with the actual reader and its exact source/coverage schema; never pad an absent result. Owner-06 dispute coverage integration may require an explicit versioned extension to the current coverage DTO. Issuer-series inventory is not present in the landed core: only exact series lookup and create are bound; report any UI need for a bounded canonical inventory rather than synthesizing one.

Owner-01/02 review/preparation helpers and owner-07/08 legal/artifact subroutes were also absent. No pretend review, file download, public URL or customer-evidence route is registered. Their actual scoped subroutes must be integrated here with current original Finance/file ACL and protected output. Current artifact paths therefore remain unregistered. Future service-specific structural errors need explicit trusted-class mapping in `finance-native-boundary.ts`; unknown exceptions currently collapse to 503 without raw causes. Do not duck-type arbitrary `code`/`status` fields into public errors.

No central locale registration is needed for this API-only tranche. Error codes are structural; the UI owners own seven-language human explanations in their separate namespaces. No UI rendering or screenshot changed in this worker.

## Evaluations and execution limits

Authored suites, explicitly **unexecuted** by this worker:

- `packages/schemas/src/__tests__/finance-native-transport.test.ts`: strict independent pairs, withheld readiness, finite bigint boundaries, exact decimal/key preservation, explicit filters and refusal of authority fields.
- `api/test/finance-native-transport-routes.test.ts`: no original receipt/no I/O, service/agent refusal, missing session, cross-origin mutation refusal and typed/sanitized errors.
- `api/test/finance-native-transport-db.test.ts`: actual route injection with the shared RSA-signed UOA/opaque original fixture; admin without view, selected-team inventory, strict commands, CAS, response-loss recovery, held-response revocation, conditional policy, pilot refusal and admitted policy with absent writer. No live financial writer is substituted.

Root should register a `test:finance-native-transport` task for schemas and API, list it in the Clients–Finance focused catalog and run it through Turbo on Maxis with the reserved exclusive migrated `clients_finance` database, `DATABASE_URL` and `TZ=UTC` exported, concurrency one and bounded 5 GiB compiler heaps. The API test files already fit the ordinary API glob; no rendering suite enters CI. Preserve failed database and log evidence.

Permitted Minis checks cover isolated source syntax, the exact repository ESLint configuration and source/interface inspection only. They do not establish package typecheck, SQL migration, database, signed-route execution, native, browser, PDF or end-to-end acceptance. Parent owns those checks, actual Finance entry/recovery flows and any changed-UI evidence. This worker started clean at `37660de36560fa645cba1f03c2a42e2455a7389d`. New SQL, migration changes and native builds are outside this tranche.

## Source self-review

The route map uses the fixed core action mapping, not role or CRM permission shortcuts. Mutations preserve the canonical strict full-facts schemas and original input commitment. Recovery is a separate GET through the core, with no writer call. Aggregated reads retain every view grant required by the landed reader; a document-only read needs only that document kind's view. Unknown failures cannot serialize SQL, provider bodies, commercial diagnostics or nested causes. Successful output must satisfy the owned strict result schema before protected delivery.

The unresolved bindings above remain refusals. Source QA does not claim the commit-fence race, legal/customer-availability chain, settlement-reader integration, source retirement or artifact delivery are solved. These remain explicit parent integration and verification obligations.
