# Independent review of native GB/CZ invoice rules

**Disposition: retain the unavailable writer boundary.** The bounded 2026 domestic completed B2B policy preserves explicit refusals. Its accepted evidence is not yet sufficient for an enabled country-valid issue/correction flow. Three source defects need correction, and four integration obligations need executed evidence. None establishes a live financial vulnerability: the reviewed rules deliberately return `issueReadiness: unavailable`.

This is an independent source and official-source review for the coordinator. It is not lawyer/accountant/regulator approval, runtime admission, migration acceptance, a rendered-PDF inspection or product completion.

## Revision, ownership and method

- Reviewed Nessie revision: **04326aad9d217e0b3d147ddd325bed2319a2ab0a**. All source locations below refer to that revision, not a later coordinator integration.
- Assigned absolute worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-0bedbf6f`.
- Branch: `t3/review-native-finance-rules`; initial `git status --porcelain=v1` was empty; initial HEAD exactly matched the requested revision. Origin is `ssh://git@build1-rafiki270/UnlikeOtherAI/Nessie.git`.
- Writing scope: this report only. No product source, tests, shared wiring, canonical migration, central acceptance/progress/release audit or another report changed.
- Read the repository AGENTS.md, the assigned native-build/native-wave2/architecture/implementation/operations plans, country annex, native rules/render/ledger/access guides, focused Clients–Finance catalog, testing standard, relevant UI/design/navigation guidance and migration standard. Applied the local Unslop skill at `C:/Users/ondre/Projects/nessie-skills/skills/unslop/SKILL.md`.
- Host: Windows Minis. Unified shell execution failed with OS access denied. Node filesystem reads and hidden `execFile` Git/rg calls supplied read-only inspection and scoped Git checks. No dependency installation was needed.
- Official sources were consulted on **2026-11-08** using connected public fetch tools. Where those tools rejected statutory XML or returned only the e-Sbírka application shell, unauthenticated read-only HTTP fetched the official XML/JSON text. No browser, taxpayer/provider mutation or private identity read was used.
- No package/Turbo/build/generate/DB/server/browser/native/SSH job ran here. Existing authored tests were inspected, not executed. Proposed cases below are unexecuted recommendations. The parent owns Maxis execution, real authority/storage/delivery flows and PDF/browser evidence. ChatterBox registration/inbox/resource evidence is unavailable and is not claimed.

## Ranked defects within the advertised envelope

P1 means fix before enabling the affected capability. P2 means correct the supported-case contract or wording before its publication. These priorities describe the candidate's release risk, not an already enabled service.

| ID | Priority | Finding | Exact source |
| --- | --- | --- | --- |
| R01 | P1 | Czech VAT decreases report a settled recognition-period status without recipient-effort evidence. | [correction.ts](../../../../api/src/services/finance-native-rules/correction.ts), lines 38–44 and 157–159; existing final retention test |
| R02 | P2 | Czech credit labels describe reduction amounts as the resulting corrected amounts. | [content.ts](../../../../api/src/services/finance-native-render/content.ts), lines 25 and 85–134 |
| R03 | P2 | The UK 14-day election is assumed rather than represented in accepted facts. | [particulars.ts](../../../../api/src/services/finance-native-rules/particulars.ts), lines 96–98; [commercial facts](../../../../packages/schemas/src/finance-native-rules.ts) |

### R01 — distinguish the Czech correction event from the recognition-period trigger

The ordinary agreed reduction has at least two relevant events: the fact causing the correction and the reasonable efforts to put the corrective document at the recipient's disposal. The former determines the corrective taxable event; the latter determines the reporting period for an ordinary decrease requiring a corrective document. [C1, §42(3),(5),(6)]

The implementation chooses `recognitionDate = eventDate` for every Czech VAT correction. It requires a VAT-period end relative to that date and returns `taxRecognitionPeriodPending: false`, although the input has no actual effort date, attempt or recipient-availability evidence. `recognition: requires_recipient_availability_efforts` is truthful, but conflicts with the period being marked known. The last API retention case explicitly expects this false value.

