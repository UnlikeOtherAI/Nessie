# Employment and payroll research for the EU27 and the United Kingdom

Reviewed on 7 December 2026 for Fable. These profiles describe ordinary domestic private-sector employment. Each profile also ships as the employment reference in its country’s accounting skill. Each links the public authority for hiring, wage and hour rules, leave, payroll returns, corrections or recordkeeping. The last section of each profile gives a synthetic case to exercise and identifies inputs still needed for an operational payroll.

A date beside a rate, filing scheme or transition identifies when it applies. The review date records when the sources were checked. For older periods, use the version then in force. An annual or monthly equivalent published for international comparison cannot substitute for a national hourly, daily, weekly or multi-instalment entitlement. [Eurostat coverage and methodology](https://ec.europa.eu/eurostat/statistics-explained/index.php?title=Minimum_wage_statistics)

## Country profiles

| Jurisdiction | Decision the profile helps model |
| --- | --- |
| [Austria](../../platform-skills/finance-accounting-at/employment.md) | Sector grade, special payments and mBGM replacement |
| [Belgium](../../platform-skills/finance-accounting-be/employment.md) | Guaranteed average income, worker category and Dimona/DmfA |
| [Bulgaria](../../platform-skills/finance-accounting-bg/employment.md) | Employment register and historical BGN-to-EUR adjustment |
| [Croatia](../../platform-skills/finance-accounting-hr/employment.md) | Municipal withholding and JOPPD recipient corrections |
| [Cyprus](../../platform-skills/finance-accounting-cy/employment.md) | Six months’ continuous service and two reporting authorities |
| [Czechia](../../platform-skills/finance-accounting-cz/employment.md) | 2026 JMHZ phases and hours-based leave |
| [Denmark](../../platform-skills/finance-accounting-dk/employment.md) | Tax card, year-of-birth rule and holiday allowance |
| [Estonia](../../platform-skills/finance-accounting-ee/employment.md) | April floor change, payment-month TSD and pension choice |
| [Finland](../../platform-skills/finance-accounting-fi/employment.md) | Five-day earnings report and separate monthly employer report |
| [France](../../platform-skills/finance-accounting-fr/employment.md) | December SMIC change, Mayotte and establishment DSN |
| [Germany](../../platform-skills/finance-accounting-de/employment.md) | ELStAM, wage-tax calculation plan and insurance reports |
| [Greece](../../platform-skills/finance-accounting-gr/employment.md) | ERGANI II, APD, salary versus daily wage |
| [Hungary](../../platform-skills/finance-accounting-hu/employment.md) | Qualified job floor, 08E registration and versioned 2608 |
| [Ireland](../../platform-skills/finance-accounting-ie/employment.md) | Payday reporting, PRSI class and MyFutureFund |
| [Italy](../../platform-skills/finance-accounting-it/employment.md) | CCNL grade, UniEmens and TFR destination |
| [Latvia](../../platform-skills/finance-accounting-lv/employment.md) | Advance worker notification and prior-month adjustments |
| [Lithuania](../../platform-skills/finance-accounting-lt/employment.md) | 1-SD before work, SAM accrual and separate tax timing |
| [Luxembourg](../../platform-skills/finance-accounting-lu/employment.md) | Indexed wage classification and rolling sickness period |
| [Malta](../../platform-skills/finance-accounting-mt/employment.md) | Sector wage orders, roster-dependent leave and FS7 reconciliation |
| [Netherlands](../../platform-skills/finance-accounting-nl/employment.md) | Age and hourly floor changes across a correction deadline |
| [Poland](../../platform-skills/finance-accounting-pl/employment.md) | Payer-specific ZUS deadlines and hire-cohort records |
| [Portugal](../../platform-skills/finance-accounting-pt/employment.md) | Three territorial floors and employer-specific SCC transition |
| [Romania](../../platform-skills/finance-accounting-ro/employment.md) | REGES-ONLINE cutover and July D112 schema |
| [Slovakia](../../platform-skills/finance-accounting-sk/employment.md) | Occupation grade, regular income and 2026 sickness transition |
| [Slovenia](../../platform-skills/finance-accounting-si/employment.md) | Payday REK-O, five-day remittance and iREK correction |
| [Spain](../../platform-skills/finance-accounting-es/employment.md) | Twelve or fourteen instalments, collective agreement and tax nexus |
| [Sweden](../../platform-skills/finance-accounting-se/employment.md) | Earned holiday pay and offset versus recovery of overpayment |
| [United Kingdom](../../platform-skills/finance-accounting-gb/employment.md) | 1 April wage change, 6 April tax year and Northern Ireland terms |

## Jurisdiction and entitlement

Record the employing entity, work locations, establishment, residence, contract type, occupation, collective agreement and grade. Determine the authority for employment rights, withholding and social insurance individually. Under EU coordination a worker is generally insured under one country's legislation at a time. A posting or regular work in several states can change which one. Record the authority decision, covered period and any A1 evidence. A change of home address alone cannot establish the new payroll treatment. A UK–EU case requires a separate coordination assessment. [Your Europe employer registration and cross-border insurance](https://europa.eu/youreurope/business/hiring-managing-staff/social-security-health/registering-employer/index_en.htm)

The EU working-time baseline generally includes 11 consecutive hours of daily rest, an average weekly limit of 48 hours including overtime, and four weeks of paid annual leave. The implementing law, reference period, permitted exceptions and agreement govern the worker's actual entitlement. Treat leave as hours, working days, calendar days or weeks as specified, with a dated roster to translate between them. [Working Time Directive, articles 3–7 and 16–22](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A32003L0088)

Employment particulars include remuneration components, payment frequency and working arrangements. Preserve which terms were communicated, their effective date and proof of delivery. For family leave, keep entitlement, protected absence, wage continuation, state benefit, reimbursement and notice separately. The EU work-life balance directive covers paternity, parental and carers’ leave. The national implementation supplies eligibility and payment rules. Family-benefit calculations remain outside the verified cases here. [Transparent and Predictable Working Conditions Directive, articles 4–6](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32019L1152) [Work-life Balance Directive, articles 4–8](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32019L1158)

## Inputs and outputs for Fable

| Question | Data or behaviour needed | Example that distinguishes the rules |
| --- | --- | --- |
| Which rule version applies? | Store the legal effective interval, publication or retrieval date, source, scope, currency, unit and version of the calculation or form. Preserve the version selected for a completed run. | A French employee earns November and December hours on different SMIC rates. A Romanian correction can concern a month before the July D112 revision. |
| Which dates drive the work? | Represent service period, regular and actual payday, hire or end event, tax period, filing cutoff and remittance due date separately. Record local time, working-day calendar and published extensions. | Slovenia ties REK-O to payday and gives a separate payment interval. An Irish monthly statement can become the return after pay has already been reported. |
| What may be counted as wages? | Classify each earning, benefit, supplement and deduction for the particular floor, tax base, insurance base, holiday base and payer. Preserve eligibility, caps and rounding at the level the authority specifies. | A Spanish annual salary in 14 payments and an Italian social insurance daily base need different treatment from an hourly wage floor. |
| Who pays during an absence? | Track scheduled work, payable days, qualifying service, earlier spells, certification status, employer liability, authority benefit and reimbursement. Maintain only the evidence required for the payroll decision. | Luxembourg's 77th sickness day can occur before the month-end change of payer. Slovakia's rule depends on whether the spell started before 2026. |
| What has actually happened? | Distinguish a prepared return, authorised submission, technical delivery, authority acceptance or rejection, payment and settlement. Store the external reference and response. Reconcile person-level totals to the employer return. | A Belgian Dimona IN does not complete a DmfA. A Finnish earnings report does not complete the separate employer report. |
| How is a prior period changed? | Keep the original accepted version, affected employee and period, corrective method, changed values, filing reference and payment difference. Use the appropriate cancellation, replacement, supplementary or year-to-date procedure. | An incorrect UK leaving date can require a different route from incorrect year-to-date pay. A Latvian correction for last month and one for an older month can follow different instructions. |
| When does an obligation end? | Store the legal reason and dates, notice, outstanding leave and compensation, final pay, documents, authority deregistration and retention trigger separately. | The Austrian insurance end date can differ from the last shift. Polish personnel record retention depends in part on the employment cohort. |

## Verification boundary

These documents identify workflows, dated examples and source material. They have not been used to calculate a real worker’s pay, qualify a filing interface or establish compliance for an individual case. No live employee records or authority submissions were used. Some national portals provide only public narrative guidance. Published XML schemas, provider credentials, test acknowledgements, local agreements, and all rates, caps and exemptions in force for a particular pay period require separate verification.

For a first calculation case, choose one establishment, worker category, agreement, schedule and pay date. Reconcile gross pay, each deduction, employer cost and net pay against the competent authority’s examples or an independently checked local payroll. For a filing case, additionally verify the schema, deadline, acceptance response and correction lifecycle with synthetic records in an authorised test environment. A filing acknowledgement establishes only the outcome it explicitly reports.
