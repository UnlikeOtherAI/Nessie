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

Integrated browser acceptance remains pending. The worker's isolated browser and
byte-transfer evidence is documented in [intake files](intake-files.md); it does
not establish cross-domain acceptance. Receipt-to-ledger draft handoffs, supplier
joins, financial reports, shared filters/bulk actions, remaining layout work and
the requested Czech/UK accountant-readiness comparison remain open.