**Source-derived counterexample, not an executed product result:** agreement/event 2026-11-30; corrective document prepared 2026-12-01; first reasonable effort on 2026-12-02. The event is in November; the ordinary decrease's reporting period follows December efforts. Present input can accept November's period end with no efforts at all. This is a semantic evidence defect even though preflight performs no VAT-return mutation.

**Correction:** separate corrective taxable-event date/period from recognition date/period. Before qualifying efforts exist, keep recognition pending. Retain the event-period retention floor independently; do not rename it a proven recognition period. A supported recorded-evidence interface must bind the actual effort to the exact corrective document/version, recipient, occurrence time and immutable attempt. Failed/unknown attempts must retain their actual evidence; the rule must not invent success.

**Required cases:** event and effort in different months; no effort; preparation/issuer download only; failed/unknown attempt; later recovered qualifying effort; supplied recognition period inconsistent with the recorded trigger. Assert that no tax-accounting success is claimed and that retention never shortens. Recheck UK pending-refund behavior alongside this change. Parent owns the source fix and actual execution.

### R02 — label Czech reductions as reductions

The Czech renderer uses `Opravený základ` and `Opravená daň` for positive credited magnitudes. For an original net 100.00/tax 21.00 and a reduction net 20.00/tax 4.20, these labels appear beside **20.00/4.20**, although the resulting corrected amounts are **80.00/16.80**. The original-versus-credit table makes the ambiguity particularly clear. The generic positive `Celkem` total supplies no explicit reduction direction.

The rules result correctly states `displayDirection: reduction`, but the renderer input does not consume it. The default title `Dobropis` helps, yet a free title override and empty accepted statements remain permitted. Czech §45 requires the differences, not labels that present those differences as the new balances. [C1, §45(1)(g–k)]

**Correction:** use `Snížení základu daně`, `Snížení DPH` and `Celkové snížení` for positive magnitudes, or an equally unambiguous signed-difference presentation. For non-VAT credits use ordinary amount language without suggesting VAT is charged. Preserve a visible credit/reduction identity when a custom title is present. A country adapter must also print the actual corrective event date; an original supply date alone does not establish §45(1)(k).

**Required cases:** the 100/21 → 80/16.80 example; full credit; final residual; non-VAT credit; custom title and empty statements; Czech and English locales. Read the exact HTML/PDF text and inspect the generated artifact. This finding is from source labels; no PDF was rendered or viewed in this review.

### R03 — record the UK tax-point election rather than silently assuming it

For every GB VAT invoice issued within fourteen days of supply, the validator requires the invoice date as tax point. HMRC expressly permits an election not to apply that rule; then the basic tax point applies. Ordinary domestic Ltd status does not establish the election. The facts have no election/basis field, and the supported-envelope guide does not explicitly exclude an opted-out issuer. [U5]

**Source-derived example:** completed supply 2026-11-01, invoice made available 2026-11-10, issuer has elected out. The actual 1 November tax point is refused, while an entered 10 November point can satisfy the current shape. A trusted service cannot faithfully represent this issuer's ordinary case.

**Correction:** add an explicit dated issuer tax-point basis/election with accepted evidence. The current bounded policy may admit the usual 14-day method and refuse the elected-out method explicitly pending its supported variant. Do not coerce the actual tax point. Unknown election cannot become a silently asserted default. Keep the 14-day tax-point rule distinct from the ordinary 30-day invoice obligation.

**Required cases:** same-day issue; days 14/15 and 30/31; ordinary method, elected-out and unknown basis; month/year boundary; actual availability later than planned. Registration validity must cover the resulting accepted supply/tax-point/issue dates. No broader special-tax-point support is requested.

## Integration obligations that already block release

These are missing foundations/interfaces at this base, not findings that the pure renderer or a UUID itself grants an effect. Native-wave2 already identifies several of them. Keep them separate from deliberate future jurisdiction expansion.

