# Round 2 — forecast validity and empirical gates

Reviewed base: aa2ea5e3b3189e58835c1eb71f74cd04d537913e. All seven plan files and the round-one forecasting report were read. This report challenges proposed contracts, not implemented behavior. No evaluation has passed. Unslop was retrieved through the GitHub connector after gh reported missing authentication. No product source defect is asserted below; evidence is the exact revised plan sections named in each finding.

## Prior findings

R1-FORECASTING-01, -02 and -03 are closed at the design level: turnover is customer context, pipeline needs a semantic contract, and real customer references cannot inherit mock facts. R1-FORECASTING-04 is closed for P4 by deferring pipeline and preserving the 600 net remainder versus 300 gross receivable example. Later credit/reopening policy remains an explicit prerequisite, not an accidentally promised capability.

R1-FORECASTING-05 is substantially resolved by known/effective timestamps, immutable runs and separate restatements. Label maturity still needs the additional rule in finding 02. R1-FORECASTING-06 is partially resolved: overdue and unpaid exposure are retained, but overlapping disputed classifications and the statistical label remain underspecified. R1-FORECASTING-07 is resolved as an output-access requirement; training influence and population comparability require further decisions. These dispositions describe documentation only. The existing selected-team guard is accepted; this report makes no optional-query-filter leak claim. Native Finance remains proposed and current Finance remains a fictional mock.

## R2-FORECASTING-01 — medium: disputed categories lack a reconciliation partition

Evidence: forecasting.md, “Deterministic arithmetic oracle,” requires disputed amounts separately from undisputed scheduled obligations and reconciliation to outstanding. “Input and output contract” carries dispute status, but no disputed amount. FORECAST-003 asks for separate explanations without an exact overlapping-category oracle.

Reproduce with an unpaid GBP 100 invoice due yesterday, of which GBP 40 is disputed. One implementation classifies 100 overdue plus 40 disputed; another classifies all 100 disputed; another places 60 overdue plus 40 disputed. Each can satisfy the prose's visibility requirement, but only the third preserves the intended partial dispute while reconciling disjoint totals. Missing-date disputed debt has the same ambiguity.

Coordinator decision: either explicitly support only whole-obligation disputes initially, or introduce a versioned disputed outstanding amount and allocation policy. Define mutually exclusive amount categories, with dispute taking precedence over due-date placement; retain date status as a secondary attribute. A later payment must have a declared allocation across disputed and undisputed portions.

- [ ] Extend FORECAST-003 with GBP 100, GBP 40 disputed, overdue: expect 60 undisputed overdue plus 40 disputed, total 100, if partial disputes are supported. Repeat with missing date and future date. Add GBP 20 payment and freeze its disputed/undisputed allocation; assert exact reconciliation and no double counting. Evidence: contribution-level amounts, classification rule version and rejected unsupported partial-dispute input.

## R2-FORECASTING-02 — high: effective horizon maturity does not establish label observability

Evidence: forecasting.md, “Learned predictions and release gates,” releases horizons when labels have matured; “Input and output contract” correctly separates effective and known time. FORECAST-005/010 exclude future features, while FORECAST-009 does not define when an outcome is sufficiently observed to score.

A 7-day forecast made November 1 is evaluated November 9. A GBP 100 payment effective November 6 is imported November 12. On November 9 the candidate predicting zero appears perfect; after import it is wrong by 100. A competitor predicting 100 changes from wrong to perfect. Both evaluations use a matured calendar horizon and can satisfy the present checklist. Repeated late corrections can change the admission winner indefinitely.

Coordinator decision: separate feature cutoff, outcome effective window and label observation cutoff. Freeze a provider-completeness watermark or explicit label-lag policy before scoring. Incomplete origins are pending, not zero outcomes. Define whether target cash means gross receipts, net receipts after refunds/reversals, or reduction in opening exposure; credits cannot silently become collected cash. Preserve each evaluated label version and declare whether restated labels trigger reevaluation/withdrawal.

- [ ] Extend FORECAST-009/010 with the delayed payment above, a late reversal and a credit-only extinguishment. Expect pending scoring until the label policy admits the origin; credit-only collection is zero. Assert original feature digest unchanged, outcome version explicit, and promotion cannot consume provisional zero labels. Evidence: feature/label manifests and pre/post correction gate results.

