# Point-in-time Finance schedule calculation

W09 supplies a bounded, deterministic calculation foundation. It is deliberately machine-only: no route, UI, database, reader, provider ingestion, grant admission, writer or learned model is added. The owning code is api/src/services/finance-schedule; its supported doorway is the exported function with an explicit caller-authorised input manifest. The fictional fixture below exercises that doorway. Authoritative complete financial readers have not landed, so this module cannot be exposed as a live schedule. No central Clients–Finance evaluation is checked by this source delivery.

## Public interfaces

Import contracts from @nessie/schemas/finance-schedule or the explicit root barrel exports. The coordinator owns package subpath and focused Turbo registration after integration. Import these machine interfaces from api/src/services/finance-schedule/index.ts:

| Interface | Contract |
| --- | --- |
| calculateFinanceSchedule(input, calendar) | FinanceScheduleInput plus trusted FinanceScheduleCalendar → FinanceScheduleOutput |
| createIntlFinanceScheduleCalendar() | Node ICU/tzdb adapter reporting its actual installed tzdbVersion |
| getFinanceScheduleCapability(capability) | Typed FinanceScheduleCapability → calculation_only, unsupported or unavailable |
| FinanceScheduleError | Structural code only; supplied financial/client values are never included |

createFinanceScheduleOracleInput(tzdbVersion), in fixture.ts, returns the bounded fictional A–E oracle. It performs no CRM, UOA, financial-reader or provider call. Do not put its values into live client context. A supported direct source call after the normal package build is:

~~~ts
const calendar = createIntlFinanceScheduleCalendar()
const input = createFinanceScheduleOracleInput(calendar.tzdbVersion)
const result = calculateFinanceSchedule(input, calendar)
// Fictional GBP 320.00 and EUR 100.00 separately; no currency-free total.
~~~

All exchanged values are strict plain JSON, except the trusted calendar dependency. Unknown properties refuse, including CRM names/turnover/lifecycle, pipeline, learned dates, risk, arbitrary adjustments and FX quotes. Money uses the landed finance-money decimal-string catalogue, settlement precision and 18-integer-digit bound. There is no default currency. At most 1,000 documents, 10,000 events, 100 sources and 100 buckets are accepted; out-of-range aggregates refuse. No floating money arithmetic or balance clamping is used.

The schema exports its input/output, date/instant/sequence, capability, coverage, population, source, document, event, scenario, bucket, contribution, partition, exclusion and currency-total schemas, with inferred types where consumed. Constants pin contractual-calendar-v1, linked-credit-active-allocation-v1, gross-dispute-minus-active-splits-v1 and the bounded limits. The existing exact-money catalogue version is returned separately. Root barrel exports are explicit.

## Caller responsibilities and population

The pure function receives an already authorised population. It cannot authenticate a caller, prove membership, check a grant, resolve DeepCRM, register disclosure lineage or reauthorise a saved result. basis: caller_authorised is an explicit interface precondition, never permission evidence. Never expose this function to untrusted client payloads as an admission endpoint.

The reader must use the existing selected-team guard, admit every included financial source/document and disclose only permitted identifiers and coverage. It must supply a manifestId/version, exact documentIds/sourceIds, selected_team_accessible scope, explicit coverage and optional exact FinanceClientRef filter. The kernel checks set equality and duplicate IDs; omitted manifests fail. A successful page is not complete population evidence. The reader must establish complete pagination, required financial components and one generation per source, then freeze the admitted input. No hidden counts or denied-record placeholders belong in this manifest. A reader unable to prove completeness supplies partial or unavailable coverage.

Each document pins a local documentId, exact sourceDocumentId, canonicalDocumentId, immutable FinanceEconomicAuthority, sourceId and generation. Canonical economic identities include the issuer and canonical writer ledger, independent of issuer configuration version. Native/provider mirrors must be resolved by the owning reader to that canonical identity; duplicate economic identities refuse instead of contributing twice. Unknown mirror correlation requires incomplete source coverage, not a guessed deduplication match. Current display client associations never change economic ownership or settlement beneficiary attribution.

