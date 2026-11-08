# Intake and original-file integration

The intake/file branch is integrated with all four record domains. Receipt sources
retain their actual selected bytes and metadata; intake batches, file validation,
replacement, attachment viewing and downloads use that same source identity.
Shared runtime fields, translated validation, read-only fields and command
composition preserve each domain's changes.

The combined focused Turbo suite passes **130 unit cases**, with zero skips and
no database coverage. The intake regression now compares the cash map with its
initial snapshot rather than assuming an empty ledger: uploading files must leave
existing financial records unchanged. Focused Finance ESLint and the strict
transition/presentation TypeScript graph pass.

Integrated acceptance passed **66 desktop/phone states and 12 byte-verified
downloads** at `cc091bdd6b81ce0540433955ad5a2b2cf0844f0f`, with no browser errors
or Finance API requests. Evidence is outside Git under
`D:\BuildArtifacts\nessie\finance-completeness-20261107\integration-intake-replay-2`.
This replay records integration results only; the worker's actual-base/final
capture pairs remain in [intake files](intake-files.md).

Business also passed 54 states at that revision. Receipt acceptance passed 40
states at `a394eeb2a7c93e8b763d496d588b2fa41b9ab538`, under
`integration-foundations-receipts-replay`. The scan journey
uses the current Check outcome action and verifies retained page order: an
unavailable first page offers recovery, while the retained front-page bytes
remain downloadable on page two. It no longer mistakes placeholder prose for
an available original.

The combined suite subsequently passes **131 unit cases**. Receipt-to-ledger
draft handoffs, supplier joins, financial reports, shared filters/bulk actions,
remaining layout work and the requested Czech/UK accountant-readiness comparison
remain open. No database, live SSO, provider or native coverage is claimed.