### I01 — persist the legal evidence, then render required particulars from it

Country facts require `issuerContact`, Czech register entry and a Czech responsibility reference. `FinanceNativePolicyEvidence` retains a commitment and selected outputs but not those original facts. The current native document DTO persists content, issuer configuration, calculation, policy references and an evidence hash; the candidate Prisma document has no dedicated original legal-input/evidence or retained-render/availability record. Its issuer business schema has no contact/register-entry fields.

The renderer accepts the frozen issuer/content/calculation plus optional free accepted statements. Its issuer block prints name/address/registration arrays, but it never reads `facts.issuerContact` or `facts.czechRegisterEntry`; `acceptedText.statements` may be empty. An otherwise rules-accepted GB invoice can therefore lose the required contact information, and a Czech commercial invoice can lose its commercial-register entry. Genuine IČO/DIČ strings do not substitute for the latter. [U1; C2, §435]

**Required interface:** retain the strict accepted original input and policy result, with their hash versions, immutable document/operation references and commercial-profile version. Add a typed server-owned country-to-render composition that preserves contact, Czech register entry, supply/tax-point/correction dates, classification and required wording. It must use issue-time snapshots, not the current CRM/configuration. Do not solve this by silently packing untyped extra facts into the six policy-reference fields or by expecting a human to copy required text into an optional statement.

**Acceptance:** rules → retained immutable evidence → actual renderer → authenticated readback, for both countries and VAT statuses. Required particulars must survive CRM rename/denial, issuer revision, association remap and restart; changing a required accepted fact must change its commitment. The output must remain reproducible without fetching a current company or human profile.

Relevant source: [document contracts](../../../../packages/schemas/src/finance-native-ledger-documents.ts), [render contract](../../../../api/src/services/finance-native-render/contract.ts), [render validation](../../../../api/src/services/finance-native-render/validate.ts), [Prisma candidate datamodel](../../../../api/prisma/schema.prisma), [ledger guide](../../../testing/finance-native-ledger.md).

### I02 — preparation, electronic issue and customer availability need separate evidence

Matching `plannedAvailabilityDate` to the proposed issue date is a preparation constraint. It proves neither electronic transmission nor that the exact bytes became available to the customer. An issuer's own authenticated download does not prove either. UK electronic invoice guidance identifies the issue date by customer transmission/availability. Czech law requires timely reasonable efforts for invoices and corrections; it does not demand proof that the customer read a message. [U6, §§3.2,4; C1, §§26,28(11),42(5)]

The existing literal `legalIssueEventRequired: customer_availability_or_transmission` usefully names an unmet obligation. It is not an event receipt. The country preflight's unavailable state must survive the transaction kernel; atomic numbering/receipt commit alone cannot be labelled legally completed electronic issue.

**Required interface:** immutable preparation and actual availability/effort evidence, tied to document identity/version, exact artifact hash, intended recipient, channel/evidence source, actual occurrence date/time and outcome. Use an already supported authorised recorded-evidence workflow. This assignment does not authorise an email, public portal/link or new sharing channel.

**Acceptance:** prepare without delivery; issuer download; agreed recipient but failed transmission; response loss after accepted transmission; later recovery; actual availability crossing a tax-point/deadline/month boundary. Recover the same obligation, number and attempt. A planned date must not be used to backdate a later actual issue. Czech reasonable-effort evidence and successful delivery must remain distinguishable.

### I03 — a responsibility UUID is not two linked signature records

The Czech input requires one `accountingResponsibilityReference` UUID. Shape validation cannot prove its target exists or that it covers the accounting transaction and posting responsibilities. The Accounting Act permits linked records, but requires an unambiguous link; its signature concept is stronger than an automatically attached identifier. [C3, §§11(1)(f),33a(3),(4),(8),(10)]

