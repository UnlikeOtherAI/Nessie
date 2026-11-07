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
