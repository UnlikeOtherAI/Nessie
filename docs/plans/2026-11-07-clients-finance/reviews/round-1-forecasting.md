# Round 1 — forecasting, data quality and evaluation

The first forecast should be an explainable dated receivables schedule. CRM financial observations cannot supply our revenue or payment history. The existing Finance mock supplies neither a financial ledger nor a forecasting engine. The draft correctly separates these concepts, but W09/W10 still need executable definitions, event-time rules and release thresholds.

Reviewed in the assigned worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-a2e27cf1 on branch t3/crm-finance-forecasting, from the committed discovery base supplied by the coordinator. This is source review, not a live-account or runtime evaluation. No product code, servers, builds or model training were run. Unslop was read through the GitHub connector after local gh authentication failed.

## Findings

### R1-FORECASTING-01 — blocker: customer turnover is not a receivable

Source-verified: packages/schemas/src/clients-profile-model.ts, ClientProfileRoleSchema and ClientRelationRoleSchema, explicitly model financial_observation and current_turnover. api/src/services/comms/crm-records/profile-values.ts, validateProfileValues, validates observation dates, prevents changing an existing observation's metric/entity identity, and checks that selected turnover belongs to the business and has metric turnover. These are customer profile semantics, not settlement semantics. docs/standards/clients-crm-records.md describes exact decimal observations with periods and sources.

Failure: a business with annual turnover GBP 2 million is selected in Finance and its turnover becomes projected sales for Nessie's customer relationship. Even a correctly typed amount produces a materially false forecast.

Decision: whitelist financial targets by authority and meaning. Customer turnover may appear as permitted CRM context, explicitly dated; exclude it from receivable, revenue, cash and collection-risk calculations. Evaluate observation mapping independently from financial contributions. UOA identity and matching email addresses provide no financial linkage.

### R1-FORECASTING-02 — high: lifecycle stages do not establish a sales pipeline

Source-verified: the profile role enum contains no opportunity role. The CRM standard describes live contact lifecycle choices, including renaming and archiving. Generic native objects can exist; this is not proof that a particular team's opportunity schema, stage probabilities or conversion history exists. DeepCRM's tool inventory is dynamically discovered under docs/standards/deepcrm.md; a static Nessie assumption cannot establish upstream capability.

Failure: a custom field called value and a contact stage called customer are interpreted as an opportunity amount and a won deal. Rename/localisation changes the result, and several contacts at one business multiply the purported deal.

Decision: pipeline remains unavailable until an explicit schema mapping supplies stable opportunity ID, debtor reference, amount basis/currency, stage identity, expected close date, outcome history and conversion allocation. No keyword or label inference. Treat manual stage probability as a scenario assumption until calibrated. External prerequisite: inspect the actual authorised DeepCRM schema and records before claiming pipeline support; this review did not access a live team's schema.

### R1-FORECASTING-03 — high: the mock is not forecast evidence

Source-verified: admin/src/components/features/finance/mock-store.ts stores manifest defaults and form state in a module snapshot, reset by team-content generation. data/desktop.json contains report_income, report_balances, report_empty, report_failed and agent_report_request illustrations. Those names and screens establish illustrated states, not persisted reports or financial integrations.

Failure: replacing a sample organisation name with a real CRM business leaves fictional balances and report conclusions attached to a real party. A source failure then appears as a plausible forecast.

Decision: P1 must carry no numeric forecast for a real client without real financial inputs. Keep demo datasets, scenario assumptions and observed facts in separate namespaces and dispatch paths. Agent guidance must state source mode and capability before explaining amounts; it must not treat mock report text as retrieved business evidence. Evaluate tool responses and exports as well as visible labels.

### R1-FORECASTING-04 — high: partial invoicing needs allocation units

The draft says invoice and opportunity must not double count but gives no executable allocation basis. Proposed contract: opportunity amount is net commercial value; receivable balance is gross cash obligation including tax. Conversion links allocate net opportunity value to invoice lines, with explicit currency and conversion basis. Do not subtract gross invoices from net opportunities.

