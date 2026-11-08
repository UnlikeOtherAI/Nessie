# Native Finance workflow implementation wave

All ten wave-two source tranches are integrated. This is an ownership and contract record, not acceptance. The native writer remains unavailable, all 117 central boxes remain unchecked, and no canonical native migration or final Nessie PR exists. Source readiness does not authorize a live financial record, bank payment, customer message or public share.

## Shared worker contract

Each assignment runs only in its tool-prepared isolated worktree/branch, verifies clean initial status and the exact coordinator base, and reports its absolute path before edits. Do not create another checkout, edit another agent's files, delegate further, create a PR, merge or clean up. Push every scoped commit immediately and report full hashes, upstream/remote equality and clean final status. Read AGENTS.md, the relevant standards/guides, native-build.md, native-wave2.md and this file. Use Unslop; UI owners also read skills/ui-design/SKILL.md, design-system and navigation guides. Code files stay below 500 lines. No human/profile/membership mirror or default role bypass.

Children run bounded source syntax, exact-config ESLint and isolated source checks only on Minis. No package/Turbo/install/build/generate/database/server/browser/native/SSH heavy work. Parent owns reserved Maxis compilation, PostgreSQL and local headless/UI/PDF verification. Authored suites remain unexecuted until then. Every UI string needs seven translations; each UI owner may add a separately owned native namespace/file, avoiding the existing shared finance catalog. Rendering/UI suites stay local-only, never CI. ChatterBox is unavailable; fabricate no board result. Central acceptance/release audit, canonical migrations, shared package/barrel/Turbo wiring and final integration remain parent-owned.

Use the actual core at api/src/services/finance-native-core and readers at finance-native-read. Financial actions use executeFinanceNativeMutation and original exact immutable attempts, not another transaction kernel. Invoice and credit writers MUST use FinanceNativeInvoiceCommitSchema/FinanceNativeCreditCommitSchema. Keys span ledger/actions/actors; replay precedes domain checks. No effect depends on Xero. One saved draft can issue once across revisions/keys. Economic debtor is immutable; reviewed associations never transfer capacity. Preserve exact bigint money, known/effective history, source authority, original opaque human carrier, CAS and accepted receipt after failed delivery.

The core retains full country input/result, commercial issuer profile, retention floor/hold and preparation/customerAvailability:not_evidenced. GB/CZ support is the explicit bounded 2026 domestic completed B2B envelope. UK standard VAT needs dated ukTaxPointBasis evidence; elected-basic/unknown refuse. Czech correction event retention never settles recipient-effort recognition. A UUID or issuer download proves no responsibility, tax recognition or customer availability. Future unsupported cases refuse without changing saved intent.

The initial ledger candidate now uses database-derived writer_transaction_id plus ledger/transaction uniqueness. Fixed candidate hash ed37b89e014b7457495a2337a9a0605ccabd5870cf2eb06ccd5d00b3b69fdd1e and core-evidence candidate b4d544ec36d9febf9770424f715bbf653eb992deecf5e762254f38f515331120 remain unverified. The old savepoint bypass is reproduced and its committed synthetic receipts/events remain retained. Do not edit failed history. The parent will install only verified candidate bytes into new canonical migrations before their first commit.

The current native access helper's repeated final consume is not a proven serialization fence against a policy/run/tool mutation just after its final read. Owner 16 owns that gap. Every downstream capability stays unavailable until the full authority, legal, retention and protected-output chain is actually integrated and tested. Source receipt variants do not yet cover every effect/retained card.

## Fixed service and route seams

Use these exact service export names so transport and UI owners can work against the committed commands/readers. Owners may add strict owned request/result schemas where the base lacks them; never fill absent facts from mock data. Report any contract conflict promptly.

- issueFinanceNativeInvoice(db, actor, input, runtime?) in finance-native-issue/index.ts.
- issueFinanceNativeCredit(db, actor, input, runtime?) in finance-native-credit/index.ts.
- recordFinanceNativeSettlement(db, actor, input, runtime?) in finance-native-settlement/index.ts.
- allocateFinanceNativeSource, reverseFinanceNativeAllocation, recordFinanceNativeRefund in finance-native-allocation/index.ts with the same leading arguments.
- remapFinanceNativeAssociation in finance-native-association/index.ts.
- Existing configure/read issuer, create/read series, recovery and read service exports remain canonical.

