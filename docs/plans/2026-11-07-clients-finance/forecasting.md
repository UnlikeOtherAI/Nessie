# Receivables schedules and predictions

## What each number means

| Question | Definition | Earliest data prerequisite |
| --- | --- | --- |
| What have we invoiced? | Issued document gross/net/tax totals with credits separately explained | Authoritative issued invoices |
| What is outstanding? | Active obligation less active allocated settlement and credit | Allocation/reversal contract |
| What falls due? | Outstanding grouped by contractual due calendar date | Due dates and complete selected inputs |
| When might cash arrive? | Estimated collection amount/time under declared assumptions | Versioned payment history or explicit scenario assumptions |
| What might we sell next? | Unconverted net commercial pipeline under explicit probabilities | Verified opportunity schema and conversion links |
| What revenue have we recognised? | Recognised income under an adopted accounting policy | Recognition schedule/ledger, not merely invoices |
| Which clients are profitable? | Attributable recognised income less supported allocated costs | Cost attribution and recognition; deferred |

P4 delivers the contractual dated receivables schedule. Label it that way; it is not guaranteed or probability-weighted cash. CRM financial_observation/current_turnover describe a customer's finances, never our revenue, debt or collection history. Contact lifecycle labels are not sales stages. Dynamic native CRM objects can support a future pipeline only after an explicit schema mapping and contract, never label or keyword inference.

## Input and output contract

Each eligible obligation carries team, finance authority, immutable document/source ID, CRM reference if resolved, status/version, exact currency/gross amount, active allocated credits and payments, due date, dispute status, effective timestamps, firstObservedAt/known timestamps, source watermark and evidence links. Exclude drafts, voided obligations and duplicate evidence. Unlinked but Finance-authorised obligations remain in team-wide totals with a permitted Unassigned client action; a client-specific view includes only its exact reviewed links. Never drop debt merely because CRM resolution is unavailable.

At cutoff T, use only evidence known by T and effective under the calculation's declared policy. A Monday payment first imported Friday cannot alter Tuesday's originally published forecast. Preserve original runs and input digests; a later corrected view is a labelled restatement. Store source events and corrections/reversals with immutable lineage; where an external provider exposes only current state, history collection must begin before backtesting claims are possible.

Output: target definition, selected team and permitted population, cutoff, source watermark/freshness, calendar timezone, horizon and half-open bucket boundaries, original currencies, rule version, input digest, each authorised contribution, excluded/overdue/unplaced/disputed categories and assumptions. Counts or percentages require an authorised known denominator. The response distinguishes complete-zero, partial, stale and unavailable; no unavailable source becomes zero.

## Deterministic arithmetic oracle

Fixed cutoff: 7 November 2026, Europe/London. A: GBP 120 issued, 50 payment allocated, 20 credit allocated, due 10 November → 50. B: GBP 200 unpaid, due 17 November → 200. C: GBP 30 due before cutoff → 30 overdue, not moved into a future bucket. D: GBP 40 missing due date → 40 unplaced. E: EUR 100 due 10 November → EUR 100 separately. GBP outstanding reconciles to 320 = 50 + 200 + 30 + 40. EUR remains 100; no currency-free total exists.

Use explicit date intervals [7 November,14 November), [14 November,21 November) for the fixture, yielding GBP 50 then 200 and EUR 100 then 0. A due date equal to the start is included and equal to the end belongs to the next interval. Date-only obligations use the declared business timezone, not browser UTC conversion. Negative or overallocated balances are a data error for review, not silently clamped to zero.

FX is optional reporting, never an implicit sum. An explicit EUR-to-GBP rate of 0.85 adds GBP 85 to a converted scenario while original EUR 100 stays traceable. Record provider, quote direction, observation/effective date, known time, rate version and rounding policy. Missing/stale rates outside the chosen policy exclude conversion and show the permitted affected amount/currency; do not use 1.0 or a future rate. FX gains/losses at settlement are distinct from the reporting conversion.

