# Frozen cash-amount statistical assessment

This machine-only module computes exact cash metrics and conditional statistical evidence from frozen, eligible observations. It does not train or serve a model, authenticate an actor, consume a holdout durably, promote a model or enable a Finance capability. Point and interval admission remain withheld; inference and promotion remain unavailable even when every assessment check passes. Learned dates, timing, risk and pipeline remain unsupported.

The owning contract is [forecasting](../plans/2026-11-07-clients-finance/forecasting.md), with [architecture](../plans/2026-11-07-clients-finance/architecture.md) and [operations](../plans/2026-11-07-clients-finance/operations.md). Native Finance has no Xero prerequisite. This module introduces no identity/profile store, database, route, UI, writer, provider request or financial effect. Lack of matured permitted native history continues to withhold live predictions. No central acceptance case is completed by this calculation.

## Interfaces and boundaries

The existing service entry is api/src/services/finance-forecast-admission/index.ts. Call assessFinanceForecastAdmission({ protocol, boundary, calendar, readArtifact }). The detached protocol is parsed and recursively frozen, and the current trusted authority/campaign boundary is checked before readArtifact runs. Invalid scope, revoked training use, changed source generation, missing campaign proof, reused holdouts, multiple candidates and post-access registration refuse before final artifact access. Reader failures return artifact_unavailable without private exception text.

The boundary remains a trusted server integration input, never browser/agent/model JSON. Its verified status is not authenticated by this pure function. The parent must supply current selected-team membership, full training-scope permission, source contracts/generations, actual actor attribution and durable campaign receipts through the real adapter. Ordinary viewer permission does not authorise training. No UOA or CRM profile is copied. Stable debtorRef values represent financial clusters within this one team, not a second human directory.

Existing exports remain: freezeFinanceForecastProtocol, digestFinanceForecastValue, FinanceForecastAdmissionError, createIntlFinanceForecastCalendar and FinanceForecastCalendar. New service exports are FINANCE_FORECAST_STATISTICAL_METHOD and FINANCE_FORECAST_STATISTICAL_METHOD_HASH. Freeze the exact method ID/hash in a new protocol and campaign before final access. An inspected campaign cannot change its method, seed, block length or repetitions to obtain a better result.

The schema file packages/schemas/src/finance-forecast-admission.ts adds statistics to each cell and statisticalGatesPassed to each point/interval result. No root barrel, native-input audit or central gate was edited by this worker. The existing star export already exposes this schema file.

Each statistics artifact contains status/reasons; protocol, method, population, prediction and label hashes; seed; actual repetitions; observed debtor count; weekly block length; effective time blocks; paired bounds; coverage bounds; a resample-stream hash; and an evidence hash over the other evidence fields. Money bounds are integer minor-unit strings with an explicit MAE denominator. Coverage probabilities are finite statistical floats. On unavailable computation, repetitions is zero and bounds/resampleHash are null. A cell rejected during point-in-time validation has statistics null.

Legacy pointConfidence/intervalConfidence input annotations remain accepted as unavailable/unsupported summaries. Their claimed repetitions, independent support and hashes do not determine the calculation or its support. There is no accepted passed-confidence input variant. Replacing a claim cannot manufacture computed evidence.

## Complete empty opening portfolios

The frozen protocol origin grid is the denominator for portfolio MAE, interval score and coverage, cohort comparisons and time resampling. An origin with no opening obligations has no exposure, label or prediction rows. Its portfolio actual/point/endpoints are exactly zero, its error/score contribution is zero and its degenerate zero interval covers zero. This is only valid after the complete population and exact source × origin coverage grid pass generation, maturity and known/effective checks. A missing or partial source never becomes zero.

The schema now permits empty exposure, label and forecast-row arrays. Every actual exposure still requires strictly positive opening outstanding; a dummy zero invoice is refused. Out-of-grid exposure, omitted nonempty labels and mismatched forecast rows still refuse. Empty weeks add no invoice/debtor support or unpaid case. A fully empty complete history reports zero metrics over every frozen week, but fails launch and statistical support. Its statistics remain unavailable with no resamples. Complete pre-origin history remains required at empty origins too.

