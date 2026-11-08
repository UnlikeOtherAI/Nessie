# Scan and document recovery finishing

Group 06 owns 30 authored financial addresses. This change finishes the capture
list, recovery forms, saved facts, damaged-source sentence and five short tasks.
It uses the existing Finance projection, DataTable, KeyValueList, fields and
Dialog. Financial reducers, sources, receipt identities and cash calculations
are unchanged.

## Checkout and integration

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-5df78e97` on Maxis.
- Branch: `t3/finance-scan-recovery-pages`.
- Confirmed clean initial HEAD and required base:
  `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Only this checkout was edited. No checkout creation, PR, merge, watch,
  subdelegation, ChatterBox registration or other worker's files.
- Read AGENTS, README, UI-design/Unslop, navigation/overlays/native-shell,
  Finance/testing/focused gates, group 06's original layout and code-round-2
  reports, and receipt/intake/compact/shared-control integration contracts.
- Comparison: ordinary Contacts composes PageBody, DataTable and sibling
  PageFooter; CRM fields use a responsive grid. Dialog owns focus, Back and its
  fixed footer. This bounded capture list needs neither search nor pagination.

The new `scan-recovery-presentation.ts` owns composition only. It runs after
the existing domain projections, reads typed receipt values and capture drafts,
and retains existing action IDs and commands. Authored cleanup still runs only
inside `financeInventory`, before domain projection; saved customer prose is
never passed through cleanup again.

Exact shared hunks for the coordinator:

| File | Necessary change |
| --- | --- |
| `finance-record-presentation.ts` | Import the family projection; apply it to the final projected screen. Preserve all earlier projection ordering. |
| `FinanceTable.tsx` | Optional node-cell callback for explicitly declared action columns; translated fact values; optional stable row-key property. Existing text tables retain their behavior. |
| `MockNodes.tsx` | Supply its existing MockNodes callback to FinanceTable. No new renderer or control dispatcher. |
| `finance-task-routes.ts` | Add only `damaged_replace`, `locked_replace`, `locked_transaction`, `scan_denied`, `scan_retake` as L06 Dialogs; remove only those IDs from the L06 page list. |
| Seven `finance.json` catalogues | Add only `scanRecovery`, including matching interpolation for the current source sentence. |

New tests and runners are owned by this family. Keep these hunks when combining
parallel changes; no reducer, generated inventory, source JSON, other family
route entry or historical audit needs replacement.

## Historical findings and overlap

| ID | Current disposition |
| --- | --- |
| L06-001 | Already repaired at the required base: authored SVG cleanup removes the announcement before domain projection. Real source viewing still uses canonical bytes and honestly unavailable pages. No image-byte edit in this branch. |
| L06-002 | Shared buttons and wrapping FormActions already repaired at base. This branch retains them, including table-cell actions and Dialog footers. |
| L06-003 | Finished here: all 19 existing recovery fields stay on their three substantial pages, in the shared responsive grid; locked review status precedes comparison. Existing validation and commits remain authoritative. |
| L06-004 | Finished here: five short tasks use the shared Dialog. File Cancel is the existing draft-abandonment command; Keep unchanged is the chooser dismissal; Capture replacement remains a workflow action. |
| L06-005 | Finished here: one shared DataTable composition for one-page, two-page and reordered captures. Page actions stay with the item-detail identity; original command IDs remain intact. No decorative disclosure or pager. |
| L06-006 | Finished here: one translated sentence reads the canonical damaged filename and retains the historical-source explanation. Picked locked originals also reopen with their actual filename and manual-review doorway, instead of the fixed unlocked filename and extraction claim. |
| L06-007 | Already repaired at base by shared header icon/identity metadata. This branch adds no title bar or Help renderer. |

C06-001–005 and C06-007 were historical functional findings, not reasons to
duplicate receipt stores or redo accepted foundations. Current receipt fields,
commit/status resolution, file bytes, accepted capture identity and normal
Ready receipt actions already have their owning implementations. C06-006's
financial correction belongs to the integrated ledger/cash owners. This branch
preserves its chooser doorways without making a new monetary calculation.

## Page dispositions and doorways

Evidence names below refer to matching `before/<name>-<width>-<segment>.png`
and `after/<name>-<width>-<segment>.png`, at 1280 and 390 pixels. The manifests
record actual rendered addresses, state text and scroll segments. Screenshots
are external; no image is committed.

