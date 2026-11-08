# Numbered credit documents

Credits now have one canonical collection of immutable local documents. The
invoice's former cumulative amount, latest reason and last-credit marker are
removed; obligation balances derive their credit total from these documents.
Each document retains its ID/reference, original invoice snapshot, correction
date, reason, currency and signed total difference. Optional reviewed net/tax
reductions must add up exactly. Supporting evidence retains the receipt ID,
revision and original-source ID; stale or retired evidence blocks confirmation.
The original invoice lines, amounts and cash remain unchanged.

Finance → Invoices → an invoice → Credit or cancel → Prepare credit note owns
the existing editor/review flow. Partial credits keep that doorway available
for another correction. Each invoice links its credits to the existing History
page, which displays every numbered document and its original facts. Review,
Edit and Cancel remain separate from confirmation. Duplicate references, invalid
dates and inconsistent tax reductions are recoverable at the rejected fields.

An unreviewed credit records only the agreed total. Readback explicitly says
its tax breakdown needs review before use as a tax corrective document. No
rate allocation, tax policy, cash refund, filing approval, backend or provider
action is inferred. This closes neither the broader tax-document contract nor
the joined accountant-export contract by source presence alone.

The focused Turbo gate and combined types are being verified on Maxis.
The local mutex-protected headless runner is
`admin/e2e/finance-mock/post-fix/credit-documents.ps1 -Mode before|after`.
Its pinned baseline is `7a47a1c364`, the integrated source before this contract.
Rendered acceptance and matching screenshots are pending. Evidence belongs
outside Git under the Finance completion artifact directory.