This population representation belongs in a newly frozen campaign before inspection. Removing a previously committed week's population or changing the origin grid changes its protocol binding; it cannot reuse the old campaign proof. Retain earlier assessments and their implementation revision. No existing inspected campaign, label evidence or failed history is rewritten.

## Frozen population and exact metrics

A protocol pins organisation/team, candidate/training manifests and use generation, train/validation/holdout blocks, allowed financial features, baseline definitions and overdue policy, cohorts, original currencies, exact weekly origins, prediction/population/membership hashes, source contracts and numerical expressions. Random partitions and irregular weekly origins refuse. Candidate fitting cannot pass its training cutoff; historical-delay fitting must be strictly earlier than each origin. Current CRM fields cannot fill historical features.

One cell is one original currency and one elapsed 7d/30d/90d horizon: 168/720/2160 hours, with [origin,end) outcomes. Origin ties follow the opening source sequence. Opening receipts cannot also be future cash; exact-end receipts are excluded. Original currencies never sum into an FX-free financial total. Missing cells or unsupported evidence withhold their own horizon/currency without erasing other cells.

Every opening invoice, including unpaid/partial exposure, credits, reversals and disputes, belongs in the frozen eligible population. Labels sum allocated cash receipts for that opening portfolio and subtract their linked cash refunds/reversals. Credits affect exposure, not cash collected. Negative outcomes remain negative. Later invoices and unapplied cash do not enter this target. Omitted unpaid labels, mismatched row sets and supplied overlapping events that disappear from another eligible origin refuse; censoring is never converted to zero.

Every source/origin needs stable pagination generation, complete population/history evidence, effective coverage through the horizon and known-time coverage through observation cutoff. Labels mature only after the frozen minimum 14-calendar-day lag, or a longer source requirement, under the pinned timezone/tzdb. Lag alone proves no completeness. Sources exposing only current state cannot support a historical claim before immutable collection began. Reader-supplied completeness, historical event identity and baseline/model provenance still require the real adapter; hashes are commitments, not proof of source truth.

At each origin, sum invoice predictions and actuals first, then compute portfolio absolute error. MAE is exact absolute-error sum / origin count. Cumulative absolute error is abs(sum prediction - sum actual), separately from weekly MAE. Signed bias and all monetary sums/comparisons use bigint. Product thresholds remain unchanged:

| Check | Frozen requirement |
| --- | --- |
| Launch support | At least 26 matured weekly origins, 200 distinct invoices including unpaid cases, 30 distinct debtors and 180 days of complete pre-origin history |
| Each baseline | 100 × candidate absolute-error sum <= 95 × baseline absolute-error sum |
| Material cohort | At least 50 distinct invoices and 10% of that currency's summed opening exposure across origins |
| Each material cohort/baseline | 100 × candidate absolute-error sum <= 105 × baseline absolute-error sum |
| Bias | 100 × abs(sum prediction - sum actual) <= 5 × abs(sum actual); zero actual requires exactly zero aggregate prediction |
| Zero baseline | Equal zero candidate error plus independent usefulness evidence; usefulness remains unavailable |
| Point uncertainty | Positive one-sided 95% paired improvement lower bound against both baselines |
| Interval calibration | Entire dependence-aware 95% coverage interval within 75–85% |
| Interval score | Candidate score sum <= declared baseline score sum on identical labels |

Small cohorts remain insufficient_evidence. Material-cohort regression is a deterministic comparison, not a client-specific confidence claim. No cohort prediction/admission is enabled. deterministicGatesPassed describes the exact support/error/bias/cohort checks; statisticalGatesPassed describes the separately computed confidence/calibration checks. Neither is an authority or availability decision.

## Prespecified debtor/time computation

Method debtor-circular-moving-block-v1 uses a two-way cluster bootstrap of the portfolio statistic. bootstrap.ts implements integer draws and sums; statistics.ts derives the grid, checks support and binds the result to the manifests. Reproduction requires the same method implementation/hash, protocol and immutable label version.

For D distinct debtor references and N frozen weekly origins, construct an origin × debtor grid from the entire eligible population. All invoices of a debtor share one cluster, including repeats at later origins. Sum exact actuals, candidate/baseline points and candidate interval endpoints into that grid. Missing exposure for an otherwise complete origin/debtor pair is a structural zero, not an imputed missing label. Sort debtor references; retain the protocol's chronological origin order. Invoice splitting and row permutation cannot increase statistical cluster support or change the numerical resamples.

