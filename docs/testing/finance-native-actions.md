# Native invoice and credit review actions

This tranche implements the source-review forms and original-outcome recovery for native invoice and credit actions. New legal issue and exact effect retry remain unavailable. It adds no grant, legal customer-availability assertion, financial record, payment, message, public share or Xero dependency.

## Home and doorways

Native Finance at /finance/live is the owning home. Owner 13 places FinanceNativeIssueAction in the existing saved-draft action slot, and FinanceNativeCreditAction in the original invoice's action slot supplied by owner 10. Both open the shared Dialog, with its Back, Escape, focus, portal and fixed-footer behavior. This worker does not edit FinancePage, the draft editor, central routes, navigation, shared catalogs or package/Turbo wiring.

Exports from admin/src/components/features/finance/native-actions/index.tsx:

- FinanceNativeIssueAction({ ledgerId, draftId, gateway?, beforeOpen?, onRecorded?, onConfigureIssuer? }).
- FinanceNativeCreditAction({ ledgerId, invoiceId, gateway?, beforeOpen?, onRecorded?, onConfigureIssuer? }).
- NativeActionProps and FinanceNativeActionGateway types.

beforeOpen must flush the owning editor's local words and refuse if its saved source cannot be reviewed. The modal says which saved draft revision is being reviewed; unsaved words are not substituted into the native command. onRecorded receives only the exact recovered receipt's resultId; the parent uses useOpenRoute to open the existing document route. onConfigureIssuer opens the owning issuer route after the local form is safely retained. The component remounts on current viewer/session/team identity changes.

## Facts and review

Inputs stay raw strings. The actual FinanceNativeInvoiceCommitSchema and FinanceNativeCreditCommitSchema validate the complete command without float conversion, hidden rounding, date normalization, line omission or generated authority. Required yes/no answers start unanswered. Blank optional facts remain null, and missing issuer profile facts remain missing.

Issuer-owned dated commercial facts are read from the canonical issuer state and displayed without policy identifiers or evidence UUID entry boxes. The form does not turn an identifier into a Czech responsibility/signature record or a valid UK tax-point policy. Invoice supply, recipient, tax, agreement, planned availability and retention questions preserve unsupported selections so the service can refuse them. Credit review keeps the original economic debtor, separate payer and current issuer distinct, and requires explicit original-line selection, raw net reduction and quantity, reason, dates and correction watermark. Current CRM names never replace historical commercial facts.

The source-only invoice preview is its actual saved accepted calculation. Credit review shows only the entered net reductions and quantities: prospective tax, total, historical-prefix capacity and tax recognition are explicitly unassessed. It does not reuse the original invoice's total as a proposed credit total. Planned availability, issuer download and recovered committed receipt never establish customer availability or transmission.

## Actual service adaptation

The base is 37660de36560fa645cba1f03c2a42e2455a7389d. Later service source was inspected with git show, without integrating or writing another ownership area:

- Invoice source preparation: d47e5ba1803c813cf3dac590053641418190b5f4, with verification-record correction 77f2ab8bd7a07c3b65ae8f0c212dc19df753fe65.
- Credit original/history read and kernel preparation: 74d0422e4cd6a28b882e10fef9e5fe492a9c206b.
- Authenticated transport: c2b97b58c2e65f326490465ae029c55df7eb93eb.

FinanceNativeActionGateway is an injected boundary, not an alternative API. load(kind, ledgerId, targetId) and review({ kind, command }) must return the strict owned context/review DTOs in facades/finance-native-actions/contracts.ts. No default, guessed route, mock or authority flag is provided in product code.

For invoice review, call prepareFinanceNativeInvoice(db, actor, exactCommand, runtime), or createFinanceNativeIssueService(crm).prepare. Preserve its entire reviewed_saved_intent result as preparation. Project command, inputHash and calculation unchanged into the invoice envelope, with issueReadiness: unavailable. NativeInvoiceSourcePreparationSchema mirrors that exact returned service contract. Its countryEvaluation is requires_native_operation, and its customerAvailability is not_evidenced. It returns no accepted country-rule result; the adapter must not create one.