Overdue, disputed and missing-date obligations remain visible as separate categories. The initial schedule shows disputed amounts separately from undisputed scheduled obligations and reconciles both to total outstanding. Any expected payment date override is a scenario assumption or an explicitly recorded promise with provenance; it never rewrites the contractual due date.

## Pipeline, recurring business and scenarios

Pipeline is deferred from P4. Its later mapping requires stable opportunity ID, exact debtor reference, net amount/currency, expected close date, stable stage IDs/outcomes, probability source and time, and net conversion allocations to invoice lines. Contracts/renewals, retainers and milestone schedules need their own explicit commercial source rather than synthetic invoices. A possible renewal is not an issued obligation. Scenario assumptions remain editable hypotheses with author/time/version; they cannot be presented as observed facts.

Worked conversion: GBP 1,000 net deal; invoice GBP 400 net + 80 tax; GBP 180 paid. Outstanding cash obligation is GBP 300; uninvoiced commercial remainder is GBP 600 net. Keep those values separate. A future cash scenario needs tax, invoicing and collection timing assumptions for the remainder. Reject over-allocation or mixed amount bases. Reopened/cancelled deals and credited invoices need explicit policy for whether commercial allocation is restored; no silent arithmetic inference.

Scenarios store only permitted source references/versions, exact override fields, expected dates/probabilities and calculation settings. Editing one never mutates the source invoice or CRM. A saved scenario that loses access cannot be rerun or exported with previously privileged details. Customer relationship text may explain a scenario with citations; it cannot manufacture a financial feature or automatically send a collection message.

## Learned predictions and release gates

The model predicts amount collected within a horizon and/or collection timing, not willingness to pay inferred from personal traits. Start with team-specific financial events; no cross-team training pool or external model transfer of raw customer data is authorised by this plan. Any future pooled training needs its own data-use and privacy decision. A party's emails, names, sensitive traits or employee relationships are not default model features.

Use rolling historical origins and independently release 7, 30 and 90-day horizons only when labels have matured. Include unpaid and partially paid exposure, reversals, disputes and credits; paid-only samples overstate performance. Freeze train/validation/test partitions, feature definitions, treatment of censoring and metrics before looking at the final holdout. Baselines are the contractual due-date schedule and a trailing historical-delay estimator fitted only before each origin. Current CRM values must not be backfilled into old features unless their point-in-time history is known.

Initial proposed product gates, to be frozen before a model's final evaluation: at least 26 weekly matured evaluation origins for the supported horizon, at least 200 eligible invoices including unpaid cases, and at least 180 days of pre-origin training evidence; otherwise keep the deterministic schedule. These are conservative launch conditions, not statistical guarantees. Evaluate held-out weekly cash MAE, cumulative horizon absolute error and signed bias by currency. Require at least 5% lower aggregate MAE than each baseline; no supported material cohort may be more than 5% worse without withholding that cohort. Zero-baseline error cannot be improved by a ratio: require equal zero error and an independently justified usefulness decision or keep the baseline.

A material cohort is one with at least 50 distinct eligible invoices and 10% of the evaluated amount in that currency; smaller cohorts receive insufficient-evidence treatment, not a confident client-specific score. Support and errors are reported with uncertainty respecting repeated clients/time dependence. Point forecasts may be withheld even when aggregate gates pass. An 80% interval is released only with a frozen calibration test and dependence-aware uncertainty evidence; nominal coverage is not established by putting 80% on a chart. Compare coverage and sharpness/interval score to a declared baseline; scenario min/max remains labelled scenario range.

Methodological support: [Forecasting Principles and Practice chapter 5](https://otexts.com/fpp3/toolbox.html) explains temporal evaluation, benchmarks, point errors and distributional scores. It supports those methods, not the numerical launch thresholds above, which are explicit product proposals.

Retain model/rules version, approved feature manifest, training cutoff, permitted input digest and frozen evaluation results. Monitor missingness, error and supported cohorts after release; a failed gate or revoked data-use permission withdraws learned output and returns the clearly labelled deterministic schedule. It never substitutes fictional values. Forecasting jobs do not gain issue, send, credit or payment authority. The final model gate is a separate implementation milestone and cannot be checked by this discovery.
