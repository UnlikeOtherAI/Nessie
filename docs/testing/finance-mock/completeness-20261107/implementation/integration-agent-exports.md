# Reviewed agent actions and file integration checkpoint

The full `t3/finance-completeness-agent-exports` branch through
`d5ac1b3ccfee8a201a39b656ae26116d80ab72ce` is integrated with canonical
cash/evidence, home/Retail, filters, reports and compact tasks.

Integration preserves every record domain and seven-language namespace. Agent
field dispatch joins collection/settings dispatch; projections follow the
domain projections. Agent category approvals run before the final report
refresh. The source-record doorway clears the typed transaction query, and
selected receipts come from the canonical collection selection rather than
retired checkbox fields. The integrated tests use those current controls.

Human bulk category commits and reviewed agent approvals share the canonical
receipt-category writer. Human bulk snapshot/lock/allocation guards are retained;
the shared writer also refuses stale, retired and drafted receipts. No legacy
bulk/filter reducer or second receipt store was restored.

Agent facts/tables use the existing typed FinanceTable renderer, with translated
labels and preserved message whitespace. Wrapped actions reuse FormActions;
disabled/read-only fields and shared danger-action placement are preserved.
Export callbacks retain receipt/report/Retail route identity. Their navigation
lifetime also expires when a retained task background becomes inactive.

The combined Turbo Finance gate passes 236 unit cases with zero failures/skips
and no database coverage. Focused Finance/test/page/FormActions ESLint passes.
Strict UI types pass at clean `62f66f4daf`, alongside 30 cash flows/60 captures,
82 collection receipts and 52 report receipts at 1280/390. The agent replay
verified the report request, source identity and actual CSV downloads, then
found duplicate input IDs between retained background records and a selection
dialog. Inactive backgrounds now namespace their input, label, help and error
IDs; active field addresses remain stable. The replay asserts ID uniqueness
and uses accessible checkbox labels. At clean `9d63a5afad`, the normal accessible
selection/category/cancel and receipt JSON/reference-CSV paths pass, confirming
the field-ID repair. The longer journey then exposed an incorrect compact-task
dismissal ID: Ask agent to prepare the credit had been registered as Cancel.
That workflow action is retained in the footer; dismissal now uses authored
Back. A focused regression covers both actions. At clean `ff358d2662`, the
complete export/agent replay passes 84 states at 1280/390 with ten byte-verified
downloads and no recorded runtime or Finance API errors. It includes reviewed
report sources/rates, selection/category cancellation, actor/access recovery,
exact message approval, credit context, local Xero readback and team retirement.
The later shared nested-task return repair still requires replay.
The isolated worker's evidence is indexed in [agent exports](agent-exports.md),
including its exact exercised revision and supported CSV/JSON byte profiles.

The integrated replay uses foreground screen locators, real dialog dismissal
before menu navigation and the current selected-receipts action. No force-click
or state reset replaces those user actions.

C20/04-001 integrated rendered closure, supplier/chrome integration, page-family
finishing and post-fix benchmark/Czech/UK accountant review remain open. No
financial API/backend/provider, live inference, live SSO or native verification
is claimed. Unsupported file formats keep an explicit recovery path.
