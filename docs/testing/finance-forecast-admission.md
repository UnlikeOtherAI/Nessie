# Frozen cash-amount assessment foundation

This W10 module is machine-only. It assesses supplied frozen evidence and exact cash metrics. It neither trains nor serves a model, grants authority, consumes a holdout durably, or enables a Finance capability. Production inference and promotion always return unavailable. W10 is not complete, and all 117 central acceptance cases remain unchecked.

The accepted contract is [forecasting](../plans/2026-11-07-clients-finance/forecasting.md), its [decisions](../plans/2026-11-07-clients-finance/decisions.md), and [architecture](../plans/2026-11-07-clients-finance/architecture.md). Authoritative financial readers and matured permitted labels do not yet exist. This foundation supplies no route, database schema, provider operation, UI, model job or cross-team pool.

## Supported interfaces

The root @nessie/schemas barrel explicitly exports these symbols from packages/schemas/src/finance-forecast-admission.ts:

- FINANCE_FORECAST_ADMISSION_VERSION, FINANCE_FORECAST_THRESHOLDS and FINANCE_FORECAST_EXPRESSIONS.
- FinanceForecastProtocolSchema / FinanceForecastProtocol.
- FinanceForecastArtifactSchema / FinanceForecastArtifact / FinanceForecastCellArtifact.
- FinanceForecastBoundarySchema / FinanceForecastBoundary.
- FinanceForecastAssessmentSchema / FinanceForecastAssessment / FinanceForecastWithholdReason.

The service entry point api/src/services/finance-forecast-admission/index.ts exports assessFinanceForecastAdmission, FinanceForecastAssessmentInput, freezeFinanceForecastProtocol, digestFinanceForecastValue, FinanceForecastAdmissionError, createIntlFinanceForecastCalendar and FinanceForecastCalendar. Other modules separate protocol, boundary, calendar, source/label validation and metrics. Every code file is below 500 lines.

The supported call is assessFinanceForecastAdmission({ protocol, boundary, calendar, readArtifact }). The function parses and recursively freezes a detached protocol, checks the current trusted boundary, and only then invokes readArtifact(frozenProtocol). Missing protocol fields, wrong campaign bindings, missing registry proof, multiple candidates, previously inspected holdouts, revoked training use and changed source generations refuse before that callback. A callback failure returns artifact_unavailable without its private error text. A caller must not preload final labels or metrics before this preflight.

The boundary argument is a trusted server integration input. Its verified status is an assertion from that future adapter, not a signature or credential authenticated by this pure function. Do not expose it as browser, agent or model JSON. Fixture snapshots can exercise comparisons but cannot establish authority or durable holdout uniqueness. The current result schema cannot represent available inference or promotion even when supplied assertions are fabricated.

## Frozen protocol and artifacts

Version cash-admission-v1 pins one organisation/team, campaign and holdout; one candidate/model hash; training manifest and data-use scope/generation; exact temporal train/validation/holdout blocks; approved financial feature definitions; source contracts and generations; contractual and historical-delay baseline definitions and overdue policies; cohort definitions; per-cell population, cohort-membership and prediction hashes; exact weekly origins; all thresholds and executable expressions; and the prespecified debtor/time-block method hash, block length, seed, repetitions and minimum independent support.

The feature allowlist contains opening outstanding, contractual due date, past allocated cash, past credits and disputed amount. References and digests contain no copied UOA/CRM profiles, names, emails or relationship text. Semantic approval and source truth remain reader responsibilities. A timestamp beside a fabricated feature is not proof of point-in-time history.

Each cell is one original currency and one of 7d, 30d and 90d. Horizons are exactly 168, 720 and 2160 elapsed UTC hours, with [origin,end) membership. Exact-end events are excluded. Events at origin count only after the pinned opening source sequence. Receipts already included in opening exposure cannot also count as future cash. Repeated invoice identity must retain its debtor, source and currency inside the cell. Source IDs are scoped by the single selected team.