**Required interface:** resolve the reference to retained, authenticated responsibility/signature evidence for each required role under the issuer's accounting procedure. One person may fulfil both roles when genuinely authorised; store the two responsibilities accurately. Bind it to document/transaction, signing act, stable responsible subject and occurrence time. Do not copy UOA names, email, membership or profiles. The native `operationId` is the trusted operation reference; preserve the actual opaque current human-authority carrier at admission. Neither UUID fabricates that carrier.

**Acceptance:** arbitrary/missing/cross-team responsibility reference; identifier-only record; one role missing; valid shared person with both responsibilities; separate responsible persons; changed/revoked authority after a wait; retained proof after issuer changes. Do not add a mandatory scanned signature/stamp to every VAT PDF as a shortcut.

### I04 — retention floors need an enforcing store, holds and readable originals

The computed ordinary floors are directionally correct: GB company period +6 years, with its VAT-record floor; CZ accounting period +5 and VAT period +10. Taking the maximum and retaining independent hold state is conservative. These dates are minimums, not deletion eligibility. [U9,U10; C1 §35; C3 §§31–32]

At this base there is no executed proof that native structured evidence, original legal input, responsibility records, exact issued bytes, attempts and exports survive those periods or a team/archive lifecycle. Parent-reported SQL execution of thirteen candidate tables is not that proof; the candidate remains unapplied/unaccepted canonical history for this review. The 321 unrelated baseline drift differences must not be repaired by this report or counted as native acceptance.

**Required behavior:** preserve the longest applicable period and active holds; extend for unpaid claims/warranties/proceedings and other applicable circumstances. Czech unpaid claims require the specific §32(3) extension through the first accounting period following payment, rather than an immediate release of a generic hold on payment. GB multi-period records, late returns and compliance checks also need supported extensions. Retain authenticity, integrity, legibility, authorised authority export and backup/restore evidence, including foreign-storage obligations where applicable.

**Acceptance:** exact GB/CZ floor dates; later explicit extension; independent hold; unpaid CZ claim settled after the ordinary floor; restoration of exact bytes/evidence; archive survival; denied unauthorised download; authorised historical export without current CRM substitution. No expiry job or cleanup may erase unknown attempts or duplicate barriers to make recovery appear successful.

## Supported-case assessment and conservative refusals