Failure fixture: a GBP 1,000 net deal is invoiced GBP 400 net plus GBP 80 tax. With GBP 180 payment, the receivable is GBP 300 and the uninvoiced commercial remainder is GBP 600. Reporting GBP 300 + GBP 600 as one cash forecast omits the remainder's tax/timing assumptions; subtracting GBP 480 from the deal understates its remainder.

Decision: initial deterministic release excludes pipeline entirely. A later commercial scenario may show GBP 600 separately; a cash scenario needs explicit future invoice dates, tax assumptions and collection dates. Add handling for multiple invoices, cancellations, credits, reopened deals and over-allocation. Reject inconsistent mappings rather than silently clipping the remainder to zero.

### R1-FORECASTING-05 — high: as-of requires both effective and known time

The draft's cutoff and input versions are necessary but insufficient. A payment effective on Monday, imported Friday, was unknown to Tuesday's forecast. Reconstructing Tuesday from current invoice status leaks future information.

Decision: store immutable source event ID/version, effectiveAt, firstObservedAt, correction/reversal link and ingestion watermark. A historical forecast uses only events known by its cutoff and effective within its declared rule. Preserve original outputs; late events create a separately labelled restatement. Historical source snapshots are an external prerequisite where provider APIs expose only current state. Without them, no retrospective performance claim is defensible.

### R1-FORECASTING-06 — high: overdue debt and unpaid censoring need explicit treatment

A due-date schedule is a contractual schedule, not a probability of payment. Past-due items cannot be moved into today's expected cash without an assumption. Missing due dates are unplaced. A disputed balance remains an obligation but needs its own exclusion or scenario treatment.

Decision: show overdue outstanding, dated future obligations and unplaced outstanding separately. A confirmed expected collection date may override scheduling only in a named scenario, retaining the official due date. Collection timing evaluation must include unpaid balances at the observation cutoff; computing delay only for paid invoices selects successful collections and hides failures. Partial payments require amount-level outcomes rather than one paid-date label. Learned treatment of censored outcomes needs a separately reviewed statistical protocol before training.

### R1-FORECASTING-07 — high: partial permission changes the estimand

Source-verified: docs/standards/team-model.md makes the selected team the boundary even for organisation administrators; the CRM standard preserves reader field redaction. Summing visible records therefore measures the caller's visible portfolio, not necessarily all team receivables.

Decision: response scope must say authorised subset versus complete declared coverage. Do not expose hidden-record counts or excluded hidden amounts as completeness hints. Do not reuse a privileged forecast result for a less privileged reader or explain a hidden contribution through an agent. Permission and team changes invalidate cached outputs, scenarios, downloads and drill-through. A coverage percentage is allowed only when its denominator is authorised and genuinely known.

## Proposed deterministic contract and numerical baseline

W09 should consume authoritative issued obligations and valid credits/allocations, never drafts, customer turnover or a bank movement independently duplicating a settlement. Each input carries selected team, finance authority, stable document/event IDs, CRM reference, source versions, original currency, exact decimal amounts, due calendar date, issue state, effective/known times and provenance. Output carries cutoff, timezone, horizon, bucket boundaries, rule version, input digest, coverage/freshness, exclusion reasons and authorised contribution links. Store no duplicate CRM profile fields as model features by default.

For each currency, outstanding equals issued gross obligation minus valid credits minus active payment allocations, accounting for reversals. Overpayments become a separate customer credit; do not hide inconsistent negative invoice balances. Bucket future outstanding by contractual due date, using half-open local-date intervals. Do not call this recognised revenue, bank cash balance or expected collectible cash. A calendar schedule needs no fitted model and can ship with one valid invoice; cold start is about missing evidence, not an arbitrary history count.

Numerical fixture at 2026-11-07: A is GBP 120 gross, GBP 50 allocated and GBP 20 credited, due November 10: GBP 50 scheduled. B is GBP 200 gross, unpaid, due November 17: GBP 200 scheduled. C is GBP 30 overdue: GBP 30 overdue, zero moved forward. D is GBP 40 without due date: GBP 40 unplaced. E is EUR 100 due November 10: EUR 100 separately. GBP outstanding reconciliation is 50 + 200 + 30 + 40 = 320. No currency-free total exists. An explicit scenario using EUR-to-GBP 0.85 adds GBP 85 to its converted dated bucket; missing rate means unavailable conversion, never parity. Preserve rate source, quote direction, timestamp, version and rounding rule. Rates must be known at the forecast cutoff for historical evaluation.