| Assigned page | Disposition and owning doorway | Changed-state evidence name |
| --- | --- | --- |
| `damaged_manual` | Changed: substantial paper-entry page, reached from Receipts → PD-493 → Enter details manually; shared fields and inline errors. | `damaged_manual`, `damaged_manual-validation`, `damaged_manual-corrected` |
| `damaged_original` | Already conforming: source inspection shows the canonical filename, unavailable-byte recovery and return. No invented original/download. Failed receipt's retained-original doorway. | Current DOM/source inspection only; no changed screenshot. |
| `damaged_processing` | Changed: Retry processing or ordinary reopening after replacement; current filename and retained history read as a sentence. Existing outcome/manual/replace choices stay available. | `damaged-retry`, `damaged_replace-processing` |
| `damaged_ready` | Changed: committed receipt facts and existing edit/return actions after Mark ready. | `damaged_manual-ready` |
| `damaged_replace` | Changed: Failed receipt → Replace original; single-file Dialog with associated errors and reachable Cancel/replace footer. | `damaged_replace`, `damaged_replace-empty`, `damaged_replace-invalid`, `damaged_replace-selected`, `damaged_replace-short` |
| `damaged_review` | Changed: retry outcome or ordinary Needs review reopening; committed facts and existing correct/ready actions. A cold failed record resolves to the failed receipt. | `damaged-review-outcome`, `damaged_manual-review` |
| `damaged_saved` | Changed: retained authored saved-result address now uses readable canonical facts. Current Save uses the existing shared `receipt_saved` task, preserving its existing continuation. | `damaged_saved` |
| `locked_manual` | Changed: RR-023's ordinary manual-entry home remains a page, with shared grid and errors; unlocked replacement doorway retained. | `locked_manual`, `locked_manual-validation`, `locked_manual-corrected` |
| `locked_manual_ready` | Changed: committed facts after paper review, with explicit encrypted-original explanation and replacement doorway. | `locked_manual-ready` |
| `locked_manual_review` | Changed: ordinary RR-023 reopening after Save; canonical facts and explicit paper confirmation. Cold failed entry resolves to manual input. | `locked_manual-review` |
| `locked_processing` | Changed for picked originals: ordinary RR-023 reopening after replacement shows the canonical filename/history and manual-review action. The retained authored extraction outcome stays available for its original finite source. | `locked_replace-processing` |
| `locked_ready` | Changed: committed facts after the retained extracted-review outcome; existing edit/source actions. | `locked-extracted-ready` |
| `locked_ready_source` | Already conforming: shared canonical original viewer and honest missing-byte recovery; Ready → View original. | Current DOM/source inspection only. |
| `locked_replace` | Changed: RR-023 → Upload unlocked original; single-file Dialog and associated errors. | `locked_replace`, `locked_replace-empty`, `locked_replace-invalid`, `locked_replace-selected`, `locked_replace-short` |
| `locked_review` | Changed: retained processing outcome → extracted review; shared grid, status first, comparison and inline errors. Picked bytes correctly lead to manual review instead of claiming extraction. | `locked-extracted-review`, `locked-extracted-validation` |
| `locked_source` | Already conforming: Compare original uses shared source inspection, correct return and unavailable-byte behavior. | Current DOM/source inspection only. |
| `locked_transaction` | Changed: statement's Correct a reconciled entry → short shared Dialog; Keep unchanged, reopen and later correction remain distinct. | `locked-entry-choice`, `locked_transaction` |
| `scan` | Already conforming: Add receipts → Scan receipt; bounded capture surface, instructions, shared capture/photo actions and Help. | Current DOM/source inspection only. |
| `scan_check` | Already conforming: Capture → check; cleaned image, readable full content and wrapping retake/add/use controls. | Current DOM/source inspection only. |
| `scan_denied` | Changed: retained camera-failure address uses a short Dialog over scan. Back and photo recovery remain distinct. No state selector or simulated camera denial added. | `scan_denied`, `camera-unavailable` |
| `scan_one_page` | Changed: captured list → Remove page 2; same bounded record shape and explicit commit/restore controls. | `scan_one_page`, `capture-one-page` |
| `scan_pages` | Changed: check → Add another page/review pages; shared table with page actions attached to the affected record. | `scan_pages`, `capture-pages` |
| `scan_reordered` | Changed: Move page 2 before page 1; same record shape, explicit positions and restore/use actions. | `scan_reordered`, `capture-order` |
| `scan_reordered_processing` | Already conforming retained authored status page; ordinary acceptance uses canonical `receipt_processing`. Existing Check outcome leads to the normal receipt editor. | Current DOM/source inspection only. |
| `scan_reordered_review` | Already conforming alias to the current canonical receipt home; ordinary editor/Ready surface retains the full financial action set. | Current DOM/source inspection only. |
| `scan_reordered_source` | Already conforming shared canonical source view; reordered acceptance preserves item-detail/front order. Unavailable first-page bytes remain unavailable; next page retains the front bytes. | Current DOM/source inspection only. |
| `scan_retake` | Changed: captured page's Retake → short Dialog; Cancel/Escape preserve selection, Capture replacement remains the authored command. | `scan_retake`, `capture-retake` |
| `scan_single_processing` | Already conforming retained authored status page; ordinary acceptance uses canonical processing. | Current DOM/source inspection only. |
| `scan_single_review` | Already conforming alias to current receipt home; no second reduced Ready renderer. | Current DOM/source inspection only. |
| `scan_single_source` | Already conforming shared canonical original view; one-page source has no invented second page. | Current DOM/source inspection only. |

## Verification and evidence

External root:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\page-finishing\06-scan-recovery`.

The local runner is
`admin/e2e/finance-mock/page-finishing/06-scan-recovery.ps1 -Mode before|after|unit|type`.
It acquires `Local\NessieFinanceVerification` in 50-second waits with progress,
checks Maxis load/ports, uses this checkout's own dependencies/source aliases,
verifies HTTP and `@vite/client` on 6809, and closes its browser/server and
releases the mutex in `finally`. No API, worker, database, native or production
build is started. The unit URL is explicitly a dummy; no DB coverage.

Base mode uses a complete immutable Git-object loader for every Finance source
module and every Finance locale, not a partial three-file override. The manifest
records each loaded path and SHA-256. Product edits outside that covered set
would invalidate this base method. This branch has none.

Pending final browser/type/unit execution and individual image inspection.
Translation and 547/547 source parity passed during implementation. The first
navigation test attempt ran during dependency installation and failed on a
missing AJV file; its post-install rerun is required. Early focused ESLint found
three long lines; those were corrected. No final rendered approval is claimed
by this checkpoint.
