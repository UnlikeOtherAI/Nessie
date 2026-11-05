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

## Round 6 and final verification

Round 6 reviewed `b311590ae008efdaf125c6eaa33ef6b52cec6ace` and closed its
repairs at `5520abe62602b62be565e664db62ac9f3994d2d3`. The final wireframe
source is `d0d66f8e03b834b701d9190371beb889b53680c8`; the later commit changes
only the verifier's visible-summary selector. Five final follow-ons were
repaired: linked re-review preserves evidence, the agent's current queue
excludes completed records, supplier summaries retain Paid, refund text names
historical payments, and rent editing retains Reserve bank. A manual browser
check also caught overlapping duplicate/separate rows; combined visibility
conditions now preserve both predicates.

The sole reviewer inspected 18 final desktop/phone images and reported no
remaining P1/P2 issue in the reviewed prototype journeys. Six rounds were used;
there was no seventh review. This is the interface-review checkpoint requested
by the user, and does not authorize starting the production implementation.

| Check | Environment, revision and result |
| --- | --- |
| Full route/render/edge sweep | Maxis, headless Chrome at 1280×900 and 390×844, `85e462fc8788922b96b616c36d6cbecb5b3460b2`: all 1,094 routes inspected, 9,292 navigation/overlay actions, zero route/edge/geometry/image failures |
| Final visibly changed routes | Maxis, final source `d0d66f8e03`: six routes, 114 actions, zero findings; both legacy invoice/access journeys also passed |
| Continuous journeys | Maxis, final source: 76 cases passed, errors `[]`; includes upload recovery, scan order, review/link retention, duplicate/category decisions, invoice variants, actual cash/credit/refund, archive/rent edit, agents and team/access boundaries |
| WF schema and static build | Unmodified CLI `47aaeeec9a75afc6ad57d1d93aef6c2f9f9882bf`; final source validated with zero errors/warnings and built successfully |
| Translation lint | Maxis: passed for en-GB, en-US, cs, de, fr, it and es; no production translation catalogue changed |
| Manual browser | Minis in-app browser, final source: opened Finance below Clients, reviewed the OfficeLab original/fields, marked Ready, returned through Receipts and observed the retained Ready/category result and one email-copy row |
| Safari delivery | Mac dictator: requested the final Receipts URL through its localhost connection, HTTP 200 and running Safari process confirmed |

The full run's route and edge checks passed, but its two older invoice
assertions matched hidden variants as well as the visible summary. Their raw
failures are retained in the evidence. The selector was corrected and both
journeys passed in the final focused run. Earlier candidate failures and
live-source rebuild races were superseded by committed, immutable snapshots;
none is represented as a successful run.

The last UI change affects only Receipts, filtered receipts and Needs review,
at both viewports. Their final focused checks supplement the preceding full
run. The source comparison strips generated IDs and confirms the other rendered
page definitions are unchanged; this is not a claim of a second full sweep at
the final SHA.

Current evidence is in [evidence/journey-audit](evidence/journey-audit/README.md).
It covers 620 visibly changed route states and 128 additional retained outcomes.
Unchanged screens visited during journeys are not included as screenshot
evidence. No production, database, native-app, OCR-provider or accounting-provider
test was run for this documentation/prototype change.

The immutable final preview and its source snapshot live on Maxis outside the
checkout at `D:\BuildArtifacts\Nessie\finance-journey-audit-20261105`; port 6427
serves it. Its local Mac address is `http://127.0.0.1:6427/web/receipts.html`.
Authoring notes are archived there as `authoring-notes.zip`. The authoring
worktree remains available for the pending user design review; the read-only
review worktree can be removed. Pre-existing primary checkouts were not reset,
switched or pulled.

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
