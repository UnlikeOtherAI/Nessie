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

Integrated ledger acceptance passed **98 browser receipts** at
`cc091bdd6b81ce0540433955ad5a2b2cf0844f0f`: 68 captured desktop/phone states
and 30 flow records. The first replay exposed a journey assumption that a
transaction remained on page one; it now finds records through Search. The
template journey opens the retained template editor and uses its explicit
action before recording the resulting income draft. No runtime errors or
Finance API requests occurred. Evidence is outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107\integration-ledger-replay-2`.

The settings replay exposed duplicate Note/Tags rows from the old schedule
adapter. Ledger details now own that readback. A regression checks the actual
responsive inventory at both widths, and all **131 combined unit cases** pass.
The settings replay passed 42 states at `425585da9548f5874302c8b96ca5a02ca38b19e9`.
Relevant images were inspected; facts still need the shared layout work.

The file branch is integrated and verified in its own report. Cross-domain
evidence/draft joins, allocation correction/deletion guards, report aggregation,
shared list filters/bulk actions, remaining layout work and the Czech/UK
accountant-readiness review remain open. No live SSO, provider, native or
statutory readiness is claimed. See the [ledger report](ledger.md) for contracts
and scoped dispositions.