The population manifest includes every eligible opening invoice, including unpaid/partial exposure and credit, reversal and dispute flags. Positive opening exposure and full source/population coverage are required. The target sums allocated receipts and subtracts linked receipt refunds/reversals for those opening obligations. Linked prior receipts may explain refunds during the outcome window; they do not themselves become new cash. Credits change opening exposure only. Unapplied money and later invoices have no target entry. Negative net cash is preserved. The reader must prove economic event identity, eligibility and allocation lineage; event references alone do not establish those facts.

Labels carry immutable versioned event and receipt manifests. Candidate and both baselines must have identical row keys, population, features, currency, horizon and label hashes. Prediction rows are hashed before final access separately from the later label hashes, permitting unchanged predictions to be restated against corrected labels. Hashing reuses @nessie/db stableStringify and SHA-256; array order is significant. Money conversion reuses the exact finance-money minor-unit helpers. Sums and comparisons use bigint, without floating monetary ratios or FX aggregation.

Completeness requires every source at every origin, a stable generation across pagination, an effective watermark through the outcome endpoint, a known-time watermark through the observation cutoff, and immutable coverage evidence. The observation lag is at least 14 calendar days, or the source's longer requirement. It preserves the outcome endpoint's local wall clock in the pinned timezone/tzdb. A lag alone is never coverage. The exact ICU/tzdb version must match. Feature known/effective times and baseline fitting may not reach beyond their origin; historical-delay fitting is strictly earlier. Candidate fitting may not pass its frozen training cutoff.

## Metric assessment and withholding

A cell reports point and interval80 separately. Assessable means supported deterministic metrics can be inspected; it never means admitted, calibrated, statistically useful or available. Withheld means those prerequisites are insufficient or inconsistent. Each output's admission is always withheld. The top-level promotion and inference fields are always unavailable; learnedDates, learnedRisk and pipeline are always unsupported. withdrawalRequired is a conservative instruction to withdraw any prior associated admission, not a storage mutation or a claim that this foundation previously admitted anything.

Missing cells, immature labels and incomplete feeds withhold their own currency/horizon without converting missing inputs to zero. Artifact-wide campaign, authority, training-use and schema failures refuse the artifact. Aggregate metrics sum invoice predictions/actuals at each weekly origin before measuring absolute error. Origin weights are equal within each currency, with no cross-currency total. Signed aggregate bias and cumulative absolute error remain separately inspectable. MAE is stored exactly as absoluteErrorSums / maeDenominator.

| Gate | Frozen expression or prerequisite |
| --- | --- |
| Launch support | At least 26 weekly matured origins, 200 distinct invoices including unpaid cases, 30 distinct debtors and 180 days of pre-origin evidence with complete history coverage |
| Each baseline | 100 × candidate absolute-error sum <= 95 × baseline absolute-error sum |
| Material cohort | At least 50 distinct invoices and 10% of that currency's evaluated opening exposure; repeated origin exposures contribute to the amount denominator, not the distinct invoice count |
| Each material cohort/baseline | 100 × candidate absolute-error sum <= 105 × baseline absolute-error sum; failure withholds the whole cell conservatively |
| Signed bias | 100 × abs(sum prediction - sum actual) <= 5 × abs(sum actual) |
| Zero actual | Sum prediction must equal zero |
| Zero baseline error | Candidate must also have zero error, plus an independent usefulness decision; that decision is unavailable in v1 |
| Paired confidence | One-sided 95% lower bound above zero against each baseline, with the frozen debtor/time procedure and at least 2,000 resamples; unsupported in v1 |
| Interval coverage | Dependence-aware 95% coverage interval wholly within 75–85%; unsupported in v1 |
| Interval score | Mean candidate score no worse than the declared baseline on the same labels |

Small cohorts report insufficient_evidence and no cohort regression conclusion. Material-cohort comparisons are deterministic summaries, with no client-specific confidence or score enabled. Per-invoice interval endpoints are summed into the frozen origin interval definition; this arithmetic makes no claim that a sum of marginal intervals has 80% joint coverage. That claim would require the separate coverage gate. Missing interval endpoints withhold intervals independently of point metrics.

