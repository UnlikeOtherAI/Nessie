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
are being verified before round 2; they are not declared complete by this log.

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
