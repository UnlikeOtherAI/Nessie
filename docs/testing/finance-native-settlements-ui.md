# Recorded settlements and allocations

Section 12 supplies the native settlement inventory/detail and receipt, allocation, full reversal and observed-refund review flows. This is source delivery, not native Finance acceptance. The actual transport reports `effects: unavailable`; the API adapter preserves it and the pages offer recorded history only. Nothing here issues a legal document, executes a bank payment, sends a customer message or enables agent output.

The worker started clean in `C:\Users\ondre\.t3\worktrees\Nessie\t3-5aa9989e`, branch `t3/native-settlement-allocation-flows`, at `37660de36560fa645cba1f03c2a42e2455a7389d`. It changed only its new components, facade, namespace, evaluations and this guide. No migration, central route, shared catalog registration, package/barrel/Turbo wiring or acceptance record changed.

## Home and doorways

Finance → Recorded receipts at `/finance/live/settlements` owns the inventory. Rows open `/finance/live/settlements/:settlementId`; detail opens the exact invoice or original debtor's existing canonical Finance/CRM context. Receipt recording begins in the inventory when genuinely admitted. Allocation and observed refund begin on source detail. Full reversal begins on its exact allocation row and loads the invoice number before review. There is no automatic allocation.

Owner 13 supplies central route/navigation composition and client-filtered doorways. The inventory accepts an explicit `{ basis: 'economic_debtor', client }` filter. Ambient project scope never narrows it. Current CRM details remain the existing client's separate protected read. No CRM/UOA profile or membership is mirrored.

`FinanceNativeSettlementPage({ source })` also accepts `{ kind: 'credit', creditId }` from the credit document doorway. Owner 10/13 can reuse this page there. There is one canonical document/source reader. A receipt-only detail remains readable through owner 03's independent settlement reader when the combined capacity grants are denied. Missing capacity stays missing.

Both pages own the existing Finance Help layout; central composition must avoid a second rail. They use shared ScreenHeader, PageBody, Section, DataTable, PaginationFooter, form controls, Dialog and useOpenRoute. Inventory cursor/snapshot state stays in the address. Allocation/refund histories are separately paged bounded sections. Native app source is unchanged.

## Exports and parent bindings

Import from `admin/src/components/features/finance/native-settlements/index.ts`:

- `FinanceNativeSettlementInventory`, `FinanceNativeSettlementPage`.
- `FinanceNativeSettlementProvider`, `SettlementSelectors`, `FinanceNativeSettlementAdapter`.
- `SettlementFilter`, `SettlementSelection`, `SettlementEvidenceSelection`.
- `createFinanceNativeSettlementApiAdapter`, `SettlementRefusal`.

The provider accepts an authenticated adapter and canonical client/evidence picker renderers. Labels are presentation only. A reference, checkbox, receipt identifier or UI projection establishes no authority. Parent binds actual current-human factories; requests never carry an authority object.

The adapter uses the exact completed services:

- `reviewFinanceNativeSettlement(record)` returns owner 03's exact reviewed CRM/source revisions.
- `recordFinanceNativeSettlement(commit)` requires the strict full `FinanceNativeSettlementCommitSchema`, including `reviewed`.
- `allocateFinanceNativeSource`, `reverseFinanceNativeAllocation`, `recordFinanceNativeRefund` use owner 04's existing strict commands and kernel result.
- Source capacity/invoice balance use canonical native readers. Document choice parses `FinanceNativeTransportDocumentsSchema` with the exact economic-debtor filter and pinned point.
- Inventory/detail use owner 03's actual settlement-only results. Core recovery reads original action/key/ledger without resubmission.

The API adapter uses owner 14's actual read, allocation/refund and recovery URLs under `/api/finance/native`. Its context preserves unavailable effects even when create/link/revoke grants are admitted. The internal `admitted` presentation state is used only by the explicitly synthetic local fixture to exercise latent forms; the real API adapter never infers it. Future enablement requires changing the actual server contract after central acceptance. Module/picker binding is not enablement.

The optional second adapter argument binds only real integrated review/full-commit transport. Without it those methods refuse. There is no guessed review URL, raw-record submission or substitute authority.

## Inspected commits and unresolved shared work

The worker read these exact commits with Git, without editing their checkouts:

- Settlement: `5d601bf87e6f5b84104d36dbc8be66c8a57f9ac1`.
- Allocation/refund: `a1c7a9c9ca358fbf2e784a2391b213547e0e7aef`.
- Transport: `c2b97b58c2e65f326490465ae029c55df7eb93eb`.

Parent must resolve these interfaces before integrated compilation/entry verification:

1. Move/re-export owner 03's exact browser-safe reviewed schemas/types through `@nessie/schemas/finance-native-settlement`. This facade imports `FinanceNativeSettlementCommitSchema`, `FinanceNativeSettlementCommit` and `FinanceNativeSettlementReview` there. That shared subpath is absent at this base; the worker did not copy or weaken the private API schema.
2. Register owner 14's existing `@nessie/schemas/finance-native-transport` subpath and normal root dependency/barrel/native-input audit.
3. Reconcile POST `/settlements`: transport 14 parses the raw record while service 03 requires reviewed facts. Bind a genuine authenticated review helper/route and strict full-commit route to `createFinanceNativeSettlementService(CrmProfileDeps)`. Never accept a request-supplied preparation/authority carrier.
4. Reconcile settlement DTOs with `createFinanceNativeSettlementReadService(db)`. Owner 03 returns snapshot/sourceIdentity/filter/pageCoverage, settlement-only coverage, recorded-observation meaning and bankExecution:not_performed. Its detail has the matching snapshot/coverage/evidence fields. Transport 14 currently expects different financial coverage and omits those fields. The UI parses owner 03's truthful shape and refuses the incompatible result. Do not manufacture invoice/payment/refund/dispute completeness for a settlement-only read.
5. Register `financeNativeSettlements` in the central namespace and seven lazy catalogs. All seven owned JSON files are supplied.
6. Register focused unit and local-only browser tasks/catalog entries. No UI suite belongs in CI. Map only trusted service error classes to definitive pre-commit refusals; unknown failures remain uncertain.