Every event pins eventId, source/document IDs, generation, version, effectiveAt, knownAt and native committedSequence. Sources pin originCommittedSequence; all native sources share one committed origin sequence, and duplicate writer/issuer source namespaces refuse. Provider sources require null sequences and do not claim a distributed snapshot. The same source generation must match every document/event. A mismatched generation refuses. A reader changing generation while paging must retry or report incomplete coverage before invoking the kernel.

Separate source components are mandatory for principal, payment, credit, dispute and association. Each supplies state, effectiveThrough, knownThrough, committedSequence and exact eventIds, including explicitly empty streams. Event manifests must match the actual component events. Native component watermarks must cover the origin sequence; both time watermarks must reach the cutoff. stale, partial and unavailable never become complete because a principal list succeeded. The caller's immutable snapshot/coverage evidence is essential: this calculator cannot detect records the reader omitted from a falsely declared complete manifest.

The future ledger/reader still owns accepted line correction capacity, immutable economic debtor/issuer compatibility, beneficiary attribution, provider authority, concurrency, disclosure and revision admission. This calculator validates supplied snapshots and arithmetic only. It creates no second identity, authorisation, CRM or sharing system.

## Time and version rules

scheduleAsOfInstant is canonical UTC with exactly three millisecond digits. Event eligibility requires effectiveAt ≤ cutoff, knownAt ≤ cutoff and native committedSequence ≤ originCommittedSequence. Equal cutoff time does not override the committed-sequence fence. A receipt effective Monday but first known Friday is excluded from Tuesday's original result. Friday is a different input/run; it cannot mutate the prior result. Readers must preserve original snapshots/digests and label any later corrected view as a restatement.

Principal, dispute and association streams select the highest eligible version. Duplicate stream versions refuse. Payment/credit allocations retain individual identities and immutable reversal links. Selection and exclusion manifests retain event IDs and reasons. This module does not generate future-cash labels or count receipts in learned outcomes, so it cannot double-classify an opening receipt as a learned future collection.

Calendar dates are validated Gregorian YYYY-MM-DD strings, including leap years. businessDate is derived from the exact cutoff by the trusted calendar dependency in the declared IANA timeZone and tzdbVersion. iso8601-calendar-v1 is explicit. The supplied tzdb must equal the dependency version; an unavailable version/timezone refuses. The Node adapter uses an explicit ISO calendar, Latin digits and timeZone, never the browser or host default timezone. Historical reproducibility requires retaining the specified tzdb runtime or supplying a trusted adapter for that exact version; there is no silent current-tzdb fallback.

Buckets are contiguous ordered half-open local date intervals. IDs are unique, start is less than end, the first starts on businessDate and each next start equals the prior end. Due today remains today for the full business date. Due before businessDate is overdue; date equal to a bucket end belongs to the next interval, or is outside the horizon at the final end. Missing dates remain unplaced. These are contractual calendar intervals, distinct from the landed 168/720/2160 elapsed-hour learned horizons; those constants are not reused for this calculation.

## Financial history and partition

Principal events carry the exact opaque sourceDocumentVersion, issued/draft/void/evidence_only status, exact gross and contractual dueDate. Drafts, voided documents and evidence-only records do not contribute. Under this correction version, issued gross/currency/due date are immutable across later revisions; direct total edits refuse. Native destructive void after recorded issuance also refuses. A reader with another correction basis must keep that source unavailable rather than translate it into a guessed adjustment.

Payment and credit events carry action allocate/reverse, allocationId, settlementDocumentId/version, amount, explicit disputedReduction or null, and reversesEventId or null. Only complete active allocated values reduce gross. Unallocated credit, bank evidence, source refunds and correction-credit issuance do not enter as extra reductions. A reversal names the exact original allocation, with the same kind, source, settlement document/version, amount and split, a later version and compatible effective/known/committed order. Missing originals, duplicate allocation IDs, changed reversal amounts and double reversal refuse. Reversed allocations remain in history/exclusion output. Reversal does not replenish issued-credit correction capacity.

Outstanding = original gross − active allocated payments − active allocated credits, using calculateFinanceBalance. Negative amounts, mixed-currency allocations, overallocated debt and impossible dispute capacities are data errors. A GBP 120 principal plus only 50 of an incomplete payment stream produces no exact 70 outstanding claim.