| Topic | Source assessment | Parent verification still needed |
| --- | --- | --- |
| Company and recipient particulars | Nonempty legal names, addresses, business bill-to and dated VAT status are required. These are supplied commercial facts, not registry verification. Scheme regexes prove only shape. A country/legal-form enum does not prove the full incorporated name. | Accepted full legal name and scheme-specific evidence; real seat/contact/register entry; all required fields in output. |
| UK limited-company disclosure | The annex correctly distinguishes invoices from business letters/order forms/websites. Current 2015 regulations require the registered name on invoices; additional registration jurisdiction/number/registered-office particulars apply to the latter surfaces. Absence of Companies House number alone is not a universal invoice defect. [U1–U3] | Verify the full registered name. If a later supported sending flow creates a business letter, its owning template must carry its own applicable particulars. Do not expand this review into a new messaging feature. |
| Recipient VAT/DIČ | A UK domestic full VAT invoice does not universally require the customer's VAT number. Czech allocated DIČ must be present; nonallocation is distinct from unknown. A non-VAT Czech company's DIČ does not establish VAT-payer status. [U4; C1 §29] | Same-team permitted source and accepted identifier; the current UK unknown-identifier refusal is a stricter product prerequisite, not a universal legal claim. |
| Registration dates | Issue preflight checks validity across supply and issue; correction refuses changed/expired VAT status. This is appropriately conservative for this version. | Persist actual dated classification/evidence and re-admit current issuer. Do not claim that a regex or null valid-through proves registration forever. |
| Completed supply and deadlines | CZ supply-before-or-on-issue narrowing handles the admitted ordinary service rule; UK has the election gap R03. Current 15/30-day calendar caps and 2026 restriction do not claim exceptions or holiday extensions. [U5; C1 §§21,28] | Real accepted event dates and boundary cases. Unknown default due triggers must remain unresolved; explicit agreed dates/terms through sixty days are product bounds. [U11; C2 §§1963–1964] |
| Six non-VAT currencies | Both countries admit GBP/EUR/USD/CZK/JPY/KWD independently of editable default. JPY uses zero decimals, KWD three, others two. Domesticity does not follow from currency. | Exact roundtrip and rendered currency amounts; no invented FX or mixed-currency sum. |
| Standard VAT currencies | Only GBP in GB and CZK in CZ are admitted. Foreign VAT is refused even when an FX object is supplied. This truthfully limits implemented local-tax evidence; it is not a law prohibiting foreign invoice currencies. [U12; C1 §29(1)(l)] | Local-currency VAT totals and pinned rates in current output. Foreign VAT needs a separate implemented local-summary/FX proof before expansion. |
| Czech base/group rounding | The cent-representable discounted base prevents an extra preliminary base-rounding stage. Line half-up and group agreement form a deliberately narrow product intersection. §37 and the official rounding note do not prove every generic line/discount policy lawful; §146(3) forbids successive rounding. [C1 §37; C4; C5] | Independent small-decimal oracles, ties and multi-line cases; never replace a failed country check with an adjusted preview or a whole-crown VAT total. |
| Original-linked credits | Original evidence is reevaluated under its pinned policy. Complete unique prior line/component state, positive net, exact original quantity/extent and cumulative capacity are checked. New actor context is separate from original context. Country bounds refuse tax errors, increases and status changes. [U7,U8; C1 §§42,45] | Canonical immutable original lookup, current actor admission, complete cumulative credits including unallocated/refunded ones, transaction locks and race/replay tests. Snapshot preflight alone cannot prove capacity. |
| Credit versus cash | Refund/allocation reversal does not restore correction capacity. Actual UK refund/offset is separate from preparing a credit; unknown recognition stays pending. [U7,U8] | Real original-authority refund/offset evidence and the supported recognition continuation. Never infer a payment or replacement invoice from the credit. |

### Partial residuals: truthful narrowing, with one multi-line proof obligation

The refusal of net 0.01 against original net 0.03/tax 0.01 is a conservative policy choice. The generic proportional deltas alone do not satisfy the native original-rate/current-reduction/remaining-base intersection. Full 0.03/0.01 recovery remains available. CZ 1.03/0.22 → 1.00/0.21 → final 0.03/0.01 and ordinary 100 → 20 → 80 preserve exact residual components. Equality of quantity to original extent is intentional for an agreed price reduction; quantity-return corrections are a different unsupported case.

Do not describe `correction_rounding_unsupported` as “this credit is illegal.” Suggested person-facing meaning is “This partial credit is not supported by the current rounding rules. Your draft is saved.” Any full-credit option must be separately reviewed; refusal must not automatically credit/reissue or move payments.

One useful unexecuted multi-line oracle: original Czech bases **0.03, 0.03, 0.02**, taxes **0.01, 0.01, 0.00**, total **0.08/0.02**. Fully credit the first two lines: credit **0.06/0.02**, remainder **0.02/0.00**. Both original and remainder agree with their grouped taxes; separately multiplying the credit base gives **0.01**. The current source checks the remaining category and is predicted to accept the exact **0.02 difference**.

This is **not assigned as a statutory arithmetic defect**: §45 calls for differences between original and corrected amounts. It exposes why “every credit total equals rounded rate × reduction total” must not be claimed indiscriminately or added as a blind rejection. Parent should freeze the intended line/category difference interpretation, add this case and its partial/prior-credit variants, and retain an external country-specific oracle. The present one-line examples do not settle that multi-line interpretation by themselves.

## Deliberately unsupported cases and future work

These are not defects merely because the first writer refuses them:

