# Credit line allocations and independent tax evidence

Reviewed credits retain signed net/tax differences for every original invoice
line ID, including zero differences. Totals sum those lines. Validation rejects
unknown/duplicate line IDs, unsafe amounts, reductions beyond the original line
less earlier reviewed credits, and totals that disagree with the agreed credit.
Unreviewed credits remain total-only; their line allocation cannot be inferred.

The credit editor, review dialog and invoice History reuse the document review
controls and facts. Each credit retains its own party/date and dated domestic-tax
evidence, with the original invoice reference fixed by the retained invoice.
Neither a later draft nor company preferences rewrites a committed credit.
Credit amount labels now use the selected invoice currency.

Maxis: 373 focused unit cases passed with no skips or database coverage; scoped
lint, strict Finance UI/session types and all seven translation catalogs passed.
The local `credit-lines.ps1 -Mode after` journey passed at clean
`7d9271a7b045667406007e296d8cf3fb01c0add1`, at 1280/390. Twelve captured states
and two continuous flows cover mixed-rate lines, missing domestic evidence,
invalid-rate recovery, Edit, successive credits, exhausted-line refusal and
immutable invoice/cash readback. No page errors or API requests occurred.
Phone editor and desktop review images were inspected.

Matching baseline captures pin `4a7fddeb67` and observe aggregate reductions
without per-line identity or credit-specific tax review. Evidence lives outside
Git at `D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-credit-lines/{before,after}`.
Failed preliminary runs are not acceptance: one found the fixed GBP amount
label; another used a section wrapper that the shared renderer does not emit.

This is browser-local document review. It does not establish statutory validity,
VAT eligibility or cash refund authority. Joined accountant export remains open.