The dispute stream explicitly supplies disputedGross under gross-dispute-minus-active-splits-v1. This is gross disputed exposure before the supplied active allocations, not a provider's unexplained current disputed outstanding. A source exposing only current dispute state must prove and normalise that basis, including versioned corrections and splits, or remain incomplete. An explicit zero dispute event is required; absence is not inferred as zero.

Known active splits reduce disputed and undisputed capacity separately. Outstanding is then partitioned once: disputed first, followed by remaining undisputed overdue, dated inside one bucket, dated outside or unplaced. Disputed exposure retains dateStatus as secondary metadata and is never also counted overdue. GBP 100 overdue with 40 disputed and a 20 undisputed payment yields 80 outstanding = 40 disputed + 40 overdue. Missing source split makes the entire remaining partition unresolved and the schedule partial; it does not guess that an allocation paid either portion.

## Completeness and reproducibility

| Output state | Meaning |
| --- | --- |
| complete | Proven admitted population and all required financial streams; every partition resolved |
| complete_zero | The same complete evidence, with zero outstanding or no contributing obligations |
| partial | Incomplete population/components, missing required state, or unresolved dispute split |
| stale | Required time watermarks no longer cover the requested cutoff, or explicit stale source state |
| unavailable | No usable source calculation or explicitly unavailable admitted population |

A contribution with incomplete required components has null outstanding and partition. Any incomplete required source/population suppresses all aggregate currency totals: reconciliation is incomplete with currencies: null. There is no numeric exact remainder for an unknown omitted component. Complete contributions from an explicitly partial population may be shown as known individual facts, never as a complete population total. A fully covered but unknown dispute split can retain exact outstanding while allocating it to unresolved; the run remains partial.

Output pins target, selected organisation/team, population, source/component watermarks, original cutoff, calendar/tzdb/rules, buckets, policy versions, scenario and a SHA-256 inputDigest. The digest uses recursively sorted object keys and preserved array order over the validated input; it is a reproducibility commitment, not a permission token or equivalence proof for differently ordered manifests. Contributions include canonical/source document anchors, principal and source-document versions, selected event IDs, exact original currency, contractual/schedule dates, date state and partition. Exclusions retain authorised document/event IDs and structural reasons. Currency totals reconcile outstanding to the exclusive categories with no mixed-currency total. Strict output validation checks numeric reconciliation and rejects false complete-zero or completeness claims.

Team-wide scope includes explicitly unassigned associations. A client filter compares only the exact reviewed FinanceClientRef identity, independent of current labels, names or resolver availability. A complete known-unassigned record is excluded from an exact client view, while remaining included in team scope. Missing association coverage/state prevents exact completeness instead of silently losing debt.

## Scenarios and unsupported outputs

An optional scenario contains scenarioId, version, authorSubject, authoredAt and explicit document/principalVersion/expectedDate assumptions. This version supports date assumptions only. It preserves contractualDueDate and observed events while setting a separate scheduleDate; target becomes assumed_receivables. Unknown, excluded, duplicate or stale-version assumption targets refuse. Returning to scenario: null reproduces the observed contractual result. The pure function never mutates input, invoice, CRM or a saved scenario. Saved scenario permission/revocation checks remain the future reader's responsibility.

FX reporting is explicitly unavailable. No rate is accepted, no conversion is attempted and EUR is never treated as GBP at 1.0. An exact dated known rate/provenance/rounding contract is a later prerequisite. FORECAST-004's positive conversion is therefore unimplemented and unchecked. cash_amount_prediction, learned_collection_date, learned_risk and commercial_pipeline return typed unsupported capability states. They are not inferred from user text, customer turnover, lifecycle or arbitrary CRM fields. No issue/send/pay/provider-write capability is enabled.

## Focused verification handoff

Owned package files are packages/schemas/src/__tests__/finance-schedule.test.ts and api/test/finance-schedule{,-time}.test.ts, with api/test/finance-schedule.fixture.ts as their shared fictional helper. They are inside the existing ordinary package test globs. The coordinator owns test:finance-schedule wiring in package scripts, Turbo and focused-gates.md, plus the @nessie/schemas/finance-schedule package subpath; do not cite that task as executable before it lands. Run the registered gate through Turbo for @nessie/schemas and @nessie/api with DATABASE_URL exported and bounded concurrency.