## Learned forecast admission proposal

Use rolling forecast origins and fixed 7/30/90-day horizons, retaining training and evaluation manifests. Compare due-date scheduling and a trailing historical-delay baseline built solely from pre-origin data. Report weekly cash MAE, cumulative horizon error, signed bias, support and missingness by currency and authorised cohort. Avoid MAPE where actual cash can be zero. Timing error among paid invoices is supplementary and must disclose unpaid exposure.

Primary methodological source: Hyndman and Athanasopoulos, [Forecasting: Principles and Practice, chapter 5](https://otexts.com/fpp3/toolbox.html), explains benchmark comparisons, test-set accuracy, time-series cross-validation and distributional scores. Its guidance supports temporal evaluation, not a claim that a particular collection model works here. A scenario range has no statistical coverage claim. A learned 80% interval requires empirical coverage and sharpness evaluation at each horizon.

Proposed release rule, subject to coordinator approval: freeze thresholds before evaluation; require improvement over both baselines on aggregate cash MAE without material degradation in declared supported cohorts. Publish confidence limits and sample support; insufficient evidence means no learned output. Version model, features, training cutoff, source permissions and scenario assumptions. Keep rollback to the deterministic schedule, with historical outputs reproducible. Never auto-send collection communications from a risk prediction.

## Unchecked evaluation cases

- [ ] R1-FORECASTING-E01 — Given the numerical fixture above, request the dated schedule. Expected GBP buckets 50 and 200, overdue 30, unplaced 40, separate EUR 100. Negative: no GBP 420 mixed total. Evidence: exact request/response, contribution ledger and rule version.
- [ ] R1-FORECASTING-E02 — Given a GBP 1,000 net opportunity partially invoiced 400 net/480 gross and paid 180, open both views. Expected 300 receivable and 600 uninvoiced net separately. Negative: no combined cash claim. Evidence: allocation records and rendered explanations.
- [ ] R1-FORECASTING-E03 — Given Friday ingestion of Monday's payment, replay Tuesday's cutoff. Expected original Tuesday result unchanged; a restatement is separate. Negative: no Friday knowledge in Tuesday features. Evidence: event manifest, timestamps and both output digests.
- [ ] R1-FORECASTING-E04 — Given real CRM turnover and no issued invoices, request forecast through UI and assistant. Expected unavailable financial forecast with dated CRM context only where permitted. Negative: no sample balance or inferred collection score. Evidence: UI, tool response and export.
- [ ] R1-FORECASTING-E05 — Given two teams and a redacted invoice, switch team/revoke access during forecast loading. Expected old response retired and only newly authorised contributions shown. Negative: no hidden counts, cached values or exported details. Evidence: concurrent request trace and rendered state.
- [ ] R1-FORECASTING-E06 — Given unpaid, partially paid and reversed settlements, evaluate at fixed cutoff. Expected unpaid exposure retained and reversals restored; timing metrics state censoring policy. Negative: no paid-only accuracy claim. Evidence: labelled cohort manifest and arithmetic reconciliation.
- [ ] R1-FORECASTING-E07 — Given missing FX and an edited scenario date, run a scenario then reopen the official invoice. Expected conversion unavailable and invoice unchanged. Negative: no default rate, due-date write or invented confidence interval. Evidence: source revision comparison and scenario manifest.

## Decisions for the coordinator

Approve the dated receivables schedule as P4's target and keep recognised revenue and pipeline cash out of that release. Choose event-history retention and restatement rules before promising backtests. Establish opportunity allocation semantics before any pipeline integration. Decide whether partially authorised forecasts are useful labelled subsets or should be withheld. Assign FX authority and rounding policy. Freeze quantitative learned-model admission thresholds only after the real dataset and permissions are inventoried. None of these unchecked implementation evaluations has run in this discovery round.
