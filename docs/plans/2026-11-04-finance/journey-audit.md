# Finance journey audit — 5 November 2026

Scope: finish the WF prototype journeys before production implementation. The
user confirmed this scope on 5 November and requested one Sol adversarial
reviewer, with no more than six review/fix rounds. The same reviewer handles
source and visual review. This audit never treats a prototype route, simulated
upload, or mock approval as a working financial service.

## Product benchmark

The benchmark uses Receipts in Order at
`8ab43b823902270d9e891396360b607b0309c3e1` and ezBookkeeping at
`ec335702d633074e8963a9a7e81123c910d73992`.

| Job | Reference inspected | Finance design expectation |
| --- | --- | --- |
| Acquire evidence | RIO `docs/public/tutorials/upload-documents.md`, `Admin/src/context/UploadContext.tsx` | Per-file acceptance, retained successful siblings, recoverable rejected/interrupted files, accepted/rejected email intake |
| Scan and extract | RIO `Admin/src/pages/ReceiptReviewPage.tsx` | Ordered captured pages, replacement of one page, delayed processing and original-document retry |
| Review and categorise | RIO `docs/public/tutorials/review-documents.md` | Compare original and fields, correct flags, resolve duplicates, explicitly mark Ready |
| Inspect evidence | RIO `Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx`; ez `src/views/mobile/transactions/EditPage.vue` | Exact original, download through the shared attachment viewer, attach/select/unlink without deleting evidence |
| Bookkeep | ez `src/views/desktop/accounts/ListPage.vue`, account edit dialogs | Parent/child entry points, currency-safe balances and child-only transactions |
| Find and review entries | ez `src/views/mobile/transactions/AmountFilterPage.vue`, desktop import check-data table | Amount/currency filters, scoped drill-down and every affected row visible before batch approval |

Existing Nessie owns identity, teams, clients, provider connections and ordinary
agent conversations. Export requests remain agent tasks. Separate upstream
passwords, subscriptions, identity stores and export catalogues are not copied.
The 25 MB upload limit shown in the mock is a proposed interface limit; production
must obtain supported types and limits from its actual upload capability.

## Round 1

Reviewer source: `a7a752b53210534275fd052b6c9852f9fd37090a`. The reviewer checked
all twelve workflow families and 48 retained screenshot states. It found ten P1
groups and nine P2 groups, including benchmark-derived gaps. Candidate repairs
were checked in subsequent rounds; the lists below describe the resulting
design changes, rather than production capabilities.

- Preserve team/access boundaries through Clients, ordinary navigation and
  recovery; preserve view-only origin through original viewing and agent help.
- Preserve invoice lines/tax through issue, PDF and send, and retain the actual
  remaining line after deletion.
- Preserve failed-file identity through retry, manual entry and replacement;
  keep successful siblings. Add scan-page and upload/intake recovery states.
- Correct wrong-object split, category, supplier, precision, template, duplicate,
  credit-note original and conflict links.
- Correct reconciled expenses through a linked dated expense correction.
- Carry the requested task, exact selection, chosen agent and read access into
  contextual proposals; add reviewed external-delivery recovery.
- List all affected import, transaction and supplier-merge records before
  approval; give import corrections their own changed preview/counts.
- Distinguish existing-payment allocation from a new movement; retain an £800
  receipt while applying £750 and leaving £50 unallocated; expose paid-invoice
  credit/refund journeys.
- Add evidence attachment, subaccount and amount/currency/day/tag lookup paths.

`verify-journeys.cjs` exercises continuous record-specific journeys. The existing
`verify-prototype.cjs` still owns route coverage and render geometry. Both run
locally on Maxis; neither is a CI suite or a backend/production acceptance test.

## Rounds 2–5

| Round | Reviewed source | Findings and repairs |
| --- | --- | --- |
| 2 | `49e1b510e79aac368e7392e1f6eb9bf9b76e49c9` | Fourteen groups: retained invoice line/tax, import exclusion, read-only navigation, agent Back/context, travel drill-down, EUR conflict, actual cash overpayment, encrypted source provenance, scan page ordering, credit review, Retail setup, calendar scope, minor-unit precision and tag results |
| 3 | `359b812f4f0e74b19bad1fbe07952393c7f7fa5c` | Seven groups: reopen the exact invoice variant, return PDF to its originating lifecycle, avoid reattaching evidence on Back, retain actual £800 receipt/refund basis, correct KWD fixture, list every tag result, gate the new Retail account until creation |
| 4 | `aa0ca7ddcb24f478e6991272c4a4af3e6aad02bb` | Three groups: Back must preserve invoice lifecycle, hide unlinked evidence, wrap selected context and failed-file provenance on phones |
| 5 | `fd2804192f9c9dc2cccb41696b38f370904a1b3a` | Four groups: retain completed supplier payment, prevent repeated full credit/refund, retain archive/restore and rent replacement, retain receipt Ready/category/link/duplicate decisions through ordinary lists and history |

The same Sol reviewer checked the source and current rendered images in each
round. Round 5 confirmed the Round 4 repairs; its four remaining groups were
then addressed with explicit sample-state transitions. Financial approval
screens name the records and amounts before the action. Completed invoice
credits/refunds expose their linked history and hide the completed action.

## Competitive journey coverage

The design combines RIO's document lifecycle with ezBookkeeping's ledger
workflows, while keeping their records separate. The main receipt journey is
capture/upload/email → retained original → processing → review fields and
category → resolve duplicate/conflict → Ready → select or create a transaction.
Failed, locked, invalid, interrupted and partially accepted uploads have
document-specific recovery; scan order and replacement retain their source.

Bookkeeping covers currency-preserving account and child-account entries,
transfers/fees, splits, reconciliation/corrections, import previews and recovery,
schedules, filters and report drill-downs. Business workflows add supplier
obligations, customer invoice lines/tax, issue/send, payment allocation,
overpayment, credits and refunds. Existing Clients, Apps and agent conversations
remain their owning surfaces. Agent proposals retain the selected records,
actor, team, permissions and explicit external-delivery approval.

This is a competitive interface proposal, not a completed accounting product.
Production still needs the real document-processing engine, persistence,
authorization and UOA flag integration, typed agent tools, money calculations,
provider verification and seven-language UI. Those begin after user review.