- Other legal forms, consumer/public-sector supply, NI territorial cases, cross-border/non-established supplies, advances, instalments, continuous supply and special regimes.
- Reduced/zero/exempt/reverse-charge or inclusive/multi-component VAT, conditional discounts and foreign VAT/local-currency FX evidence not implemented by this version.
- Tax-only/zero-net corrections, tax errors, increases, bad-debt relief, destructive void/replacement, issued-credit reversal and changed registration.
- Future issue/correction dates beyond the 2026 source version. The seven-calendar-year Czech outer limit does not admit a 2033 operation under a 2026-only policy.
- Unknown statutory receipt/acceptance due-date triggers, longer payment terms or deadline exceptions without their own supported evidence.
- Automatic owner-country suggestion, filing, bank execution, public sharing and optional Xero/provider transfers.

Bounds should remain explicit in schemas, guidance and truthful failure wording. No requested correction here weakens them or claims all-country support.

## Exact coordinator follow-up

1. Fix R01–R03 in their owning source, tests and guides; preserve original rule/evidence versions. For any changed rendering semantics, follow the renderer-version contract; do not regenerate issued historical bytes under a new layout and call them the old artifact.
2. Integrate I01–I04 with the assigned transaction/evidence owner before enabling financial effects. Retain the immutable economic debtor separately from reviewed CRM associations. Do not add a UOA identity/profile/membership mirror.
3. Add cases through normal schema/API discovery, using existing `test:finance-native-rules`, `test:finance-native-render`, `test:finance-native-ledger` and relevant access gates. Parent owns package/subpath/barrel/Turbo/catalog/native-scope wiring. This report adds no new task or root configuration.
4. Execute the focused graph on reserved Maxis with the actual exclusive exported `DATABASE_URL`, `TZ=UTC`, hosted test ring and required force/cache discipline. Record exact revision, cases executed and skips. Reconcile pristine-versus-post-candidate drift before canonical migration admission.
5. Exercise the real native invoice/correction doorway, protected readback/download and failure/recovery flows, and inspect final GB/CZ invoice/credit PDFs. Browser/rendering UI suites remain local-only, never CI. Build native apps only if their own changed inputs require it.
6. Keep country preflight acceptance, current canonical human/delegated authority, native committed economic effect, actual legal availability/effort and protected response delivery as separate evidence. Preserve operation IDs, original opaque authority, immutable attempts, keys and failures.

No product verification is marked complete by this report.

## Official sources actually consulted

All were read on **2026-11-08**. Dates below are the returned source's version/publication/update dates, not inferred legal approval. Statutory XML/JSON was used where the connected reader did not expose text. The initially checked 2008 UK trading-disclosure regulations are revoked; the findings use their current 2015 successor.