For credit source reads, call readFinanceNativeCreditReview(db, actor, { ledgerId, originalInvoiceId }, runtime). Preserve its exact result as originalReview in the credit envelope. The wrapper command is the exact schema-validated proposed command; inputHash must be computed on the server by financeNativeInputCommitment('credit.issue', command). This hash is a commitment, never authority. calculation is null, and issueReadiness remains unavailable. The returned priorCredits are cumulative issued components independent of allocation/refund. The UI context's remainingLines must be an exact same-prefix projection of original components minus those cumulative credits, calculated with exact money on the server; no floating point, balance-active-credit proxy or missing-history zero is permitted. prepareFinanceNativeCredit requires the actual kernel transaction and cannot be called from a browser review callback with a fabricated operation context.

Parent load adapters still need authenticated current-source seams:

- Invoice: selected-team issuer state, exact saved FinanceDraftRecord, its canonical event contentHash as draftHash, and an actual bounded selectable invoice-series inventory. lastSavedReceipt.inputHash is not the draft content hash.
- Credit: the same issuer/series setup, original immutable FinanceNativeDocument from the canonical document reader, and readFinanceNativeCreditReview's exact correction watermark and cumulative capacity. Match the same original content, economic debtor and historical prefix across these reads.

API14 currently registers no review/preparation route and no issuer-series inventory. Root must add those real current-authority/protected-output routes before constructing load/review adapters; absent seams remain unavailable. No caller may pad an absent series list, fabricate a hash, synthesize accepted rules or treat a policy pair as legal admission.

createFinanceNativeActionGateway(api, readers), exported from facades/finance-native-actions/gateway.ts, binds only the actual read-only GET /api/finance/native/operations/:key?ledgerId&action route through FinanceNativeRecoveryQuerySchema and FinanceNativeRecoveredOperationSchema. API14 responses are already unwrapped by ApiClient. Root supplies the mandatory load/review readers. Optional issueInvoice/issueCredit function slots in the interface are reserved for later canonical integration and are never invoked by this revision.

Both current new issue services refuse. The UI's canSubmit is deliberately false and no Issue button is rendered, regardless of source review or injected function existence. A future change needs the actual one-identity preparation, frozen artifact, qualifying availability/finalization and protected-output contract from owners 07/08/14 before it can alter this boundary. No prepared financial record is labelled issued here.

## Durable intent and recovery

The existing useDraft primitive retains raw form intent under the admitted API origin, person, organisation and selected team. There is no server identity/profile mirror and no global project filter. Strict revival checks the target, ledger, action, exact command and any accepted receipt. Corrupt stored intent blocks recovery/effects without deleting it.

A separate finance-native-operation journal retains exact attempts independently of editable-form autosave. All journal updates serialize across cooperating browser tabs through navigator.locks, verify storage readback, reject competing active commands, append completed history, and reject reactivation of retired keys. A browser without that primitive or working local storage refuses the write. There is no weaker fallback. These are client presentation/recovery fences, never server authority.

This source-only revision creates no new financial attempt. For an already retained original attempt, Check original outcome uses the read-only canonical recovery route. It matches ledger, action, original key and full inputHash before retaining the receipt. Source read loss does not add a new source-view prerequisite to the recovery path; the recovery service still enforces its original current view authority. Null readback establishes no failure and admits no new key or effect retry. Response errors, unknown outcomes and failed history remain preserved. Accepted receipt storage changes only that attempt; newer local fields survive. Hidden, covered, retired or expired requests cannot publish late output.

## Parent wiring and checks

Add financeNativeActions to admin/src/i18n/namespaces.ts, and import/map financeNativeActions.json in each locale catalog.ts. All seven owned files exist under en-GB, en-US, cs, de, fr, it and es. Central locale registration is intentionally outside this worker. Root must run pnpm lint:translations after wiring; per-file source parity is not that gate.

