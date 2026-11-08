# Ledger integration

All ledger foundation commits are integrated with the receipt, settings and
business domains. Shared fields, labels, translated errors, initialization and
command composition retain each domain's changes. Typed movements use the
ledger's lowercase kind enum and comma-separated tags; scheduled commits now
write that same contract.

Business reads use `financeMovement`, including immutable ledger seeds and
committed overrides. The former `oak014-original` and `power-sp224a` business
references now point to canonical `oak014` and `power-original`. The overlapping
refund retains the ledger's date/category instead of being replaced by the
business fixture's variant. Existing bank candidates remain separate identified
cash records; linking them never creates another entry. Additional cash examples
dated after 3 November affect later balances, not the November statement snapshot.

New invoice/supplier cash commits use the canonical active account and currency,
record its stable ID and classify income, expense and refund explicitly. The
legacy account-status flag is no longer the settlement validator's authority.
Business allocations retain movement IDs and use the same cash selector.

The combined focused Turbo suite passes **119 unit cases**, with no skipped
tests and no database coverage. New cross-domain regressions prove single cash
identity for shared payments, original refund facts, statement cutoff balance,
and an active EUR payment isolated from GBP cash. Existing tests now assert
unchanged cash maps or balance deltas instead of assuming an empty seed dataset.
Import correction tests supply the required reviewed date and inspect retained
batch members rather than assuming an obsolete ID prefix.

Browser integration acceptance is still pending. The incoming file-handling
branch, cross-domain evidence/draft joins, report aggregation, shared list filters
and bulk actions, layout work and Czech/UK accountant-readiness review remain
open. See the [ledger report](ledger.md) for contracts and scoped dispositions.