At alpha = 0.2 the interval score is upper - lower + 10 × max(lower - actual,0) + 10 × max(actual - upper,0). Its primary basis is Gneiting and Raftery, [Strictly Proper Scoring Rules, Prediction, and Estimation, section 6.2, equation 43](https://sites.stat.washington.edu/raftery/Research/PDF/Gneiting2007jasa.pdf). [Forecasting: Principles and Practice, chapter 5](https://otexts.com/fpp3/toolbox.html) supplies temporal evaluation and benchmark context. These sources do not establish the product's numerical launch thresholds or a valid debtor/time resampling method for this population.

No confidence estimator is implemented. Available evidence variants are unavailable and unsupported, never passed. Even a parsed claim with many resamples and claimed independent blocks remains confidence_method_unsupported. Evidence below the frozen support/repetition specification also reports insufficient_support. There is no IID bootstrap, normal approximation, seed-derived confidence bound or assumption that 26 overlapping origins are independent. Consequently deterministicGatesPassed omits statistical confidence/coverage and cannot promote either output. The synthetic dependence tests prove refusal, not confidence-estimator validity.

## Campaigns, corrections and revocation

Before the first final-label or metric access, a durable registry must atomically bind one untouched holdout to exactly one frozen candidate/protocol. Registration must precede both access timestamps. Store its immutable access audit and consume the holdout even when evaluation fails. The pure function checks a trusted receipt's consistency; it cannot prevent two processes from fabricating or replaying receipts. No in-memory registry is supplied.

A corrected-label evaluation keeps the same protocol, candidate, prediction/population/feature/baseline/cohort hashes and campaign. It advances labelVersion, names the previous assessment and label-manifest hashes, and requires a trusted correction-evidence hash. The prior assessment remains preserved. An outcome-informed model, feature, cohort, baseline or threshold change cannot reuse that binding: it needs a new untouched matured holdout. This module supplies no sequential or multiple-candidate promotion policy.

Training-use permission is separate from viewer access. Compare the frozen generation at training start and commit, plus current generation/full training-scope permission and every current source generation/contract at assessment. Denial, revocation or unavailable authority prevents artifact access; mixed ingestion generations prevent scoring. Future training, prediction serving, saved outputs, queued delivery and exports must recheck the real current authority and withdraw parameters when any training-use source is revoked. Filtering visible rows cannot remove learned influence. None of those durable effects is implemented here.

## Focused checks and parent wiring

Written test paths:

- packages/schemas/src/__tests__/finance-forecast-admission.test.ts: strict version/field, threshold, feature/privacy, pooling and availability refusals.
- api/test/finance-forecast-admission.test.ts: protocol freeze before final access; registry/campaign refusals; source and training-use revocation; deterministic replay; overlapping/repeated support refusals; label completeness/maturity; population/hash/currency alignment; cold starts; exact threshold/zero rules; negative refunds and origin/end ties; independent horizons/intervals; material cohorts; corrected-label withdrawal; London spring/autumn observation-lag boundaries.

The parent owns package/Turbo task registration, focused-gates documentation, any schema package subpath, and the audited native-input exclusions. Only explicit root-barrel exports were added here. Do not run native bundles merely because this browser/API schema barrel changed; parent wiring must apply the repository's changed-input rules. Under an approved Maxis resource reservation, register and execute these files through Turbo with DATABASE_URL exported and the repository's bounded concurrency. This worker did not change a shared gate, evaluations.md, build-progress.md, package configuration or native exclusion.

Before campaign promotion/inference, the parent still needs authoritative point-in-time financial readers and immutable event history; permission-backed training populations; matured complete labels; durable protocol/artifact storage and transactional consumed-holdout registry/access audit; authenticated current authority and generation readers; a justified, reviewed, executable dependence method with synthetic dependence/insufficient-support tests; independent zero-baseline usefulness authority if used; training/serving/delivery revocation fences; and the dependent real user flows. Do not map this result to available Finance capabilities.

## Verification record — 8 November 2026

Environment: Minis, Windows, Node 24.17.0. Worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-22832783, branch t3/finance-forecast-admission, initially clean at exact base 8db9ace690a9cfec9b0beb19073faad82df87a5d. The final commit is identified in the coordinator handoff. Maxis verification remains coordinator-owned at 13ca6d20b4dc4cdbfbde576557fbe20697584693 and was not touched.

exec_command was denied. Node REPL fs/execFile performed bounded source work. TypeScript 5.9.3, Zod 3.25.76 and ESLint 10.2.0 were loaded read-only from the existing install; this worktree has no node_modules. No native ChatterBox tools were available, and no identity or reservation was fabricated. The existing local Unslop skill was read; gh api lacked authentication.

Executed source checks: isolated no-emit TypeScript diagnostics over the owned modules and tests, using an in-memory schema barrel and declarations for existing DB/calendar interfaces; file-scoped ESLint using this worktree's actual config and existing installed parser/plugins; syntax transpilation; git diff --check; and direct exported-interface smokes. No files were emitted by these checks. The isolated typecheck is not a workspace build/typecheck or dependency-integration result.

The direct smoke loader transpiled only the source closure in memory, used the existing shared stableStringify function extracted from its source, and took synthetic fixture builders from the test file without invoking node:test or a package test runner. The final bounded batch completed 21 checks, followed by exact London lag checks, a full-support missing-interval check, opening/end sequence checks, omitted-receipt refusal and mixed-pagination-generation refusal. An earlier larger smoke batch reached its 25-second deadline without returning a result; the final smaller batch completed successfully. Exact observed outputs include:

| Direct interface case | Observed output |
| --- | --- |
| Complete synthetic 26-origin / 200-invoice / 30-debtor replay | candidate error sum 0; contractual 520000; historical 520000, all GBP minor units; MAE denominator 26; bias 0; deterministic checks true; both admissions withheld with confidence_unavailable; inference/promotion unavailable |
| Invalid protocol / missing registry / revoked training / consumed holdout / changed feature | readArtifact never invoked; respectively invalid_protocol, campaign_proof_missing, training_use_revoked, holdout_consumed, campaign_mismatch |
| Claimed dependence evidence with one independent time block | confidence_method_unsupported and insufficient_support; no confidence bound |
| Lag elapsed but coverage partial | coverage_incomplete; metrics null |
| Repeated single debtor | debtorCount 1; supportPassed false |
| Exactly 5% MAE improvement / one minor unit worse | true / false |
| Zero actual with nonzero prediction | biasPassed false |
| Zero-error baseline | zero_baseline_usefulness_unavailable |
| Linked cash refund | actualMinor -1000; predictedMinor -1000; biasPassed true |
| Opening receipt and exact-end receipt beside a later receipt/refund | actualMinor -1000; signedBiasMinor 0; opening/end cash excluded |
| Declared eligible receipt omitted from label | coverage_incomplete |
| Different pagination end generation | source_generation_changed |
| Full support with a missing candidate interval | point assessable; interval80 withheld; admissions remain withheld |
| Very wide interval on small synthetic population | 2/2 origins covered; scorePassed false |
| Exactly 5% material-cohort regression / one minor unit worse | true / false |
| Missing 90d cell beside supplied 7d cell | 7d metrics retained; 90d metrics null with coverage_incomplete |
| Corrected labels | same protocol hash; supersedes previous assessment; withdrawalRequired true |
| Artifact callback failure | artifact_unavailable with no supplied exception text |
| London 14-calendar-day lag, 1 ms before / exact local-clock boundary | spring false/true; autumn false/true; installed tzdb 2026b |

The 25 API tests and four schema tests were written and typechecked but not executed as package suites. No install, dependency build, package/Turbo suite, DB/migration, server, browser, native app, CI or real-source/model evaluation ran. No screenshot is applicable to this machine-only change. Source checks and synthetic smokes do not complete FORECAST-009–014 or any other central case.

## Integrated gate

The coordinator registered test:finance-forecast-admission on @nessie/schemas and @nessie/api through Turbo. Use the [Clients–Finance catalog](focused-gates/clients-finance.md) with DATABASE_URL exported. The schema’s star export preserves every listed symbol and is covered by the native-consumer audit; no separate schema subpath is needed. This registration does not change unavailable promotion/inference or supply the missing confidence method. Integrated package execution remains pending.