API owner 14 owns /api/finance/native/* registration and strict transport DTOs. Use context (selected-team ledger/action discovery), issuer, series, invoices, credits, settlements, allocations, refunds, associations, events and operations paths beneath it. Writes return immutable committed receipt/readback, never a browser-invented success or authority boolean. Artifact and recorded-evidence owners supply scoped subroutes to owner 14. No route assumes CRM Create, native issue or agent output merely because a module exists.

Frontend stays in /finance/live/*: issuer, invoices/:documentId?, credits/:documentId? and settlements/:settlementId?, with the existing drafts/client paths retained. Demo routes remain explicitly demo. Owner 13 alone owns central FinancePage/navigation/router registration. UI owners export their components from their owned directory; they do not fork Finance or edit central route files. Use one document reader parameterized by kind. All current names, financial amounts and missing data need truthful source/coverage labels; no mock substitution.

## Twenty coherent ownership areas

### 01 — Invoice writer and reviewed source admission

Own new api/src/services/finance-native-issue/, dedicated tests and docs/testing/finance-native-issue.md. Implement issueFinanceNativeInvoice using the real strict commit/core/evidence interfaces. Load exact saved draft revision/hash/accepted preview; admit and recheck canonical CRM binding, roles, accepted source facts and evidence ACLs outside/under appropriate fences; issuer/profile/series/country input must match reviewed intent. Refuse changed sources, unsupported legal issue/retention/availability rather than silently declaring issued. Add a typed review/preparation helper for owner 11/14 if needed; preparation is not legal customer issue. Test key races, one-draft across revisions, source withdrawal, exact money/number rollback and response loss. No UI, route registration, new kernel, automatic send, provider dependency or live effect.

### 02 — Original-linked credit writer

Own new finance-native-credit/, dedicated tests/guide. Implement issueFinanceNativeCredit through strict committed correction facts and original immutable legal evidence. Validate current issuer, exact correction watermark/components, original economic debtor, current authority, full/partial policy, retention/hold inheritance and every affected historical prefix. Use actual cumulative issued credits independently of allocation/refund. Preserve original input and immutable receipts. Provide typed review helper for UI/transport without fabricating recipient-effort evidence. No destructive void/reissue or automatic refund.

### 03 — Recorded settlements

Own new finance-native-settlement/, dedicated tests/guide. Implement recordFinanceNativeSettlement using the existing strict command and core. Separate debtor, third-party payer, received date and canonical reviewed evidence. Source-key/dedup and ledger/key replay are distinct. Recheck original file/source authority and exact issuer/debtor/currency scope; no bank execution or imported Xero prerequisite. Provide bounded scoped settlement inventory/detail through an owned reader seam for owner 12/14. Financial history is append-only; do not create unsupported card/bank APIs.

### 04 — Allocations, full reversals and recorded refunds

Own new finance-native-allocation/, dedicated tests/guide. Implement the three named exports via the actual kernel and native source/destination readers. Conserve exact current AND historical capacities at all affected known/effective prefixes; reject a backdated change that breaks an earlier balance. Full reversal restores allocation availability once and preserves correction capacity/old evidence. Refund consumes source once and never reduces invoice due again. Require original economic debtor/issuer/currency compatibility; association changes grant no transfer. Record observed refund evidence, never execute a bank payment.

### 05 — Reviewed association writer

Own new finance-native-association/, dedicated tests/guide. Implement the named writer under finance_invoice/assign, canonical current target CRM admission and exact association revision. Append reviewed linkage/reason with immutable debtor unchanged. Invoice/credit/settlement eligibility and original commercial snapshots must not move. Test denied/deleted/sibling sources, stale revision, replay/lost response, newer remap and attempted obligation transfer. No duplicate CRM store or current-name replacement.

### 06 — Native dispute history and coverage

Own new native dispute models (only your added model blocks/backrelations), new migration candidate, new finance-native-disputes schema/service, dedicated tests/guide. Add append-only dispute/resolve evidence bound to native invoice/components, current human authority, receipt/event and known/effective history. Use real kernel extensions where needed; root resolves action/barrel/gate wiring. Define exact zero-dispute native-prefix coverage so native schedules can represent a complete recorded history without claiming external disputes are known. Supply a typed history/coverage reader to owner 13. No silent zero, mutation of invoice principal, payment execution or generic case-management UI. Do not edit parent initial/core candidates or canonical migrations.

### 07 — Recorded legal availability, responsibilities and retention

Own new legal-lifecycle models/candidate/schema/service and dedicated guide/tests. Persist authenticated, immutable availability/recipient-effort records tied to exact document/version/artifact hash/recipient/source/occurrence/outcome/attempt. Preparation/download/planned dates stay distinct from actual qualifying efforts or transmission. Preserve failed/unknown attempts and same-attempt recovery. Represent both CZ accounting responsibility/signature roles through retained linked evidence and stable subjects; arbitrary UUIDs/identifier-only claims refuse. Extend longest retention and holds, including unpaid CZ claim settlement beyond floor; no erasure/hold-release shortcut. Use existing authorised evidence readers, no email send, portal or new sharing channel. Supply exact render/issue-admission evidence seams to owners 01/02/08/14. New model blocks only; root merges Prisma/candidate seams.

### 08 — Frozen artifacts and authenticated document delivery

Own existing finance-native-render/ plus new artifact storage/candidate/service, dedicated renderer/artifact tests/guides. Consume mandatory financeNativeLegalRenderSource and required typed issuerCommercial facts; print issuer contact/CZ register entry and corrective event date. Preserve explicit invoice/credit/reduction identity and coherent original quantity versus reduction amounts. Store exact frozen bytes/hash/version/input commitment once; recover failed render without issuing/renumbering. Use local packaged fonts, no browser or remote fetch. Provide authenticated named PDF/HTML/range download with current original Finance/file ACL and private preview; issuer download never asserts customer delivery. Version unpublished templates truthfully; never regenerate historical bytes under new labels. No UI central routing, public URLs or customer send. Parent owns actual PDF visual inspection.

### 09 — Issuer/series user surface

Own new admin components/features/finance/native-issuer/, facades/finance-native-issuer/, dedicated tests/local-only fixture/guide and a new seven-language namespace. Export FinanceNativeIssuerPage. Use actual core issuer/series schemas and owner 14 API namespace. Human legal identity, country/currency and supported dated tax policy are editable with missing facts preserved. No owner-country field is fabricated. Existing native rules explain supported bounds in human language. Stable IDs stay machine context; no JSON editor or technical policy-code UI. Exact immutable attempts/CAS/recovery, independent grants and failure continuation are required. Do not edit FinancePage/router/shared locale catalogs.

### 10 — One invoice/credit inventory and reader surface

Own new native-documents components/facade, local-only fixture/tests/guide and seven-language namespace. Export FinanceNativeDocumentInventory and FinanceNativeDocumentPage parameterized by invoice/credit. Use actual bounded native reader contracts, explicit filters/coverage, immutable historical commercial evidence and authenticated artifact routes. Home/in-context doorways supplied by owner 13. Show amount/currency/due/correction/recorded settlement distinctions needed for a decision; no invented financial totals, raw internal policy IDs or duplicate reader implementations. Recovery is read-only and original receipt survives permission loss/response failure. Provide action slots for owner 11, do not own action review dialogs or central routes.

### 11 — Invoice/credit review actions from drafts and documents

Own new native-actions UI/facade/components, dedicated local-only fixtures/tests/guide and seven-language namespace. Implement reachable reviewed-facts forms/dialogs using real strict commit schemas and owner 01/02 review seams. Export FinanceNativeIssueAction and FinanceNativeCreditAction. Parent/owner 13 supplies existing draft/document action slots; no editor/storage rewrite. Keep current bill-to/payer/issuer roles distinct, exact raw money/date input, supported GB/CZ facts and final review. No facts/default authority/delivery success inferred from a checked box or mock. Persist exact attempts before effects, reconcile lost outcomes before another action, preserve newer edits. Unsupported/legal/coverage failure is actionable and retains intent. No customer message or external financial effect.

### 12 — Recorded settlement and allocation user flows

Own new native-settlements components/facade, local-only fixtures/tests/guide and seven-language namespace. Export FinanceNativeSettlementInventory and FinanceNativeSettlementPage with recorded receipt/refund, source allocation/full reversal actions from exact owner 03/04 interfaces. Separate recorded money from bank execution, debtor from payer, credit from cash, refund from due reduction. Current/historical capacities and currencies are explicit; no mixing totals or silent autoallocation. Reuse document/source readers, current authority and exact immutable attempt/recovery state. No central navigation edits or live bank calls.

### 13 — Finance home, client summaries and route integration

Own FinancePage, finance navigation/router composition and existing ClientFinanceContext integration, plus new native summary facade/component and dedicated tests/guide. Register actual owner 09/10/12 exports on the existing /finance/live family using the one navigation framework. Add retained draft Issue and document Credit slots for owner 11 without rewriting editor/storage. Native Finance home is the owning surface; clients provide in-context doorways using one shared view with explicit exact client filter. Connect genuine per-currency recorded balances/schedules, owner 06 dispute coverage, current permissions and independent CRM/Finance source states. Missing native evidence stays missing; never substitute demo/Xero data or silently narrow by ambient project. Keep demo explicitly labeled. Seven translations; no redundant dashboard telemetry.

### 14 — Authenticated native API and capability transport

Own new api/src/routes/finance-native* and route registration, strict transport schemas/types in an owned finance-native-transport module, dedicated signed/API tests/guide. Bind the fixed service/read/core/action exports and /api/finance/native namespace. Ordinary user/selected team/current UOA receipt and pilot gate are canonical; no service-account or role bypass. Context discovery reveals only independently admitted actions and selected-team ledger; no authority booleans from source readiness. Preserve structural errors, original exact keys and read-only recovery; no raw internal cause/commercial diagnostic leakage. Export typed client-facing contracts for UI owners. Missing legal/retention/source/artifact admission keeps affected effect unavailable. No central package/barrel/Turbo edits; report wiring.

### 15 — Actual agent tools and supported source recovery

Own native Finance worker tool modules/registration and exact native source receipt variants/recovery seam, dedicated tests/guide. Use current canonical run/tool/sponsor/native policy plus real ConsumedSourceSink and actual services. Never serialize/recreate authority from a receipt ID, group grant or later login. Reads pin immutable sources/finite prefixes; effect responses need a genuine exact committed receipt source under their original action, not an added view prerequisite or a fake team stamp. Prove source-tagged provider-input retirement and explicit fresh-read recovery after process/sink restart, separately authorised retained-card reopening, held revocation and response loss. Keep unsupported paths refused/disabled and report exact gap; do not enable decorative tools. No public sharing, email or service actor. Report any shared source/access seam conflict for parent integration.

### 16 — Serialization of policy/run/tool authority at commit

Own a cohesive native commit-fence module, kernel fence call, canonical shared policy-mutation fence where necessary, dedicated candidate/tests/guide. Resolve the known race after the final policy/run/tool read and before commit. Repeated consume alone is insufficient; define a consistent scoped lock/generation protocol used by both native effects and canonical revocation/cancellation/tool policy writers. New deny inserts and rule/binding deletions matter, not just the previously allowed row. Preserve UOA freshness/custody, no network refresh under locks, no broad global table lock or caller flag. Exercise real two-connection barriers after last read: revoke/cancel/grant mutation either wins before effect and refuses it, or serializes after accepted commit; output delivery rechecks independently. No user-facing feature, grant seed or identity copy. Coordinate through parent, no sibling steering.

### 17 — Integrated foundation regression fixtures

Own existing api/test/finance-native-ledger-db.test.ts, finance-native-read*.fixture/tests, finance-native-disclosure.fixture/tests and a dedicated integration guide. Extend raw fixtures for mandatory full supported commercial/profile/legal evidence after the core candidate, preserving every economic/race invariant. Do not fabricate accepted country results or weaken guards to retain an unsupported tiny partial. Use supported concordant cases for committed operations and preserve an independent exact rounding oracle/explicitly identified low-level negative where a former generic case is outside country support. Add released/nested/rolled-back savepoint and spoofed transaction-ID cases, ordinary two-action refusal and successful new transaction. Retain failed receipts/events; no cleanup bypass. All authored execution remains parent-owned on Maxis. Do not change product source/candidates/shared configs.

### 18 — Frozen statistical assessment limits and empty portfolios

Own finance-forecast-admission service/schema/test/guide changes for the independent statistics report. Preserve v1 frozen method/campaign bindings and withheld serving/inference/promotion. Correct representation of complete empty opening weeks through actual protocol-origin coverage; no fake positive exposure. Encode Wilson feasibility, horizon/history/budget impossibility, exact boundary/overflow, paired asymmetric baselines, heterogeneous cluster/time dependence and real label restatement assertions. Clearly report v1 unsupported 30d/90d interval envelope; do not lower thresholds/repetitions/block length/debtor support or retune an inspected campaign. Any future method is separately versioned with uninspected holdout obligations, never silently replaces v1. No UI/capability enablement or mature-history fabrication.

### 19 — Native dependency and migration/deployment audit

Own only docs/plans/2026-11-07-clients-finance/build-reviews/native-input-migration-audit.md and any narrowly scoped root audit test you explicitly identify before writing; no build/config/migration mutation. Independently trace actual native dependency/build-input consequences of new schema subpaths and runtime source modules, including transitive imports, root barrels, generated Prisma and packaged module closure. Do not trust a regex-only pass as full dependency proof. Classify exact required native jobs/platforms versus browser/API-only skips under the repo standard. Review candidate ordering/immutability, clean database versus retained upgrade, partial failure/restore and exact-SHA image/deploy inputs. Report concrete required fixes/checks, no native build or deployment acceptance.

### 20 — Independent kernel/evidence adversarial review

Own only build-reviews/native-kernel-independent-review.md. Review the actual integrated core, strict full-facts commitments, access/disclosure/read interfaces, all candidates including top-level transaction-ID repair, country review fixes and renderer changes at your pinned base. Rank concrete security/architecture, brief/no-extra-UI and evidence-integrity defects separately from still-withheld downstream capability. Inspect CAS/replay/old actor, lock/constraint order, reviewed facts/hash, source admission after waits, correction prefixes, economic debtor, retention/legal particulars and customer availability. Source review is not DB/PDF/UI execution. Do not restate already accepted generic warnings as new findings; supply exact counterexamples and testable fixes. No product or other-report edits.

## Integrated wave-two commit registry

| Tranche | Original pushed commit(s) | Coordinator integration |
| --- | --- | --- |
| Country review | 6efe3903679b44c7ffe5be6c7c41f4fe7fdfa688 | f1993d8dfb |
| Statistics review | afb15db04f8841a3c62e574fc5b12598c78a90d9 | 2c370cc454 |
| Security review | e9c1e265303ffe7669a1fc05c08e0da16c349f22 | b5e7ea29b0 |
| Native policy | 0c8c40b103e7298df466c2f9fa3a649c01ab9d5e | 719bbdd5e5 |
| Optional Xero UI | 84ed8c8e99c3760ef713199702652eb92b94fbea | b19609f2a6 |
| Native readers | 952ced4cfd75d59be63531daf7311e7faefa17a3 | 49736ce038 |
| Source lineage | f7354757e545224b0af20da9453b8c1491a6fd8e | fe44f31877 |
| Client navigation | 62919aec28b4f8149925c4e758f59c46a8025570 | 2020f33935 |
| Exact evidence | 47f1beeaf884b31e64be998aa37d23132d84c64b | ed6d3ab383 |
| Core/evidence | 664351cc5693cc6bcf61318140591137d52e74e3; 7c17209da67245f46e93367ebb4d25fc3f950ae0 | 7202261225; 7a9fd4a77b |

All original worktrees/branches are preserved until safe final delivery/cleanup. This list describes integrated source, not executed or accepted product capabilities. Tool acceptance records the actual next-wave workers; planned rows alone do not claim anyone is running.