| ID | Official source and version consulted |
| --- | --- |
| U1 | [GOV.UK invoice contents](https://www.gov.uk/invoicing-and-taking-payment-from-customers/invoices-what-they-must-include), current page; no revision date displayed in retrieved text. |
| U2 | [GOV.UK company stationery](https://www.gov.uk/running-a-limited-company/signs-stationery-and-promotional-material), current page; no revision date displayed in retrieved text. |
| U3 | [2015 company trading disclosures, Part 6 XML](https://www.legislation.gov.uk/uksi/2015/17/part/6/data.xml), regulations 24–26; returned document modified 2026-08-10, Body restriction date 2026-07-16. |
| U4 | [VAT Regulations 1995, regulation 14 XML](https://www.legislation.gov.uk/uksi/1995/2518/regulation/14/data.xml), full VAT particulars; returned document modified 2026-08-04, Body restriction date 2026-07-29. |
| U5 | [HMRC VATTOS5235](https://www.gov.uk/hmrc-internal-manuals/vat-time-of-supply/vattos5235), 14-day rule, opt-out and separate 30-day duty; manual updated 2025-04-08. |
| U6 | [VAT Notice 700/63](https://www.gov.uk/guidance/electronic-invoicing-notice-70063), §§3–6, electronic issue/agreement/integrity/storage; updated 2022-05-26. |
| U7 | [VAT Regulations, regulation 15C XML](https://www.legislation.gov.uk/uksi/1995/2518/regulation/15C/data.xml), note contents/provision/deadline; returned document modified 2026-08-04, Body restriction date 2026-07-29. |
| U8 | [HMRC Brief 6 (2019)](https://www.gov.uk/government/publications/revenue-and-customs-brief-6-2019-changes-in-accounting-for-vat-after-prices-are-altered/revenue-and-customs-brief-6-2019-changes-in-accounting-for-vat-after-prices-are-altered), published 2019-07-17; refund/offset and credit timing. [VAT Notice 700](https://www.gov.uk/guidance/vat-guide-notice-700), §§17.5,18.2.5–6, updated 2026-06-25; line rounding/original rate. |
| U9 | [GOV.UK company/accounting records](https://www.gov.uk/running-a-limited-company/company-and-accounting-records), current page, six-year company floor and longer circumstances; no revision date displayed in retrieved text. |
| U10 | [VAT Notice 700/21](https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021), §§2.4,3–4; updated 2024-03-18. |
| U11 | [GOV.UK late commercial payments](https://www.gov.uk/late-commercial-payments-interest-debt-recovery), current receipt/supply and agreed-terms guidance; no revision date displayed in retrieved text. |
| U12 | [HMRC foreign-currency transactions](https://www.gov.uk/guidance/foreign-currency-transactions-vat-and-tour-operators), updated 2018-06-18, sterling summary/FX rules. [VATREC12030](https://www.gov.uk/hmrc-internal-manuals/vat-trader-records/vatrec12030), manual updated 2025-01-16, penny rounding. |
| C1 | [VAT Act 235/2004 Sb.](https://e-sbirka.gov.cz/sb/2004/235/2026-01-01), §§21,26,28,29,34,35,37,42,45; official metadata identifies 2026-01-01 through 2026-12-31. [Metadata](https://e-sbirka.gov.cz/sbr-externi/dokumenty-sbirky/%2Fsb%2F2004%2F235); official fragment pages 0,1,2 read through the endpoint below. |
| C2 | [Civil Code 89/2012 Sb.](https://e-sbirka.gov.cz/sb/2012/89/2026-01-01), §§435,1963–1964; official metadata identifies 2026-01-01 through 2026-12-31; official fragment pages 1 and 6 read. |
| C3 | [Accounting Act 563/1991 Sb.](https://e-sbirka.gov.cz/sb/1991/563/2026-01-01), §§11,31–33a; official metadata identifies 2026-01-01 through 2028-01-09; official fragment page 0 read. |
| C4 | [Financial Administration rounding explanation](https://financnisprava.gov.cz/cs/financni-sprava/novinky/novinky-2019/vypocet-dph-a-zaokrouhlovani-od-1-10-2019), published 2019-10-14. Its old reduced rates do not establish current rates; the 21% ordinary calculation and payment-rounding distinction are the relevant portions. |
| C5 | [Tax Procedure Code 280/2009 Sb.](https://e-sbirka.gov.cz/sb/2009/280/2026-01-01#par_146-odst_3), §146(3); official metadata starts 2026-01-01 and returned no end date; official fragment pages 0 and 1 read. |

Reproducible official Czech text endpoint:
`https://e-sbirka.gov.cz/sbr-externi/dokumenty-sbirky/{encodeURIComponent('/sb/YYYY/NUMBER')}/fragmenty?cisloStranky=N`.
Read each record's `staleUrl`, `xhtml` and effective consolidation metadata. This report did not substitute a third-party legal checklist for those clauses.

## Review self-check

The findings concern ordinary supported cases or explicitly named integration prerequisites. The UK invoice/correspondence distinction and multi-line Czech difference example are deliberately not overstated as legal defects. Existing conservative residual and foreign-VAT refusals remain intact. Current `operationId` semantics are preserved; a “receipt” in older prose cannot turn it into a human-admission UUID.

Only this Markdown report is delivered. Whitespace, relative-link existence, exact changed-file scope and Git push/readback checks are the worker's verification; package/DB/render/browser/native acceptance remains unclaimed.