## R2-FORECASTING-03 — high: the quantitative gate can pass without independent evidence

Evidence: forecasting.md, “Learned predictions and release gates,” proposes 26 weekly origins, 200 invoices and 180 training days, 5% aggregate improvement, material cohorts and dependence-aware uncertainty. FORECAST-012 checks point thresholds; FORECAST-013 delegates interval acceptance to an unspecified frozen test.

Two hundred invoices from one recurring debtor can appear across all 26 overlapping 90-day origins. The counts pass while the underlying evidence remains one client's behavior. Baseline MAE 100 versus candidate 94 passes the 5% rule even if the dependence-aware interval for improvement includes substantial deterioration. Reporting uncertainty does not specify how it controls admission. Conversely, the plan gives no numerical acceptance rule for 80% coverage or signed bias, despite requiring those metrics.

Coordinator decision: retain counts as minimum feasibility conditions, not proof. Before holdout access, require a protocol artifact specifying origin dates, train/validation/test boundaries, horizon-specific maturity, debtor/time blocking, baseline fitting and overdue treatment, currency weighting, cohort list, metrics and executable thresholds. A concrete conservative improvement gate is a one-sided 95% lower confidence bound above zero against both baselines plus the existing 5% point improvement, using a prespecified debtor/time block procedure. If that bound cannot be estimated reliably, withhold learned output. Interval coverage tolerance, interval-score baseline and bias budget need similarly explicit acceptance expressions selected before evaluation; this review cannot justify business-specific values from nonexistent data.

- [ ] Extend FORECAST-011–013 with 200 invoices from one debtor and overlapping origins, point improvement 6% but uncertainty spanning zero, and excessively wide intervals achieving nominal coverage. Expect withheld admission where the frozen protocol lacks support or fails its confidence/sharpness rule. Reject a missing threshold artifact before any training/promotion claim. Evidence: immutable protocol hash, dependency blocks, confidence calculations and gate reasons.

## R2-FORECASTING-04 — high: revocation and source changes do not define the model's permitted population

Evidence: implementation.md permission matrix requires access to every source or an authorised aggregate. forecasting.md permits team-specific training and withdraws output for revoked data-use permission. FORECAST-014 tests saved details and prompts, not learned parameters. OPS-006 rejects partial traversal totals but does not establish a consistent source generation.

Train on permitted clients A and B, then revoke access to B while retaining A. Filtering B's contribution and prompt does not remove its influence on A's prediction. Separately, an aggregate evaluation can show apparent model improvement when one run includes A/B and another silently loses B during pagination or a source refresh. Neither comparison measures the same target population.

Coordinator decision: distinguish model training authority from current presentation authority. Pin models to an approved training-use scope and invalidation generation; define whether ordinary viewer redaction permits a separately authorised aggregate model. Where it does not, withdraw the model until an eligible retrain completes. Pin each forecast and evaluation to a coherent per-source watermark and eligible population manifest; abort/retry a generation change rather than stamp mixed pages complete. Do not require a fictional global distributed snapshot: explicitly record source freshness differences and refuse unsupported completeness claims.

- [ ] Extend FORECAST-014 with revocation after training but before prediction delivery and during retraining; expect refused learned output unless independent aggregate authority is proven. Extend OPS-006 with mutation/revocation between pages; assert no complete mixed-generation aggregate. Compare candidate and both baselines using identical eligible exposure and target manifests. Evidence: model admission generation, source cursors/watermarks, permission barriers and population digests.

## Top remaining gates and limits

W09 needs an exact dispute partition and coherent population contract. History capture must begin with the first authoritative W07 events if native histories are to become future evidence; adding timestamps only at W10 cannot reconstruct past observations. W10 must remain disabled until outcome maturity, frozen statistical admission and training-use revocation are executable decisions. Pipeline deferral is sound and should remain intact.

No builds, servers, live accounts, model fitting or browser flows were used. This documentation review establishes contradictions and missing acceptance definitions only. Existing unchecked implementation cases remain unchecked, including the proposed additions above.