Each of B repetitions draws D debtor clusters uniformly with replacement. The resulting integer multiplicity for a debtor applies to its whole history. Independently draw uniformly starting circular blocks of L consecutive weekly origins until N origins have been drawn; truncate only the last draw. The wrap is part of this method's circular moving-block design. Every original origin has equal marginal draw probability; no input invoice or censored outcome is removed to improve a result. Use the same debtor/time weights for candidate, both baselines and interval outcomes.

L = blockHours / 168 must be an integer and the block must cover the cell's entire elapsed horizon: at least 168, 840 and 2184 hours for 7d, 30d and 90d respectively. Longer prespecified blocks remain longer. Effective time support is floor(N/L), not N and not a caller's claimed count. Require the frozen debtor/time support minima, at least 30 debtors, and this method's minimum eight effective time blocks. Thus 26 weekly 90d origins cannot establish this method's time support. A common protocol block length applies independently to every cell; a passing short horizon lends no support to another horizon.

For each resample, recompute the weighted portfolio actual and point predictions at every sampled origin. Then calculate E_baseline* - E_candidate*, where E is the sum of absolute portfolio errors. Do not sum absolute invoice errors or resample already aggregated per-invoice improvements. Divide by N only when interpreting MAE. The one-sided lower bound uses the sorted resampled integer improvement sums. It passes only when strictly positive against each baseline; equal zero cannot pass by a ratio or float epsilon.

Mulberry32 produces uint32 draws, with rejection sampling for uniform finite indices; seed zero works. Each repetition draws debtors before time blocks. For lower tail probability p, use zero-based rank max(0, floor(Bp - 1.96 × sqrt(Bp(1-p))) - 1). Point p is 0.05. This conservative finite-resampling rank guard widens the ordinary percentile bound; it is an approximation, not an exact finite-sample coverage guarantee. B is the frozen repetition count and never falls below 2,000.

The resample hash streams one JSON array per repetition, followed by LF: [contractual improvement integer string, historical improvement integer string, covered origin count]. The evidence hash also binds seed, all manifests, support and final bounds, including unavailable outcomes. Corrected labels produce new version-bound evidence under the same frozen predictions and campaign; they cannot silently overwrite the original evaluation.

## Interval calibration and scoring