Suggested focused tasks for the parent, through Turbo with DATABASE_URL and TZ=UTC exported:

- test:finance-native-actions on @nessie/admin: finance-native-actions.test.ts and finance-native-actions-journal.test.ts.
- test:ui:finance-native-actions on @nessie/admin, local-only: finance-native-actions-ui.test.tsx and its mounted fixture.
- test:e2e:finance-native-actions on @nessie/admin, local-only: node --import tsx e2e/finance-native-actions/run.mjs.

Register these only in the appropriate package/Turbo/focused catalog seams. Rendering/browser suites never enter CI. The ordinary admin unit selector must continue to exclude the mounted UI fixture transitively.

Start the admin dev server with `VITE_FINANCE_NATIVE_ACTIONS_FIXTURE=1`. Set
`FINANCE_NATIVE_ACTIONS_FIXTURE_URL` to its loopback URL followed by
`/e2e/finance-native-actions/index.html`. The standalone fixture mounts the
real review controls inside the production navigation providers with a
synthetic selected team and source gateway. Its entry requires the flag,
development mode and loopback. The ordinary admin bundle has no fixture entry.

Set `FINANCE_NATIVE_ACTIONS_SHOTS_DIR` to an absolute directory outside all
checkouts and run `pnpm --filter @nessie/admin test:e2e:finance-native-actions`.
The headless Chromium runner covers invoice and credit at 1280 and 390 px,
including first-time review, GB and CZ source review, read refusal, mismatched
review and exact receipt recovery. The fixture marks its records and outcomes
as synthetic and has no writer that accepts effects.

The parent must additionally click the actual saved-draft and invoice action slots through /finance/live, verify exact source/recovery behavior with the integrated services, and inspect all changed dialog states at desktop/mobile widths. Capture actual base/final before-and-after pairs for the visibly changed entry screens and dialog states only, with no repository screenshots. For a new state, say there was no prior equivalent. Independent image review remains parent-owned because this worker was forbidden to delegate or run browser/native work.

## Worker verification record

All authored model, journal, mounted UI and browser suites are UNEXECUTED here. No install, build, Turbo, generate, database, server, browser, native or SSH job ran. Parent owns reserved Maxis verification, including compilation and the actual supported user flows. The exact revision/host/flow/outcome must be recorded there; this guide claims no rendered-flow or legal acceptance.

The worker performs bounded syntax parsing, exact-config scoped ESLint, source/interface review, owned locale key/interpolation parity and git whitespace checks only on Minis. The worktree has no node_modules; source QA loads the already installed tools read-only from the existing primary checkout without installing, linking or writing there. Unified exec failed with Windows access denied, so read-only Git and bounded QA use node child_process. GH CLI authentication is absent in that process; Git's configured SSH remote is used for the required scoped push. Final commit/upstream/remote/status evidence is reported to the coordinator.

Source self-review checked that there is no POST/effect dispatch, country-result invention, prepared-as-issued wording, checked-box authority, local tax-point/responsibility evidence ID entry, payer/debtor transfer, unscoped storage, raw server cause display, source-view recovery dependency, lost receipt replacement, central ownership edit or native build. Legal lifecycle, review transport, exact series/context discovery, same-prefix credit projection and real browser acceptance remain unresolved parent integration work.

Bounded final source results on Minis: TypeScript 5.9.3 parsed all 16 owned TS/TSX files with no syntax diagnostics; scoped ESLint used the unmodified repository rules with imports resolved read-only from the existing installation and reported zero errors or warnings. The browser runner passed node --check. All seven owned catalogs have the same 164 leaf keys and interpolation variables, with no missing, empty or extra values. These are source checks only, not package typecheck, translation-lint registration, test execution or rendered-flow acceptance.

Actual pure execution exposed object insertion-order comparison in the attempt journal.
The journal now validates incoming attempts and compares canonical JSON values, keeping
array order and all commitment fields while preserving monotone receipts and history.
