# Finance completeness round

Status: audit and delivery in progress. The user requested at least four Sol
reviewers, comparison with Receipts in Order and the original open-source
accounting reference, and an ordered list delivered item by item.

The shared Help/automatic assistant and WebMCP work is merged in
[PR #1630](https://github.com/UnlikeOtherAI/Nessie/pull/1630). This round starts
from `edfd19611e5fc4f5a8ca204300c59ac8f636d802` and preserves those changes,
the flat Finance menu, icons and current rollout controls.

## Comparison sources

- Receipts in Order: `UnlikeOtherAI/receiptsinorder.com`, pinned to
  `8ab43b823902270d9e891396360b607b0309c3e1`, as used by the journey audit.
- ezBookkeeping: `mayswind/ezbookkeeping`, pinned to
  `ec335702d633074e8963a9a7e81123c910d73992`.
- Approved Finance proposal, coverage inventory, journey audit and all 547
  desktop/phone screen pairs in `docs/plans/2026-11-04-finance`.

## Ordered audit areas

1. Receipt acquisition, scanning, email intake, extraction states, original
   evidence, review, duplicates, categorisation, corrections and recovery.
2. Accounts/subaccounts, transactions, transfers/splits, imports, reconciliation,
   schedules and calendar continuity.
3. Customer invoices, supplier obligations, lines/tax, issue/send, payments,
   allocation, overpayments, credits and refunds.
4. Reports/drill-down, search/filtering, preferences/currencies/categories/tags,
   selected-team and read-only scenarios, shared assistance and WebMCP parity.

Each area must cite the reference source, name the owning Nessie surface and
doorway, reproduce the actual behavior and provide a verification receipt.
The consolidated ledger will assign stable item IDs and record each disposition:
present and verified, mock gap to fix, fixed and verified, or explicitly outside
the current scope with its reason. A route or screenshot alone does not prove
that a workflow works.

## Delivery boundary

This remains frontend-only Finance with fictional data. No financial backend,
provider operations, identity copy, real ledger posting or native app build is
authorized. Imported financial copy may remain English; Nessie controls use all
seven supported languages. The reference applications supply comparison
evidence, not embedded applications or duplicate login/settings systems.

Auditors own separate worktrees, report files and local-only reproductions.
The coordinator integrates all four reports, resolves overlaps, fixes in-scope
items and records results in one final PR. Screenshots stay outside checkouts
and are uploaded as PR attachments; they are never committed.

## Page layout pass

The user additionally requested a Sol review of every Finance page against
Nessie's existing page structure, tables, pagination, forms and dialogs. The
explicit [assignment inventory](layout/assignments.json) covers 495 financial
screens at desktop and phone widths. It excludes the 52 wireframe review-index
screens. Twenty coherent assignments cover each included screen exactly once;
the four benchmark reviewers continue their functional comparison separately.

Compact create/edit tasks should use the shared Dialog when appropriate;
larger editors remain pages. Reviews must name the existing Nessie pattern,
inspect each assigned screen visually, and give a disposition per screen.
The coordinator owns shared rendering and integrates fixes in this branch.

The user removed sample-data announcements from the product scope. Finance
retains its frontend-only data and behavior, without banners, reset controls,
the screen-catalog menu item, prototype-state selectors or implementation notes.
This is a presentation requirement, not authorization for API work.

## Functional code re-review

The user requested a second review round focused on code-level functional
comparison with Receipts in Order and ezBookkeeping. The same 20 ownership
areas will examine every included page's handlers, state, validation,
calculation and readback paths, with immutable source citations and failing
examples. Layout judgments remain part of the original delivery scope.
The [179-item delivery ledger](delivery.md) tracks prior findings; adding a
reducer or opening a success route does not close an item by itself.

The implementation checkpoint adds shared browser-local records, cross-surface
projections, real search and footer paging, responsive shared records/forms,
scoped invoice recovery controls and local original-file downloads. On Maxis,
23 focused unit checks and the checkpoint admin typecheck pass. The headless local state
smoke passed 12 desktop/phone journeys, including receipt corrections across
navigation, selected inbox address, a downloaded original/shared viewer and
team retirement, dated rate readback, category edit/readback and invoice notes.
The 30-presentation copy check also passed. These are focused results, not a
claim that all 179 items or all financial forms are complete.

### Copy cleanup verification

The copy cleanup was exercised on Maxis in local headless Chromium through
the real shell entry fixture: desktop Finance rail and phone Finance menu,
then 15 page states at 1280 and 390 px, including local file selection.
All 30 page presentations and both menu entry points passed; ordinary Finance
fixture pages made no financial API requests or runtime errors. Before/after
captures are under `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy`.
Source inspection of all 1,094 presented layouts and their titles found no
remaining mock/prototype/sample/fictional/wireframe copy. Source parity, all
seven locale catalogs and the changed-file ESLint check passed.

The full-scroll copy-cleanup capture completed all 990 financial layouts in
each of the baseline and cleaned revisions, including every scroll segment.
Those captures document the copy cleanup, not the subsequent record-state work.

The recurrence follow-up verifies 24 desktop/phone states: Never, entry count
and end date on all three recurrence forms, retained values after switching,
and the three template editors' shared Help with close/reopen behavior. Paired
captures live under `D:\BuildArtifacts\nessie\finance-completeness-20261107\recurrence-form`.
This closes the incorrect template-guidance finding; schedule validation,
calculation and saved readback remain in the functional code audit's scope.

These fixtures do not prove live SSO, production assistant inference or native
installation. All 20 functional code comparisons at checkpoint `2b95de5b`
have returned and are integrated with their immutable-source probes in
`code-round-2/`. They cover all 495 financial pages and record 169 finding
groups. The delivery ledger tracks each group; reports identify overlaps with
earlier findings, so this is not a count of 169 independent new defects. The
groups remain open for implementation and browser verification. No broad
functional-completeness sign-off is claimed.

### Follow-up comparison and accountant readiness

After the fixes, rerun agent comparisons against the actual code in
`../receiptsinorder.com` and the pinned ezBookkeeping reference. Trace fields,
actions, committed records, calculation, ordinary readback and correction paths;
matching labels or success messages are insufficient evidence.

The user additionally requested Czech and UK accountant-readiness checks. Review
invoice and credit-note information, VAT-related workflows, dates and currencies,
bank and cash reconciliation, evidence links, corrections and audit history,
reports and usable exports. Verify jurisdiction-specific requirements against
current primary sources from the relevant authorities, with dated citations;
do not infer compliance from another application's UI or source code.

Report each missing capability and the accountant task it blocks. Separate
broken existing interface behavior, absent accounting workflows, and work that
requires the deliberately deferred financial backend or provider connections.
Implement frontend fixes within the authorized scope. The accountant review
does not authorize live posting, filing, payments, server persistence, or a new
identity authority, and this frontend-only round does not establish readiness
to maintain real books.