At alpha = 0.2 the exact interval score is upper - lower + 10 × max(lower - actual,0) + 10 × max(actual - upper,0). Sum invoice endpoints at each origin before scoring, against the same cash label used for point errors. This is the frozen portfolio interval definition; summing marginal endpoints alone establishes no joint coverage. The formula follows Gneiting and Raftery, [section 6.2, equation 43](https://sites.stat.washington.edu/raftery/Research/PDF/Gneiting2007jasa.pdf). The method does not infer dates, risk or a probability distribution over new sales.

For each grouped resample, recompute whether the weighted actual lies inclusively inside the weighted candidate interval at each sampled origin. Coverage is covered/N. The two-sided bootstrap bounds use p = 0.025 and the symmetric upper rank B - 1 - lowerRank. Missing candidate endpoints withhold coverage independently of point confidence; missing declared-baseline endpoints also withhold the interval comparison.

A percentile bootstrap can be degenerate when all observed origins are covered. Enlarge its coverage interval with a Wilson 95% guard using the observed portfolio coverage proportion and effective time-block count as sample size (z = 1.959963984540054). Take the smaller lower endpoint and larger upper endpoint. This additional conservative approximation prevents a short or all-covered history from certifying 80% calibration. Both endpoints must lie inside [0.75,0.85]. Wide intervals also face the exact score comparison. Statistical floats are confined to coverage probabilities, confidence ranks and Wilson calculations; monetary contributions, errors, interval scores and improvement bounds stay integer.

## V1 interval feasibility

The additional statistics.coverageFeasibility diagnostic reports a necessary Wilson/support/budget condition, independently of the observed bootstrap bounds. It does not change debtor-circular-moving-block-v1, its descriptor/hash, seed, sampling stream, repetitions, block length, thresholds or any admission. The diagnostic is null for an unsupported method/hash, invalid horizon block or insufficient observed debtor references. The evidence hash includes this diagnostic; preserve prior evidence rather than rewriting it under the new implementation.

currentOrigins says whether any integer covered count could pass the existing Wilson guard on this frozen grid within its budget and time-support floor. withinV1Limits scans only the schema's 520-origin ceiling, retaining the frozen block, repetitions, observed debtor count and declared time minimum. It reports minimumFeasibleOrigins, maximumEffectiveTimeBlocks and maximumOriginsWithinBudget. A possible result is only a necessary condition: actual calibration, paired improvements, scoring, complete launch support and defended assumptions still need their own evidence. An impossible current result adds interval_coverage_infeasible to interval reasons without suppressing point computation.

For n = floor(N/L), score-interval containment requires p >= 0.75 + z sqrt(0.75×0.25/n) and p <= 0.85 - z sqrt(0.85×0.15/n), z = 1.959963984540054, with an integer covered = Np. At least 240 effective blocks are necessary even without integer restrictions. The first actual weekly-grid solution is N=246, covered=198. N=245 cannot pass. This is feasibility, not demonstrated confidence calibration.

| V1 horizon | Minimum weekly block | Maximum effective blocks at 520 origins | Interval envelope |
| --- | --- | --- | --- |
| 7d | 1 | 520 | Wilson-feasible from 246 origins, subject to the exact frozen budget and other gates |
| 30d | 5 | 104 | Unsupported: no Wilson pass anywhere inside v1's history ceiling |
| 90d | 13 | 40 | Unsupported: no Wilson pass anywhere inside v1's history ceiling |

At B=2,000 and the smallest feasible N=246, D=81 costs 39,852,000 terms; D=82 costs 40,344,000 and refuses. No 7d interval can pass for 82 or more observed debtor clusters under v1's budget. At N=400, D=50 exactly uses the inclusive 40,000,000-term limit; D=51 exceeds it. Larger frozen repetitions or blocks can only tighten these limits. Do not drop debtors/origins, shorten blocks, lower confidence/support/repetitions or retune an inspected campaign to obtain a pass. Any future method needs a separate version, review and uninspected eligible holdout.

The per-cell term budget bounds resampling only. It does not bound artifact bytes, parsing, event validation, cohort aggregation, total cells or wall time. Before any transport/job integration, the parent still needs trusted input-size and whole-assessment work admission and indexed validation where needed. No route, job or capability is enabled here.

## Explicit methodological limits for parent review

The forecasting contract requires a frozen debtor/time method but does not specify an estimator, block construction, finite-resampling quantile convention, minimum defensible time support or a guard against degenerate coverage. The versioned method above supplies those choices without changing the target, model, product thresholds or allowed features. The eight-block floor and Wilson envelope are additional conservative implementation choices for review; they do not prove statistical sufficiency.

These bootstrap bounds are conditional on exchangeable independent debtor clusters and approximately stationary time dependence captured by the prespecified block. Debtor IDs and block counts cannot prove those assumptions. Shared economic shocks, related debtors, regime changes or longer dependence require an appropriately justified frozen method/block or unavailable evidence. The parent must review the method and real source population before using it in a campaign. This worker provides numerical computation and synthetic dependence checks, not empirical validation on native history or a production-confidence guarantee.

A per-cell hard budget of 40,000,000 weighted debtor/origin terms (B × N × D) bounds work. Exceeding it returns statistics_budget_exceeded and no bound; repetitions are never silently reduced. Unknown method IDs/hashes return confidence_method_unsupported. Too-short/non-week blocks return dependence_block_too_short. Insufficient observed support returns insufficient_support. No confidence claim can bypass these outcomes. Source validation failure happens before resampling. The assessment permits at most 18 cells under the existing schema.

## Campaigns, recovery and remaining integration

A durable registry must bind exactly one untouched final holdout to one candidate/protocol before final-label or metric access, retain its access audit and mark inspection even after failure. This pure module does not create that registry or mutate operations. Corrected-label restatements keep the protocol/predictions fixed, advance labelVersion, name previous assessment/label hashes and require correction evidence. Outcome-informed changes require a newly untouched matured temporal block.

The parent still owns authoritative native event/label adapters; current actor/team/data-use admission; persistent immutable artifacts and campaign uniqueness; baseline/model generation and their source provenance; real matured history; reviewed method assumptions; serving, saved-output and queued-delivery revocation fences; and integrated user flows. Live predictions remain unavailable until those separate requirements pass. This module grants no issue, payment, delivery or customer-message authority. Unknown operations are never cancelled or edited away to obtain a result.

## Focused checks and execution record — 8 November 2026

The existing test:finance-forecast-admission Turbo gate selects the unchanged API test entry, which now registers finance-forecast-statistics.cases.ts and shares finance-forecast-admission.fixture.ts. The schema gate retains its existing test filename. Parent registration and the [Clients–Finance catalog](focused-gates/clients-finance.md) remain centrally owned. Run integrated package checks on Maxis with DATABASE_URL exported, TZ=UTC and bounded concurrency; no package test suite was run by this worker.

Authored cases cover exact seeded manifest replay; full-support point evidence without promotion; invoice splitting, row order and debtor grouping; claimed-support rejection; unknown/changed methods; horizon overlap and time support; bounded computation; future features, censored/missing unpaid labels; zero-baseline usefulness; missing intervals and conservative coverage; seed zero and grouped draws; persistent time shocks versus IID draws; negative refunds and values above Number precision; and sufficient-support 80% calibration. Changed seed/method campaign bindings and corrected-label statistical evidence also have explicit cases. Existing numerical thresholds, currency/horizon isolation, maturity/DST, receipt lineage, scope/campaign/revocation and restatement cases remain. The schema adds integral-bound, finite-probability, required-manifest and unavailable-admission checks.

Environment: Windows Minis, Node runner, tool-prepared worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-6683aa2c; branch t3/finance-forecast-statistics; initially clean at 256bba323ffa2c94d6d797c0cce097d0b6ab335a. The final commit is recorded in the coordinator handoff. exec_command was unavailable; Node fs/execFile performed scoped work. Existing TypeScript/ESLint/Zod installations were read without installing dependencies or writing another checkout. The local Unslop skill was read. No ChatterBox tools were exposed; no identity/reservation was fabricated.

Executed bounded checks and exact observed outputs are recorded in the final handoff. Isolated no-emit TypeScript diagnostics use an in-memory schema export surface and the existing stableStringify signature; file-scoped ESLint uses this worktree's configuration and installed parser/plugins. These checks and direct in-memory source-interface smokes are not package/Turbo, workspace typecheck, DB, server, browser, native, CI or real-model evaluation results. The sufficient-support 400-origin calibration case is authored for parent execution, not locally claimed. No screenshot applies to this machine-only change.

Bounded direct source observations in this revision:

| Case | Observed result |
| --- | --- |
| 26 origins × 30 debtors, one invoice/debtor, zero actual/candidate, GBP 1/invoice baselines | Both paired lower improvement sums 78000 minor units / 26 origins; statistical point check true; launch support false because only 30 distinct invoices |
| 26 origins, 200 invoices, 30 debtors | Deterministic and statistical point checks true; interval coverage check false for 26/26 coverage; admission withheld and promotion/inference unavailable |
| Split every invoice in two and reverse row order | Same resample hash and paired bounds; still 30 debtors |
| Collapse all references to one debtor | Computation unavailable with insufficient_support |
| 52 origins with a 13-origin persistent shock | Block-13 paired lower sum 0; IID-origin lower sum 800, in integer units |
| Negative cash at -9007199254740993 minor units/origin | Exact eight-origin paired improvement 72057594037927944; all eight outcomes covered; seed zero reproduced |
| Future-known feature / partial feed / missing unpaid label | future_features / coverage_incomplete / manifest_mismatch; metrics and statistics null |
| Zero-error baseline | Bound 0; confidence_threshold_failed and zero_baseline_usefulness_unavailable |
| Claimed million independent blocks beside 26 origins with 13-week blocks | Computed effective support 2; no resamples or bound |
| Million repetitions beyond the weighted-term budget | statistics_budget_exceeded; repetitions 0 |
| Passing 7d cell beside 30d with a one-week block | 7d confidence computed; 30d dependence_block_too_short and no bound |
| Missing candidate interval | Paired confidence preserved; coverage null and interval_missing |
| Coverage Wilson guard: 20/25 vs 320/400 | [0.6086904963,0.9113941531] vs [0.7580296831,0.8362629403] |
| Repeated identical manifests; evidence digest; fractional money / NaN coverage | Identical result; evidence hash verified; both malformed values rejected |
| Corrected labels / changed seed under an existing campaign proof | Same protocol and changed label/evidence hashes / campaign_mismatch before artifact callback |

All owned code files remain below 500 lines. Final isolated TypeScript and file-scoped ESLint checks reported zero diagnostics; git diff --check passed. Forty API cases (25 retained, 15 added) and five schema cases are authored; none is claimed as an executed package suite. The source smokes above directly exercised the exported assessment interface or numerical helper, with in-memory transpilation and the repository's existing stableStringify implementation. They do not replace parent Turbo execution.

## Section 18 correction and authored evaluation handoff — 8 November 2026

Worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-66d21b4a, branch t3/frozen-forecast-feasibility, clean initial revision 37660de36560fa645cba1f03c2a42e2455a7389d. Scope is the forecast service/schema, existing test entry and owned cases/guide only. ChatterBox was unavailable. The existing test:finance-forecast-admission gate remains the parent-owned execution path for @nessie/schemas and @nessie/api; no package, barrel, Turbo, CI, route, UI or locale wiring is changed.

The normal API entry now registers finance-forecast-feasibility.cases.ts and finance-forecast-portfolio.cases.ts alongside the retained statistics cases. Authored regressions cover complete empty and fully empty grids, incomplete/missing/mixed-generation/maturity coverage, unchanged real support, row permutations, old campaign refusal, exhaustive integer Wilson feasibility, first feasible boundary, every horizon's eight-block floor and stronger minima, exact budget equality/overflow, asymmetric paired comparators, exact zero/one-minor-unit bounds, sparse heterogeneous cancellation above 2^53, shared resample arithmetic, negative cash and both interval miss penalties. A deterministic 104-origin/30-debtor persistent-shock stress case uses the eight-block floor. It is not a nominal-confidence calibration experiment.

A new 400-origin, 200-invoice, 30-debtor synthetic case asserts all deterministic/statistical interval gates while admission/inference/promotion remain withheld. Ten open invoices rotate through each week, giving 4,000 exposure rows and the same 400-by-30 bootstrap grid. The original 400-origin/30-invoice numerical case is retained and does not establish launch support. Another case adds real late cash receipts with advanced observation/evidence and label version under identical protocol/predictions, asserts changed actual/score/bounds and failure of a formerly passing point assessment, and retains supersession/withdrawal and prior hashes. The older metadata-only restatement cases establish binding behaviour only; they are not cash-correction evidence.

No full package/Turbo test, build, install, generator, database, server, browser, native, SSH or calibration campaign ran in this worker checkout. All authored tests remain UNEXECUTED here. Only bounded file syntax, exact worktree-config ESLint and isolated source analysis are permitted on Minis. Actual command results and pushed commit/remote equality are recorded in the coordinator handoff. The parent owns integrated Maxis checks, whole-assessment resource admission, method-assumption review and any eventual native-history evidence. No product acceptance is claimed.

Bounded source QA observed here: all nine changed TypeScript files transpiled with zero syntax diagnostics and passed the exact worktree ESLint configuration with zero errors/warnings. Isolated no-emit analysis of those roots and their 30-file domain graph reported zero diagnostics, using the actual domain schema files plus an in-memory schema export surface and the existing stableStringify signature; no workspace/Prisma build is implied. An isolated scalar check of the actual Wilson/feasibility functions agreed with exhaustive covered-count enumeration for all N <= 520 and blocks 1/5/13 (zero mismatches), found first N=246 for block 1 and none for 5/13, and returned the expected 81/82-debtor budget distinction. No bootstrap or assessment was run by that check. The frozen method descriptor and bootstrap implementation bytes match the assigned base. git diff --check passed. There are 56 API cases and five schema cases authored in normal discovery; none is claimed as an executed suite.
