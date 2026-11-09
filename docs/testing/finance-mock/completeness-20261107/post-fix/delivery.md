# Post-fix Finance delivery

Status: implementation and local rendered acceptance complete under
[the integrated receipt matrix](implementation/12-integration-acceptance.md).
[Delivery PR #1652](https://github.com/UnlikeOtherAI/Nessie/pull/1652) records
the required checks and merge state. No statutory-readiness approval is claimed.
The four post-fix reviews inspected
`9d63a5afad76c23fcf645a61e331caa6f3c193d0`; their reports/probes are integrated.
A passing characterization probe reproduces its observations, including defects;
it is not a product acceptance pass.

This table groups overlaps by the financial contract that needs repair. It does
not add every country/report label as an independent bug. Historical C/L IDs in
the [original ledger](../delivery.md) retain their own evidence and limits.

| Contract | Review IDs | Owner and current disposition |
| --- | --- | --- |
| Distinct receipt rows/search by record identity | PF01-001 | Implemented and verified through ordinary manual entry and exact-reference search at 1280/390: [source, tests and matching evidence](../implementation/shared-finishing.md). |
| Exact fractional receipt line arithmetic | PF01-002 | Integrated; 265 combined units and ordinary desktop/phone line/Ready/readback acceptance pass. [Source, matching base evidence and limits](implementation/03-receipt-integrity.md). |
| Retained alternate originals and truthful duplicate comparison | PF01-004 | Integrated; exact source selection, replacement, duplicate decisions, alternate viewing and byte-checked downloads pass at both widths. [Evidence and limits](implementation/03-receipt-integrity.md). |
| Paired transfer mutation integrity through every doorway | PF02-01 | Integrated; canonical paired mutation/retirement and ordinary desktop/phone report entry, rejection and recovery pass. [Evidence and limits](implementation/02-ledger-integrity-recovery.md). |
| Anchored statement continuity and older unmatched entries | PF02-02, CZ-PF-01, UK-07 | Integrated; retained-close anchors, older unmatched IDs, backdated-write refusal and explicit chronological repair pass. [Evidence and limits](implementation/02-ledger-integrity-recovery.md). |
| Fresh retained invoices after issuing earlier invoices | PF02-03 | Integrated; two independent issued documents, scoped editors/previews and ordinary desktop/phone reopen pass. [Evidence](implementation/01-invoice-identity-recovery.md). |
| Unique issued document references | UK-01 subset | Integrated; Save/Issue admission and recoverable clash correction pass without overwriting another invoice. [Evidence](implementation/01-invoice-identity-recovery.md). |
| Partial credit doorway after payment | PF02-04 | Integrated; amount/reason, invalid input, review/Edit/commit and paid-seed doorway pass at both widths. Separate numbered corrective documents are accepted in [the document receipt](implementation/05-credit-documents.md). [Evidence](implementation/01-invoice-identity-recovery.md). |
| Configured income categories reach ordinary forms and validation | PF02-05 | Integrated and verified at 1280/390 through category creation/rename, ordinary forms and rejected input. [Evidence](implementation/04-configuration-recovery.md). |
| Account renames preserve schedule ownership | PF02-06 | Integrated; account rename and missed-occurrence posting pass at both widths with stable account/category IDs. [Evidence](implementation/04-configuration-recovery.md). |
| Dated rate entry can repair supported report-currency pairs | CZ-PF-06 | Integrated; exact dated pair save/reopen/Cancel and report conversion pass at both widths. [Evidence and limits](implementation/04-configuration-recovery.md). |
| Financial-year metadata supports an explicit start day | UK-06 | Integrated; invalid annual day, saved 6 April start, Back discard and manual dates pass at both widths. No country tax-year policy is inferred. [Evidence](implementation/04-configuration-recovery.md). |
| Document parties, supply/tax dates, rates and reviewed domestic-currency tax evidence | UK-01 remainder, UK-03, CZ-PF-02/03 | Integrated; explicit rates, party/date review, exact dated domestic-tax evidence, preview/issue and receipt Save/Ready/Cancel pass at both widths. [Evidence and limits](implementation/06-tax-documents.md). Currency never chooses tax policy. Per-line corrective allocations and independent document review are accepted in [the credit-line receipt](implementation/07-credit-lines.md); this is not VAT eligibility or statutory approval. |
| Inspectable numbered corrective-document records | UK-02, CZ-PF-04 | Numbered immutable credit documents, original snapshots, signed total/reviewed net/tax differences, evidence link and successive-credit doorways pass at both widths. [Evidence](implementation/05-credit-documents.md). Document review and per-line allocations are accepted in [the credit-line receipt](implementation/07-credit-lines.md), and joined export in [the handoff receipt](implementation/08-accountant-handoff.md); this is not statutory approval. |
| Joined accountant handoff and credit-note export meaning | PF01-003, PF02-07, UK-04, CZ-PF-05 | Integrated and accepted through reviewed credits and byte-checked JSON/CSV downloads in [the joined handoff receipt](implementation/08-accountant-handoff.md). Supplier-obligation/account closure, stale unlink joins and signed preview readback are covered by [the final contract receipt](implementation/10-final-review-contracts.md). |
| Correction interpretation in cash reports | UK-05 | The correction commits separately and leaves the purchase immutable. Cash-basis income/spending deliberately excludes adjustments while balance/activity includes them. Keep that boundary visible in existing Help/readback and preserve the correction relationship in the joined handoff; no accrual/tax-report claim. |

The receipt-integrity tranche also verifies Group 05's source observation about
explicit Cancel on `upload_invalid` clearing the wrong file-draft owner. It must
be reproduced before closure; Choose files again/Escape remain nondiscarding
Back. The separately reported duplicate upload-summary suspicion was withdrawn
after current base screenshots showed coherent picker/per-file readback. No
shared MockFields upload-summary change is authorized by that observation.

## Shared presentation work

Root owns shared EmptyState rendering and no-match recovery, stable receipt list
identity and the card-payment review/result readback. The latter currently
combines a three-column authored table with two-key projected rows and retains
fixed payment prose. It must read the existing reviewed/committed transfer
identity and match its table/fact structure; no new balance store is needed.
These shared repairs are implemented with 256 focused unit cases passing;
current rendered acceptance remains pending in [shared finishing](../implementation/shared-finishing.md).

Sixteen isolated page-family tranches cover all 495 financial pages. They own
remaining family composition and current rendered evidence, not a replacement
financial authority or another report-only audit. Findings shared across those
families stay with the shared/domain owner above. Final integrated flow checks,
actual-base/final changed-state pairs and the single green PR remain root-owned.
The provider usage limit stopped those delegated runs and all four new integrity
tranches before final handoff. Preserve pushed partial branches and dirty/clean
worktrees; their incomplete verification is unclaimed. Root is continuing the
authorized work without switching models or restarting failed delegates.
Root has now recovered all sixteen page-family heads and the pushed receipt
integrity work. The combined page source passes 336 units and strict UI types;
its remaining rendered acceptance and preserved uncommitted domain work are
tracked in [page-family recovery](../implementation/integration-page-finishing-recovery.md).

## Verification boundaries

The root focused gate passed 254 unit cases, with no database coverage. Earlier
integrated receipts include home/Retail 82, cash 30 flows/60 captures, filters 82,
reports 52, chrome 102, supplier 50 and agents/exports 84 with ten byte-verified
downloads at the revisions in their integration checkpoints. These are scoped
receipts, not a pass for later changes. Fixture cancellation/settling changes
still need their current combined replay. Pending worker checks are unclaimed.

No financial API/backend/provider, OCR, live inference, durable accounting store,
live SSO or native acceptance was added. Broader accrual/general-ledger reports,
filing services and statutory accounts are not silently inferred from benchmark
menus. New frontend document decisions and handoff fields must be explicit,
reviewable and translated as Nessie controls in all seven languages.

## Current integrated checkpoint

The [current acceptance checkpoint](implementation/12-integration-acceptance.md) records
391 focused units, the latest completed families and remaining rendered replays.
Historical verification statements above apply to their recorded revisions, not
to later source changes or statutory readiness.
