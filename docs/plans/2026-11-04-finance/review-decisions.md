# Finance wireframe review decisions

The proposal is awaiting the user's interface review. This change contains no production Finance code, migrations, tools or live feature-flag changes.

## Sol adversarial review

The first review inspected source scenarios at `f9507bbb90`; a later pass inspected all 16 representative desktop/phone screenshots at `155806bd78`.

Accepted corrections:

- Preserve the receipt, invoice, account and schedule identity through detail, edit, payment, split and recovery actions.
- Use a Main-account incoming refund to close its reconciliation difference; the Company-card café purchase cannot reconcile another account.
- Choose the actual incoming transaction before linking an invoice payment. Keep linking an existing entry separate from recording a new entry.
- Preserve sent and paid invoice states on return. Cancel INV-015 without redirecting to partially paid INV-014.
- After access loss, offer only permitted teams. Normal team switching and revoked-access recovery are distinct scenarios.
- Add supplier invoices with due dates and separate document/payment states, multi-line customer invoices, recurrence variants, income/transfer templates, saved mappings and currency mismatch recovery.
- Show first-use pages, list no-match/paging states and an account-archive completion path.
- Allow a reviewed EUR document to be ready without a reporting conversion rate. Show zero- and three-decimal currency examples and recoverable amount errors.
- Show the selected invoice customer, resolved agent context, readable sample originals and labelled account-series charts.
- Keep phone row amounts and chevrons beside their records; keep help/chat in the shared header with a right rail on desktop and a drawer on phone.

## Opus first-time-user review

Opus received all 534 screenshots from `8f0f2b8ec7` and inspected 136 of them.
That sample is recorded accurately; it is not a claim that all 534 images were
visually reviewed by Opus. Its image-asset warning was already being corrected.
The screenshot-only report had zero clicks by design; the separate full run at
`823d1000d0` passed 4,983 clicks across all 534 routes and both invoice journeys.

Accepted: a supplier-payables home and overview/supplier entry points; overdue
invoices and reminders; issuer/payment/numbering details; an existing-agent
picker; a review-only rollout state; visible Xero draft delivery; retained
validation fields; reviewed receipt values and issued invoice lines; clearer
duplicate suggestions; named confirmations; parent navigation highlighting;
specific help or Chat alone; labelled prototype state controls; and consistent
sample dates, counts, rates and file-preview columns.

The reconciliation refund keeps its £24.60 amount because that amount closes
the demonstrated statement difference; naming its supplier Paper Depot removes
the ambiguity with the café transaction. The duplicate chooser is a single
select rather than two independent checkboxes. Renderer-only differences from
Nessie's shared controls remain prototype limitations, not requests to replace
the production design system.

## Full contact-sheet review

Opus inspected all 94 contact sheets at `610a72cb04`, covering 564 desktop and
phone routes, and opened 15 full-size screenshots. The long review map was
unreadable at that scale; its other sheet companions were opened separately.
This was a visual review, independent of the successful 5,264-click run.

Accepted: one consistent Main-account ledger across transactions, balances,
statements and reconciliation; reports recorded only through 4 November;
October travel sources; payment entry for overdue invoices; complete customer
invoice links; reserve and archived accounts; corrected software recurrence
fields; consistent import and upload examples; readable phone values; and
correct list navigation. The review index is now split into short groups.

The illustrated Main account opens November at £12,879.07. Its six movements
are −£800.00, +£450.00, +£24.60, −£120.00, +£12.00 and −£100.00, closing at
£12,345.67. The Company-card café expense adds £24.60 spending. GBP reports
therefore show £450.00 income, £1,008.00 net spending and a −£558.00 difference.
The separate €29.00 cloud expense remains excluded without its dated rate.
Import, adjustment and new-payment outcomes are alternate prototype scenarios.

## Final correction review

Sol's final source pass at `62a8a0e4e7` confirmed the ledger and report arithmetic.
Its remaining corrections preserve Company-card edit/payment identity, remove
the unrelated café split from the software entry, include the filtered OfficeLab
credit note, keep newest-first order and explicitly review a new overdue payment.

Opus then inspected 46 desktop/phone pairs (92 full-size images) and three
contact sheets at `1231d39dcb`. It confirmed those flows and reported three
remaining issues: the baseline statement appeared completed, the reminder body
was invisible, and saving a missed scheduled entry had no distinct outcome.

At `482627f66a`, Opus inspected all six corrected desktop/phone screenshots and
their relevant source links. All three passed: November resumes an unfinished
reconciliation, the reminder wording is visible before sending, and the saved
software entry has its own dated result. The final focused browser run separately
verified the links and both invoice/access-loss journeys.

Minor renderer and presentation polish remains for the user's design review:
occasional phone sign wrapping, repeated labels for alternative review states,
and the shared production controls' spacing and placement. None of these reviews
approves production implementation or establishes accounting/backend correctness.

## Prototype boundaries

The retained sources are editable WF YAML plus SVG sample documents/charts. The upstream CLI is unmodified. Its controls render fixed scenario data; this review does not establish form validation, accounting correctness, OCR quality, authorization enforcement, live agents, real exports, persistence or external-provider delivery.

Production implementation must use Nessie's existing navigation, shared components, conversations, attachment viewer, localization and UOA authority. Every Finance operation needs the same selected-team access and feature-availability checks for people and agents. The ordinary conversation surface owns arbitrary export requests; Finance has no export catalogue.

The initial rollout requires both an enabled Finance feature and current installation-superuser permission. A user-visible switch is not permission by itself. UOA remains the only durable identity and membership authority, and no Finance-specific password or profile store is proposed.
