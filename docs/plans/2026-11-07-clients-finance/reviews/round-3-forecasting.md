# Round 3 — forecast validity and empirical gates

Reviewed revision: 26fcb7b462e0aca0c7d16b01264b28aa81e37214. Isolated worktree: C:\Users\ondre\.t3\worktrees\Nessie\t3-749ef0ab; branch t3/review-forecasting-gates. This is a contract review of all eight plans, both prior forecasting reports and coordinator dispositions. No runtime, statistical experiment, browser verification or live-provider verification is claimed. Current Finance remains mock-only; native Finance is proposed. DeepCRM and UOA retain their stated authorities; the confirmed CRM selected-team guard must be reused.

## Prior disposition

R1-FORECASTING-01–04 are design-closed: turnover cannot become our revenue, pipeline requires semantic mapping and remains deferred, real clients cannot inherit mock facts, and net commercial remainder stays separate from gross receivables. R1-FORECASTING-05–07 and R2-FORECASTING-01–04 are also design-closed in their original scope: immutable known-time runs, explicit dispute partitions, observed label completeness, paired admission uncertainty, and training-use generation invalidation now have affirmative contracts. FORECAST-016–020 remain unexecuted. The statistical protocol, provider history/completeness evidence and jurisdiction-dependent writers are deliberately release-gated rather than established facts. Minimum sample counts are explicitly product proposals, not evidence that a model works. The findings below concern remaining definitions, not a reopening of those accepted requirements.

## R3-FORECASTING-01 — medium: calendar schedule and cash outcome windows need separate cutoffs

Contract: forecasting.md, “Input and output contract,” “Deterministic arithmetic oracle,” and “Consistent inputs and observable outcomes”; evaluations.md FORECAST-002.

The schedule uses due calendar dates and a cutoff labelled 7 November, while learned labels use the instant window [T,T+horizon). The contract does not say whether a schedule requested at 15:00 starts at local midnight or at that instant, nor whether a seven-day learned horizon means seven local dates or 168 elapsed hours. Date-only timezone rules prevent UTC conversion errors but do not settle this distinction.

Concrete fixture: a GBP 100 invoice due 7 November is still outstanding at 15:00 that day. A calendar schedule should retain it in today's bucket. A receipt effective at 10:00 that day is before the opening-portfolio origin and must not enter its future cash target. Reusing midnight for both changes opening exposure; reusing 15:00 for both can incorrectly make a date-only obligation overdue or unplaced. Across the March daylight-saving change, seven local midnights and 168 hours also give different endpoint inclusion.

Coordinator recommendation: define scheduleAsOfInstant, businessDate derived in the pinned timezone, and schedule buckets in local calendar dates. Define learned origins and horizon endpoints separately, choosing elapsed duration or local-calendar advancement explicitly in the frozen protocol. Persist resolved UTC endpoints and timezone/rule version. No need to force the two products to use one temporal convention.

- [ ] Add FORECAST-021: at 15:00 Europe/London on 7 November, use an unpaid 100 due today, a pre-origin 10:00 receipt and a post-origin receipt. Expect today's due classification, opening exposure after the earlier allocation, and only the later receipt in the cash target. Repeat across both daylight-saving transitions with receipts exactly at each resolved endpoint. Assert identical results across browser zones and no pre-origin receipt label. Evidence: local dates, UTC instants, source sequence, endpoint table and exact contribution ledger.

## R3-FORECASTING-02 — high: repeated candidate selection can consume the final holdout

Contract: forecasting.md, “Learned predictions and release gates”; evaluations.md FORECAST-010/012/018; implementation.md W10.

The frozen protocol forbids looking at the final holdout before freezing features and thresholds. It does not define what happens after a candidate fails. FORECAST-012 explicitly requires a new held-out evaluation for threshold changes, but leaves model/feature selection retries unspecified. A sequence of twenty models can each retain the same frozen thresholds and partitions, inspect failure metrics, adjust features and eventually pass. Each individual report can meet the written confidence and 5% improvement gates, although the final candidate was selected using that holdout. The paired confidence calculation no longer represents the selection process.

Coordinator recommendation: record a promotion campaign ID, candidate manifest committed before final-label access and a consumed-holdout registry. After final evaluation, any outcome-informed model, feature, baseline or cohort change needs a newly untouched temporal block or a prespecified sequential/multiple-candidate procedure whose acceptance calculation covers every attempted candidate. Label restatement for the same immutable candidate remains permitted and must not be confused with fresh candidate tuning. Until enough new matured observations exist, continue the deterministic schedule.

- [ ] Add FORECAST-022: fail candidate A on final holdout H, then submit feature-adjusted B with unchanged numerical thresholds against H. Expect refusal unless a previously frozen multi-candidate procedure explicitly admits that attempt. Submit B against genuinely untouched matured H2 and expect ordinary evaluation. Restate H labels for immutable A and expect versioned reevaluation rather than a fresh uncounted trial. Evidence: candidate hashes, label-access audit, campaign registry and executable admission reasons.

## Limits and remaining gates

Neither finding establishes a source-code defect. Unassigned obligations, component completeness, credit-only correction, source generation changes and mirror reconciliation have usable contractual safeguards in the revised operations plan. Pipeline restoration after credits remains a deliberate prerequisite for a later capability. The detailed statistical resampling method remains a W10 deliverable and cannot be called validated merely because 2,000 repetitions or 30 debtors are specified. The 112 existing cases and both proposed additions remain unchecked. Only this report is changed; no product implementation, dependency, server, build, PR or merge was attempted.
