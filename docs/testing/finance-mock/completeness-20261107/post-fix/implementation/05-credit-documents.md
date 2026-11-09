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

On Maxis, the combined Turbo unit gate passes 364 cases with no failures/skips
and no database coverage. Combined strict UI/session-test types, scoped ESLint
and seven-language lint pass.

Rendered acceptance passed at clean `73756b55a74b9d12fd202953a9f50d40dbf2cdae`
at 1280/390: 12 captured states, two complete flows, no runtime errors and no API
requests. It covers reference/date/breakdown rejection, Edit, nested Cancel,
two retained credits, a reviewed signed breakdown, pending-tax readback,
unchanged original/cash, and exact supporting-source selection/return to History.
Desktop review and phone History/source images were inspected. The browser
found the invoice's hidden second-credit doorway; the canonical remaining
amount now keeps it available. Internal IDs/revisions stay out of the document
facts shown to a person; readback uses the original invoice and receipt references.

The baseline at `7a47a1c364a0d8cc9a182fece518326385b45e2f` recorded six states
and two observations, showing the prior scalar-credit/history behavior. Those
observations are not acceptance. Matching images/results remain outside Git
under `D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-credit-documents/{before,after}`.
The local mutex-protected headless runner is
`admin/e2e/finance-mock/post-fix/credit-documents.ps1 -Mode before|after`.
Joined export, document-regime/party/date review and any per-line tax allocation
remain separate work; this receipt does not establish statutory readiness.