## Amounts, parties and history

Money stays decimal text. The UI performs no floating-point arithmetic, conversion or cross-currency total. Cash, issued credit, allocations, refunds, available source and invoice due have separate labels. Credit is not cash. Refund consumes source once and does not reduce invoice due again. Full reversal restores one whole allocation without undoing credit issuance/correction capacity.

The immutable economic debtor stays separate from a third-party payer or reviewed client association. Invoice choice checks original debtor, issuer, ledger and currency. Final reversal review names the exact invoice, full amount and date; there is no partial-reversal amount field.

Current capacity comes from one actual pinned result. Historical reads explicitly request known/effective UTC boundaries and cannot overwrite current history. Fences check team, immutable source/target, watermark, coverage, event/operation lineage and both times. Missing/invalid source, changed target or unsupported history never becomes zero. Empty disputed amount stays null/unknown; zero must be entered explicitly. External-book and unrecorded-dispute completeness remain unclaimed.

## Retained attempts and failure continuation

Raw forms use account/server/organisation/team-scoped browser storage. A ledger journal retains each original parsed command before effects and preserves failed/accepted history. An origin Web Lock for that exact key serializes cooperating tabs. Missing storage/locks or corrupt history refuses effects, without an unsafe fallback. Browser state is never authority.

Mutation/recovery receipts must match original ledger, action, key, result ID and full command-v1 SHA-256 commitment. The browser uses the existing shared canonical JSON encoder on strict parsed intent. Parent should compare it with the real kernel in integrated verification. Commit acceptance and protected response delivery remain distinct.

An unknown response retains the exact attempt and blocks another effect. Check original outcome is read-only. A null receipt is not proof that a concurrent command cannot commit; exact retry preserves key, payload and watermark and requires current effect admission. New edits remain in a separate buffer. Only a trusted definitive pre-commit refusal permits a newly reviewed intent, preserving failed history.

Owner 03/04 refuse attachment-backed settlement/refund recording because durable source retention is absent. The form preserves the selected attachment and explains the limit before effects. It never drops the attachment, substitutes manual evidence, fabricates reviewed facts or uses mock data in production. Choosing a different supported source must be an explicit human action.

## Authored evaluations — unexecuted here

`admin/test/finance-native-settlements.test.ts` covers exact large decimal intent, debtor/payer/review separation, source-key versus operation-key, missing/invalid facts, unknown/zero dispute, watermark pinning, strict full reversal/refund distinctions, response loss/read-only recovery, newer edits, receipt/commitment mismatch, journal corruption/scope and reader boundaries. It also verifies actual transport grants cannot enable effects while context reports unavailable. These package tests were not run here.

The fixture `admin/e2e/finance-native-settlements/index.html` requires development mode, loopback hostname and `VITE_FINANCE_NATIVE_SETTLEMENTS_FIXTURE=1`. Its synthetic records, CRM choices, receipts and admitted presentation state prove no human authority, legal acceptance, source retention or real financial operation. It is never a production fallback.

Parent runs the authored local headless `admin/e2e/finance-native-settlements/run.mjs` after shared-contract/dependency integration. Set that flag, a reserved `NAV_E2E_ADMIN_PORT`, `CHROMIUM_PATH`, and an absolute `FINANCE_NATIVE_SETTLEMENTS_ARTIFACTS_DIR` outside the checkout. It reuses the source-checked Vite lifecycle and writes screenshots plus revision/host/result manifest to a new external directory. It covers 1280/390 widths for inventory, receipt review/detail, allocation, full reversal, refund, historical capacity, credit, empty/read-only/withheld effects, denied/foreign/source failure, response loss, absent-outcome exact retry, conflict and attachment-retention refusal. It was not run here.

Parent must still exercise the actual registered Finance entry points, real canonical pickers, service factories and permission/recovery flows on Maxis. Screenshots and independent visual review are unexecuted. These new pages/states have no previous equivalent at the base; the final PR must state that in Before cells and put actual After images beside them. Do not capture unchanged navigation pages.

## Worker checks and self-review

Permitted Minis checks are bounded TypeScript/TSX parse/transpile diagnostics, JavaScript syntax, exact repository ESLint rules on owned files, locale key/interpolation parity, source/scope inspection and Git whitespace/status. Installed tools are read from the existing development checkout; nothing is installed or built. These checks establish no package typecheck, SQL/database, server, browser, native, visual or end-to-end acceptance. No ChatterBox evidence is claimed.

Self-review corrected recovery hidden behind failed source reads, independent receipt access, concurrent-tab journal overwrite, receipt commitment checks, ambiguous reversal destination, nested row-action navigation, coverage inflation and permission-grant/effect-admission confusion. Remaining integration and verification limits are explicit above. No central acceptance box is checked.

Final bounded checks on Minis (Node 24.22.1, TypeScript 5.9.3): all 22 owned TypeScript/TSX files passed isolated parse/transpile diagnostics; the browser runner passed node --check; all 23 owned TypeScript/TSX/MJS files passed the unchanged repository ESLint rules with no warnings; all seven catalogs matched 101 keys and interpolation parameters. The staged ownership audit found only the 32 assigned files. Git whitespace checking passed after removing one trailing space. Full package typecheck and pnpm lint:translations remain unexecuted pending parent shared wiring.