Coverage includes the A–E oracle; dispute/payment splits and unresolved splits; negative, overallocated and oversized balances; reversal lineage; exclusion statuses; duplicate economic mirrors; exact origin sequence and known-late replay; every required coverage component; missing event/population manifests; mixed generation and cross-team scope; explicit unassigned/client filtering; Nov 7/14/21 boundaries; invalid dates/buckets; London spring/autumn cutoffs across explicit host timezone changes; pinned unavailable tzdb/timezone; isolated scenario assumptions; immutable issued principal and false output reconciliation/completeness.

The worker used Windows Minis, Node v24.17.0, installed tzdb 2026b, based exactly on e01aa6a93b35365aeb3f83489650cd73ef46b2e5. With no heavy resource reservation, only bounded source-interface calls and isolated static tooling ran. Existing Zod 3.25.76, TypeScript 5.9.3 and ESLint 10.2.0 were read from the installed checkout; no dependency installation, application dist output, server or DB was used. The source-interface loader transformed owned TypeScript in memory using Node hooks, with a 256 MiB heap. Isolated strict/no-unused/no-unchecked-index TypeScript used 384 MiB; ESLint used the assigned worktree's repository configuration with 256 MiB. The exact committed revision and clean/push state accompany the coordinator handoff.

Observed direct interface results: the A–E totals and partitions matched exactly and repeated identically without input mutation. A partial payment stream returned partial with null exact totals/outstanding. The 100/40/20 dispute fixture returned 40 overdue + 40 disputed; unknown split returned 100 unresolved. Negative/overallocated amounts, mixed generation and canonical mirrors refused. Monday-effective/Friday-known payment left Tuesday at 120 and Friday at 100. At the exact origin, sequence 20 included the payment while 19 excluded it. Nov 7/14 starts and Nov 21 end matched half-open membership. London DST cutoffs matched the specified local date. A scenario moved only assumed placement; a reversal restored 120 with lineage. Invalid leap date and unavailable tzdb refused.

Unexecuted: committed package tests through Turbo, package builds/typechecks, SQL/transaction, live reader/API, browser/UI, provider and native checks. Authoritative readers and person-facing schedule remain downstream work, with no W09 or central acceptance claim. No UI changed, so this tranche requires no screenshots or native build. Heavy Maxis execution and final acceptance remain coordinator-owned.

## Integration refinements

The schema subpath and test:finance-schedule Turbo task are now registered in the [focused catalog](focused-gates/clients-finance.md). The canonical-only client filter excludes a document whose association state is missing, records association_unresolved, and suppresses exact aggregate/zero claims. Such an unknown association cannot put an otherwise authorised team obligation into a client contribution list. Added focused coverage remains unexecuted until the coordinator run. The public root barrel retains every source export; native input exclusions are guarded by a scan of actual native consumers.

## Integrated history and output safeguards

Each source/kind/allocationId names one immutable destination throughout the supplied history, including reversals. Distinct allocations may share one receipt; provider-local IDs require an explicit compound identity in the normaliser. Contradictory ownership refuses invalid_event_history. Exact output reconciliation also refuses association_unresolved exclusions, so a missing client association cannot be recast as complete_zero. The Intl calendar checks the CE era and supported year range rather than discarding an unrepresentable local era. Regressions live in finance-schedule.test.ts and finance-schedule-time.test.ts; package execution is required before closure.

The adapter explicitly selects Intl’s gregory calendar with a requested era, then emits the strict YYYY-MM-DD wire date. The installed ICU iso8601 formatter omits era even when requested, so requiring AD on that formatter rejected ordinary CE dates. The Gregorian fields and era follow [ECMA-402 ToLocalTime](https://tc39.es/ecma402/#sec-tolocaltime); direct checks cover year0001/0100, the proleptic1582date, current London dates and conversion beyond9999. Package calendar/DST and arithmetic cases must pass on the supported runtime.
