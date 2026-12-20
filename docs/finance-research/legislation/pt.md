# Portugal (PT) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Research & verification date:** 20 December 2026 (`2026-12-20`)
> **Primary scope:** Tax year 2026 (including **Orçamento do Estado 2026**, *Lei n.º 73-A/2025, de 30 de dezembro*, **IRC multi-year cut**, *Lei n.º 64/2025, de 7 de novembro*, **Decreto-Lei n.º 212/2026, de 4 de novembro** retroactive IRS cut, **Decreto-Lei n.º 97/2026** non-resident IMT & moderate-rent IRS/WHT, **Lei n.º 62/2025** VAT Groups, **Decreto-Lei n.º 126-B/2025** SNC thresholds, **Decreto-Lei n.º 127/2025** SCC payroll cycle, and **Decreto-Lei n.º 35/2025** EU SME VAT scheme). **OE 2027 status (20 Dec 2026):** parliamentary decree sent to the President on **15 Dec 2026** — *not yet promulgated in Diário da República*; its 1-year extensions for PDF QES and Accounting SAF-T are flagged throughout as **pending promulgation**.
> **Existing Nessie baseline:** Cross-referenced with [finance-accounting-pt/SKILL.md](../../platform-skills/finance-accounting-pt/SKILL.md) and [finance-accounting-pt/employment.md](../../platform-skills/finance-accounting-pt/employment.md) (last checked 7 December 2026).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO 3166-1 alpha-2 / EU Code** | `PT` |
| **Currency** | Euro (`EUR`, `€`), minor unit 2 decimals |
| **Calendar / Tax Year** | 1 January – 31 December (companies may adopt a different 12-month accounting/IRC period via prior AT notification under CIRC Art. 8) |
| **Tax Authority** | **Autoridade Tributária e Aduaneira (AT)** — [portaldasfinancas.gov.pt](https://www.portaldasfinancas.gov.pt) / [info.portaldasfinancas.gov.pt](https://info.portaldasfinancas.gov.pt) |
| **Social Security Authority** | **Segurança Social (ISS, I.P.)** — [seg-social.pt](https://www.seg-social.pt) |
| **Commercial & Entity Registry** | **Instituto dos Registos e do Notariado (IRN)** / *Portal da Justiça* — issues NIPC, *Certidão Permanente* |
| **Statistics Authority (Intrastat / IES)** | **Instituto Nacional de Estatística (INE)** — *WebInq* portal ([ine.pt](https://www.ine.pt)) |
| **Statutory Retention Period** | **10 subsequent calendar years** for VAT records, accounting books, and supporting documents (CIVA Art. 52; CIRC Art. 123); **5 years** for working-time records (Labour Code Art. 202); capital-goods records counted from the last CIVA Art. 51 adjustment period |
| **Data Protection / Official Gazette** | **Diário da República** — [diariodarepublica.pt](https://diariodarepublica.pt) |

### Statutory Identifier Formats & Validation Algorithms

| Identifier | Regex | Length / Prefix Rules | Check-Digit Algorithm |
| --- | --- | --- | --- |
| **NIF** (*Número de Identificação Fiscal* — individuals & entities) | `^[1-9]\d{8}$` (strict prefixes below) | 9 digits. First digit/prefix: `1, 2, 3` = resident individuals; `5` = legal entities (NIPC); `6` = public administration; `8` = sole trader (*ENI* legacy); `45, 70, 71, 72, 74, 75, 77, 78, 79, 90, 91, 98, 99` = non-residents, estates, funds, special entities. | **Mod-11**: multiply first 8 digits by weights `[9, 8, 7, 6, 5, 4, 3, 2]`, sum, `r = sum % 11`, `check = (r < 2) ? 0 : 11 - r`. Must equal digit 9. |
| **NIPC** (*Número de Identificação de Pessoa Coletiva*) | `^(5\d{8}|6\d{8}|7[01245789]\d{7}|9[0189]\d{7})$` | 9 digits; identical check-digit algorithm to NIF (corporate entities typically start with `5`). | Same **Mod-11** check as NIF. |
| **EU VAT Number** (*Número de IVA intracomunitário*) | `^PT\d{9}$` | Prefix `PT` + 9-digit NIF/NIPC. Validate active EU status via VIES. | Strip `PT`, apply NIF **Mod-11**. |
| **NISS** (*Número de Identificação da Segurança Social*) | `^[12]\d{10}$` | 11 digits. Common prefixes: `10`/`11` = individuals (beneficiaries); `20`/`21` = employers/legal entities. | **Prime-weight mod-10**: multiply first 10 digits by `[29, 23, 19, 17, 13, 11, 7, 5, 3, 2]`, sum, `check = 9 - (sum % 10)`. Must equal digit 11. |
| **ATCUD** (*Código Único de Documento*) | Printed: `^ATCUD:[A-Za-z0-9]{8,}-[1-9]\d*$` · SAF-T `<ATCUD>`: `^[A-Za-z0-9]{8,}-[1-9]\d*$` | **Printed/PDF label** carries literal prefix `ATCUD:` + AT series validation code (min 8 alphanumeric chars) + `-` + sequential doc number (immediately above AT QR code). **SAF-T `<ATCUD>` XML element** stores the **bare `<Code>-<Seq>` value without the `ATCUD:` prefix**. | Validated by AT series registration web service (*Comunicação de Séries*). Never invent or reconstruct a missing ATCUD. |
| **IBAN** | `^PT50\d{21}$` | 25 chars (`PT50` + 4-digit bank + 4-digit branch + 11-digit account + 2-digit NIB check). | Standard ISO 13616 mod-97 = 1 (plus domestic NIB mod-97). |

### Territorial Tax Regions (`taxRegion`)

Portugal has **three distinct territorial tax regimes** that MUST be stored separately on every entity, establishment, invoice, and employee:

| Tax Region | ISO/Internal Code | IVA Rates (Normal / Int. / Red.) | IRC Standard / SME First €50k | Derrama Estadual / Regional (above €1.5M / €7.5M / €35M) | IRS Regional Discount | SMN 2026 (14 mo.) |
| --- | --- | --- | --- | --- | --- | --- |
| **Mainland** (*Continente*) | `PT-CONT` | **23% / 13% / 6%** | **19% / 15%** (12.5% Interior/Startups) | **3% / 5% / 9%** (*Estadual*) | Baseline (0% discount) | **€920.00** |
| **Azores** (*R.A. Açores*) | `PT-AC` | **16% / 9% / 4%** | **13.30% / 10.50%** (startup & PME micro/small/med **8.75%**) | **2.4% / 4.0% / 7.2%** (*Regional*) | **30%** lower than Mainland (DLR 2/1999/A) | **€966.00** |
| **Madeira** (*R.A. Madeira*) | `PT-MA` | **22% / 12% / 4%*** | **13.30% / 10.50%** (startup **8.75%**) | **2.1% / 3.5% / 6.3%** (*Regional*) | **30%** lower than Mainland (DLR 17/2026/M) | **€980.00** |
| **Madeira Free Zone / CINM** (*Zona Franca*) | `PT-MA-CINM` | **22% / 12% / 4%*** | **5%** on qualifying profits (licensed through 2033; strict substance rules; Pillar Two QDMTT applies to MNEs ≥€750M) | Reduced/capped per CINM regime | N/A (corporate regime) | **€980.00** |

> \* **Madeira Reduced IVA Note:** Madeira lowered its reduced IVA rate from 5% to **4%** effective 1 October 2024; in 2026 it remains **4%**. (Verify any legacy template still referencing 5%.)

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax — IRC (*Imposto sobre o Rendimento das Pessoas Coletivas*)

Under **Lei n.º 64/2025, de 7 de novembro** (multi-year corporate rate reduction trajectory, alongside **OE 2026** *Lei n.º 73-A/2025, de 30 de dezembro*):

| Parameter | 2025 Rate | **2026 Rate** | Legal / Scope Notes |
| --- | --- | --- | --- |
| **Standard IRC (Mainland)** | 20% | **19%** | **Lei n.º 64/2025** trajectory: **19% (2026) → 18% (2027) → 17% (2028+)** (CIRC Art. 87) |
| **SME & Small Mid Cap (first €50,000 taxable profit, Mainland)** | 16% | **15%** | First €50k taxed at **15%**; excess above €50,000 taxed at standard rate (**19%** in 2026) |
| **Certified Startups / Interior SMEs (first €50,000)** | 12.5% | **12.5%** | EBF Art. 41.º-B / Startup Law |
| **Standard IRC — Madeira & Azores** | 14.0% / 14.7% | **13.30%** | 30% regional reduction on 19% Mainland rate |
| **SME First €50,000 — Madeira & Azores** | ~11.9% / 11.2% | **10.50%** (startup **8.75%**) | 30% reduction on 15% PME / 12.5% startup. **Azores (EBF Art. 41.º-B n.º 5):** cuts PME micro/small/medium to **8.75%** on the first €50,000 |
| **Madeira CINM (ZFM)** | 5% | **5%** | Qualifying international activities, substance/job creation caps; guaranteed for licensed entities through **31 Dec 2033** |
| **Derrama Municipal** | Up to 1.5% | **Up to 1.5%** | Set annually by each municipality on taxable profit; may offer exemptions/reduced rates for small turnover or local investment |
| **Derrama Estadual (Mainland)** | 3% / 5% / 9% | **3%** (€1.5M–€7.5M), **5%** (€7.5M–€35M), **9%** (>€35M) | Progressive slice surcharge on taxable profit; apportioned to regions if permanent establishments exist in Madeira/Azores (CAAD/Supreme Court jurisprudence) |
| **Derrama Regional — Madeira** | 2.1% / 3.5% / 6.3% | **2.1% / 3.5% / 6.3%** | Same €1.5M / €7.5M / €35M thresholds |
| **Derrama Regional — Azores** | 2.4% / 4.0% / 7.2% | **2.4% / 4.0% / 7.2%** | Same €1.5M / €7.5M / €35M thresholds |

#### Tributações Autónomas (CIRC Art. 88 — Autonomous Taxation on Specific Expenses)

Levied independently of taxable profit (note **OE 2026 relief**: the +10 pp tax-loss surcharge under Art. 88(14) is **waived** if the taxpayer recorded taxable profit in at least one of the 3 prior periods and met filing duties, or is in its start-up period or the 2 following periods):

| Expense Category | Acquisition Cost / Scope | **2026 Rate** |
| --- | --- | --- |
| **Passenger cars — combustion / non-qualifying hybrid** | < €37,500 | **8%** |
| | €37,500 to < €45,000 | **25%** |
| | ≥ €45,000 | **32%** |
| **Passenger cars — 100% Electric (BEV)** | ≤ €62,500 | **0% (exempt)** |
| | > €62,500 | **10%** |
| **Passenger cars — qualifying PHEV / NGV** | < €37,500 / €37.5k–€45k / ≥ €45,000 | **2.5% / 7.5% / 15%** |
| **Representation expenses** (*despesas de representação*) | Meals, travel, hospitality offered to clients/suppliers | **10%** |
| **Per diems & own-car mileage** (*ajudas de custo / km*) | Not re-invoiced to clients | **5%** |
| **Undocumented expenses** (*despesas não documentadas*) | General / exempt entities | **50% / 70%** |
| **Bonuses & severance to managers/directors** | Qualifying variable/termination thresholds | **35%** |
| **Payments to blacklisted jurisdictions** | Non-EU/EEA low-tax list | **35% / 55%** |

#### Key IRC Regimes & Incentives

- **Participation Exemption (CIRC Art. 51):** Full exemption (0% CIT on incoming dividends & qualifying capital gains; 0% WHT on outbound dividends) if beneficiary holds **≥10%** of share capital or voting rights continuously for **≥1 year** (12 months), subsidiary is subject to and not exempt from a qualifying CIT (not blacklisted), and neither is under tax transparency.
- **SIFIDE II (R&D Tax Credit):** Base rate **32.5%** of qualifying R&D expenses + incremental rate **50%** of increase over average of prior 2 years (combined up to **82.5%**). Incremental credit capped at **€1,500,000**. Unused credits carry forward for **12 tax years** (expanded from legacy 8 years). Technical/financial application filed with **ANI** (*Agência Nacional de Inovação*) by end of **May** following the tax year.
- **Remote Work Expense Deduction (OE 2026):** Compensations paid to employees for additional telework expenses are tax-deductible up to **15%** of personnel expenses, with an additional **10% tax enhancement** (*majoração*) in IRC.
- **Pillar Two / Global Minimum Tax (RIMG):** Transposes EU Minimum Tax Directive (2022/2523) for MNE groups with consolidated revenue **≥€750M**, imposing a **15% effective tax rate floor** (QDMTT, IIR, UTPR). Directly impacts large groups operating in Madeira CINM (5% headline rate).
- **Corporate Filing & Payment Deadlines (Calendar-Year Entity):**
  - **Modelo 22 (Annual IRC Return):** Due **31 May** of the following year (frequently extended into June by ministerial dispatch; payment of final balance due with return).
  - **Pagamentos por Conta (Payments on Account):** 31 July, 30 September, and 15 December.
  - **IES / DA (*Informação Empresarial Simplificada*):** Due **15 July** of the following year (consolidates annual accounts, fiscal annexes, INE stats, and Banco de Portugal reporting; must reconcile to Modelo 22).

---

### 2.2 Value Added Tax — IVA (*Imposto sobre o Valor Acrescentado*)

| Feature | 2026 Rule |
| --- | --- |
| **Mainland (*Continente*)** | **23%** (normal), **13%** (intermediate), **6%** (reduced) |
| **Madeira (*R.A. Madeira*)** | **22%** (normal), **12%** (intermediate), **4%** (reduced — lowered from 5% on 1 Oct 2024) |
| **Azores (*R.A. Açores*)** | **16%** (normal), **9%** (intermediate), **4%** (reduced) |
| **Art. 53 Domestic Exemption** (*Regime Especial de Isenção*) | Prior-year national turnover **≤€15,000**. Tolerance band up to **€18,750 (+25%)**: stay exempt until 31 Dec, enter normal regime 1 Jan next year. Exceeding **€18,750** ends exemption **immediately** (invoice crossing threshold must charge IVA; submit *declaração de alterações* within 15 working days). Invoice code: `M10`. |
| **EU Cross-Border SME Scheme** (*DL n.º 35/2025, de 24 de março*) | Transposes EU Directive 2020/285. Allows Portuguese SMEs to opt into IVA exemption in other EU Member States (and vice versa) if total **EU-wide annual turnover ≤€100,000** and host-state threshold is met. Removes legacy ban on organised accounting (*contabilidade organizada*) for Art. 53 eligibility. |
| **VAT Groups** (*Lei n.º 62/2025*, eff. **1 July 2026**) | Optional **Portuguese VAT grouping** regime for financially, economically, and organisationally linked entities (**≥75% capital & >50% voting rights**). Intra-group supplies disregarded/consolidated under group representative. |
| **Periodic Return Cadence (DP IVA)** | **Monthly** if prior-year turnover **≥€650,000** (or by election / statutory exclusion); **Quarterly** if **<€650,000**. Note: affected fuel suppliers transition under Law 65-2026 from January 2027. |
| **DP IVA Filing & Payment Deadlines** | Filing: **20th** of the 2nd following month (June/Q2 → **20 September**). Payment: **25th** of the 2nd following month (June/Q2 → **25 September**). (CIVA Arts. 27 & 41.) |
| **Declaração Recapitulativa** (EC Sales List) | Monthly (by **20th** of next month) for monthly VAT filers or if intra-EU supplies exceed €50,000 in a quarter; otherwise quarterly (by **20th** of 2nd month after quarter-end). |
| **Intrastat (INE WebInq)** | Monthly by **15th** of following month. 2026 thresholds: **Mainland & Azores €650,000 Arrivals / €600,000 Dispatches** · **Madeira €50,000 Arrivals / €50,000 Dispatches** · **Statistical-value threshold €6,500,000** (check INE modernisation exemptions for arrivals). |
| **FX Conversion (CIVA Art. 16)** | Use the tax-point exchange rate or the first working day of the month from prescribed sources (ECB / Banco de Portugal). SAF-T (PT) `CurrencyCode` is always `EUR`, with foreign source ISO currency and gross stored in `SourceDocuments`. |
| **VAT Corrections (CIVA Art. 78)** | Issue sequentially numbered credit/debit note linked to original; communicate via normal e-Fatura route. Downward VAT adjustment requires proof of buyer acknowledgement or reimbursement; buyer must adjust deducted input VAT by end of tax period following receipt. |

---

### 2.3 Withholding Taxes — WHT (*Retenção na Fonte*)

| Payment Type | Resident Individual | Resident Company | Non-Resident (General) | Blacklisted Jurisdiction | EU Directive / DTT Relief |
| --- | --- | --- | --- | --- | --- |
| **Dividends** | **28%** (final *liberatória*, or opt for *englobamento*) | 25% (0% if Participation Exemption) | **25%** (corporate) / **28%** (individual) | **35%** | **0%** under Parent-Subsidiary Directive (≥10%, ≥1 yr) or reduced DTT rate |
| **Interest** | **28%** (final or *englobamento*) | 25% (exempt for financial institutions) | **25%** (corporate) / **28%** (individual) | **35%** | **0%** under Interest & Royalties Directive (≥25%, ≥2 yrs) or DTT |
| **Royalties** | **16.5%** (on-account) / 25% | 25% | **25%** | **35%** | **0%** under Interest & Royalties Directive or DTT |
| **Independent Services (Cat. B)** | **23%** (standard Art. 151 professionals) / **11.5%** (*outros prestadores*, **WHT code `1519`**); *dispensa* (waiver): annual income **≤€15,000** or per-document WHT **<€25** | N/A | **25%** (if PT-sourced) | **35%** | DTT relief with Form **21-RFI** + Certificate of Residence |

---

### 2.4 Local & Transaction Taxes

| Tax | Scope & 2026 Rates |
| --- | --- |
| **IMT** (*Imposto Municipal sobre Transmissões Onerosas de Imóveis*) | Progressive real estate transfer tax payable prior to deed. **Mainland HPP (Primary Residence) 2026 general brackets:** €0–€106,346: **0%**; €106,346–€145,470: **2%** (PA €2,126.92); €145,470–€198,347: **5%** (PA €6,491.02); €198,347–€330,539: **7%** (PA €10,457.96); €330,539–€660,982: **8%** (PA €13,763.35); €660,982–€1,150,853: flat **6%**; >€1,150,853: flat **7.5%**. **Non-resident housing buyers (*Decreto-Lei n.º 97/2026*, from 25 May 2026):** **7.5% flat IMT** (subject to statutory HPP/rehabilitation carve-outs). |
| **IMT Jovem (2026)** | First HPP purchase by buyers aged **≤35** (non-dependent, tax-resident): **100% exempt from IMT + 0.8% Stamp Duty** up to **€330,539** (Mainland). Partial **8% marginal IMT** only on excess between €330,539 and **€660,982**. Above €660,982, normal table applies. Higher thresholds apply in Azores & Madeira. |
| **IMI** (*Imposto Municipal sobre Imóveis*) | Annual municipal property tax on **VPT** (*Valor Patrimonial Tributário*): urban properties **0.30%–0.45%** (set per municipality); rural properties **0.80%**; **blacklisted-jurisdiction entities 7.5%**. Temporary 3-year HPP exemption available for qualifying low-income/VPT limits (apply within 60 days). |
| **AIMI** (*Adicional ao IMI*) | Annual surcharge on aggregate residential/building-plot VPT: **individuals exempt up to €600,000** (€1.2M joint filing). Rates above threshold: **0.7%** (€600k–€1M), **1.0%** (€1M–€2M), **1.5%** (>€2M). Corporate-owned residential properties taxed from €0 at **0.4%** (or 7.5% if blacklisted entity). |
| **Imposto do Selo (Stamp Duty)** | Verba 1.1 real estate transfer / *inter vivos* real estate gift: **0.8%** of higher of price or VPT. Mortgages / credit: typically **0.6%** (>5 yrs). Verba 1.2 gratuitous transfers (inheritances/gifts): **10%** (exempt for spouse, civil partner, descendants, ascendants). |

---

### 2.5 Statutory Accounting & Audit (SNC)

Portugal transposed **Commission Delegated Directive (EU) 2023/2775** via **Decreto-Lei n.º 126-B/2025, de 5 de dezembro**, updating SNC Art. 9 and 9-B size thresholds for financial years beginning **on or after 1 January 2026** (exceeding 2 of 3 criteria moves an entity up):

| SNC Entity Category | Balance Sheet Total (2026) | Net Turnover (2026) | Avg. Employees | Prior (2025) BS / Turnover |
| --- | --- | --- | --- | --- |
| **Microentity** (*Microentidade*) | **≤ €450,000** | **≤ €900,000** | **≤ 10** | €350k / €700k |
| **Small** (*Pequena empresa*) | **≤ €5,000,000** | **≤ €10,000,000** | **≤ 50** | €4M / €8M |
| **Medium** (*Média empresa*) | **≤ €25,000,000** | **≤ €50,000,000** | **≤ 250** | €20M / €40M |
| **Large** (*Grande empresa*) | Exceeds Medium limits | Exceeds Medium limits | > 250 | Exceeds €20M / €40M / 250 |

- **Statutory Audit (ROC — *Revisor Oficial de Contas*):** Mandatory for *Sociedades Anónimas* (S.A.) and *Sociedades por Quotas* (Lda.) that exceed 2 of 3 statutory audit thresholds for two consecutive years (note the raised 2026 SNC thresholds ease audit pressure on growing SMEs).
- **Electronic Filing:** Annual statutory accounts, tax reconciliation, INE stats, and Banco de Portugal data are submitted jointly via **IES / DA** by **15 July**.
- **Retention:** 10 subsequent calendar years (digital archival permitted under DL 28/2019).

---

### 2.6 E-Invoicing, SAF-T (PT) & Fiscalization

| Requirement | Current 2026 Status & Deadlines |
| --- | --- |
| **AT-Certified Invoicing Software** | Mandatory for most resident businesses & foreign PEs (DL 28/2019). Produces RSA-SHA1 chained hashes, mandatory **AT QR code**, and **ATCUD** (`ATCUD:<Code>-<Seq>`) on every fiscal document. |
| **Monthly Billing Communication (*e-Fatura* / SAF-T PT Invoicing)** | Mandatory by the **5th of the following month** (even nil months must submit a no-invoicing declaration unless exclusively using Portal das Finanças with no active series codes). File route requires **SAF-T (PT) XML v1.04_01**; web service and Portal entry are alternative routes. |
| **Accounting SAF-T (*SAF-T Contabilidade* for IES/DA)** | **Distinct from billing SAF-T.** Under **Lei n.º 73-A/2025 (in force as of 20 Dec 2026)**: covers **2027 periods (first delivery 2028)**. **OE 2027** *(decree sent to President 15 Dec 2026 — **pending promulgation**)* proposes a 1-year extension to **2028 periods (first delivery 2029)**. |
| **B2G E-Invoicing (`CIUS-PT` / EN 16931 XML)** | Mandatory for large enterprises since Jan 2021. Transitional exemption for **micro, small, and medium enterprises (PME)** runs through **31 December 2026**; mandatory **CIUS-PT** structured XML for all B2G suppliers begins **1 January 2027** (eSPap / Portal BASE). |
| **PDF E-Invoices & QES (*Assinatura Eletrónica Qualificada*)** | Under **Lei n.º 73-A/2025 (in force as of 20 Dec 2026)**: plain PDFs end **31 December 2026** (mandatory **QES / qualified electronic seal / EDI from 1 January 2027**). **OE 2027** *(decree sent to President 15 Dec 2026 — **pending promulgation**)* proposes a 1-year extension through **31 December 2027** (QES from **1 January 2028**). |
| **B2B E-Invoicing Mandate** | No general domestic structured B2B e-invoicing mandate in 2026 (awaits EU ViDA rollout). Certified software + ATCUD + QR + SAF-T billing communication remain required. |

---

## 3. Personal Taxes

### 3.1 Tax Residency (CIRS Art. 16)

An individual is tax-resident in Portugal if either:
1. Present in Portugal for **>183 days** (consecutive or interpolated) in any 12-month period starting or ending in the tax year; OR
2. Maintains a **habitual residence** (*habitação em condições que façam supor intenção atual de a manter e ocupar como residência habitual*) in Portugal **on any day** of that 12-month period.

Split-year residency applies from the day of arrival/departure when statutory criteria are met.

---

### 3.2 Personal Income Tax — IRS (*Imposto sobre o Rendimento das Pessoas Singulares*)

> **Important Late-2026 Legislation Update:**
> - **Initial OE 2026** (*Lei n.º 73-A/2025, de 30 de dezembro*) raised all bracket thresholds by **3.51%** and set initial rates for Brackets 1–6 at **12.5%, 15.7%, 21.2%, 24.1%, 31.1%, 34.9%**.
> - **Decreto-Lei n.º 212/2026, de 4 de novembro** (under authorisation of *Lei n.º 64-B/2026, de 22 de outubro*) **further cut Brackets 1–6 retroactively to 1 January 2026** to **12.2%, 15.2%, 20.7%, 23.6%, 30.6%, 34.6%**.
> - Below is the **final authoritative 2026 Mainland IRS table** (for 2026 income filed in Modelo 3 between **1 April and 30 June 2027**). Every `parcela a abater` is verified mathematically to the cent.

| Bracket | Taxable Income (*Rendimento Coletável*, €) | OE 2026 Initial Rate | **Final 2026 Rate (DL 212/2026)** | **Parcela a Abater (€)** |
| --- | --- | --- | --- | --- |
| **1st** | Up to €8,342.00 | 12.50% | **12.20%** | €0.00 |
| **2nd** | €8,342.01 – €12,587.00 | 15.70% | **15.20%** | €250.26 |
| **3rd** | €12,587.01 – €17,838.00 | 21.20% | **20.70%** | €942.55 |
| **4th** | €17,838.01 – €23,089.00 | 24.10% | **23.60%** | €1,459.85 |
| **5th** | €23,089.01 – €29,397.00 | 31.10% | **30.60%** | €3,076.08 |
| **6th** | €29,397.01 – €43,090.00 | 34.90% | **34.60%** | €4,251.96 |
| **7th** | €43,090.01 – €46,566.00 | 43.10% | **43.10%** | €7,914.61 |
| **8th** | €46,566.01 – €86,634.00 | 44.60% | **44.60%** | €8,613.10 |
| **9th** | Over €86,634.00 | 48.00% | **48.00%** | €11,558.65 |

- **Formula:** `Tax = (TaxableIncome × BracketRate) − ParcelaAAbater` (joint filing applies **splitting quotient = 2**, i.e., `2 × Tax(Combined / 2)`).
- **Adicional de Solidariedade (CIRS Art. 68-A):** **2.5%** on €80,000–€250,000; **5.0%** on >€250,000 (top combined marginal rate: **50.5%** / **53.0%**).
- **Mínimo de Existência (2026):** **€12,880.00** (exempts full-year SMN earners at €920 × 14); statutory abatement formula uses **`L = €14,628.01`** with full exclusion above **€16,543.60** gross income.
- **IAS 2026** (*Indexante dos Apoios Sociais*, Portaria n.º 480-A/2025/1): **€537.13/month**.
- **Category A Specific Deduction (2026):** `max(8.54 × €537.13 = €4,587.09, actual mandatory employee Social Security contributions)`. (For gross salaries above **€41,700.82**, employee 11% TSU exceeds €4,587.09 and governs.)
- **Regional IRS Rates (Madeira DLR 17/2026/M & Azores DLR 2/1999/A — 30% below Mainland):** Identical bracket thresholds; exact 2026 9-bracket scale: **`8.54% / 10.64% / 14.49% / 16.52% / 21.42% / 24.22% / 30.17% / 31.22% / 33.60%`**.
- **IRS Jovem (Expanded 2026 Regime — CIRS Art. 12-B):**
  - Eligibility: **Age ≤35**, first **10 years** of Cat. A/B income (independent of degree/education level; incompatible with IFICI/NHR).
  - Annual exempt cap: **55 × IAS = €29,542.15** (2026).
  - Exemption schedule: **Year 1: 100%** | **Years 2–4: 75%** | **Years 5–7: 50%** | **Years 8–10: 25%**.
- **Filing Window (Modelo 3 / IRS Automático):** **1 April – 30 June** electronically via Portal das Finanças (2026 income filed 1 Apr – 30 Jun 2027).

---

### 3.3 Self-Employed (*Trabalhadores Independentes / Recibos Verdes*)

- **Regime Simplificado** (eligible if prior-year gross turnover **≤€200,000**):
  - Taxable income coefficients: **75%** for Art. 151 CIRS listed professions (engineers, developers, doctors, lawyers, consultants, designers); **35%** for other service provisions; **15%** for sales of goods/merchandise (and qualifying hospitality/catering).
  - Mandatory expense justification rule applies to the 15% portion of the 75%/35% coefficients (e.g., SS contributions, €4,587.09 automatic floor, documented business expenses).
- **Contabilidade Organizada:** Mandatory above €200,000 (or voluntary opt-in); taxed on actual net accounting profit minus deductible expenses, requires Certified Accountant (*CC*). **Vehicle autonomous taxation (CIRS Art. 73):** Category B taxpayers with organised accounting face autonomous tax on passenger vehicle expenses mirroring CIRC Art. 88 (reduced 10% / 20% brackets apply).
- **Withholding Tax (Cat. B):** **23%** Art. 151 listed professions; **11.5%** other services (**code `1519`**). *Dispensa* (waiver): annual income **≤€15,000** or per-document WHT **<€25**.
- **Segurança Social (Quarterly Declaration — *Declaração Trimestral*):**
  - Relevant income base: **70%** of service revenue / **20%** of goods sales (and qualifying hospitality) in the prior quarter, divided by 3 for monthly base.
  - **Monthly base ceiling:** **12 × IAS = €6,445.56/month** (standard 21.4% **cap = €1,379.35/month**).
  - Contribution rate: **21.4%** standard independent worker (**25.2%** for qualifying ENI/EIRL). Taxpayer may elect ±25% base adjustment; statutory monthly floor of €20 applies. First 12 months of first-time activity are exempt.

---

### 3.4 Employment & Social Security (*TSU*)

| Item | **2026 Rule / Rate** |
| --- | --- |
| **TSU — Employee** | **11.00%** (uncapped) |
| **TSU — Employer** | **23.75%** (uncapped) |
| **Statutory Payments per Year** | **14 monthly payments** (12 regular + Holiday subsidy *subsídio de férias* + Christmas subsidy *subsídio de Natal*; may be paid in *duodécimos* by agreement) |
| **National Minimum Wage (SMN 2026)** | Mainland: **€920.00/mo** (€12,880/yr) · Azores: **€966.00/mo** · Madeira: **€980.00/mo** (*DL n.º 139/2025*) |
| **Meal Allowance Tax-Free Caps (2026)** | **€6.15/day** cash/transfer · **€10.455/day** *(displayed €10.46)* meal card/voucher (excess taxed for IRS + TSU) |
| **Telework Daily Expense Caps (IRS/TSU-exempt)** | **€0.10/day** electricity · **€0.40/day** internet · **€0.50/day** equipment wear/other (reported on **DMR code `A27`**; +50% if collective-bargaining agreed) |
| **Ordinary Working Time & Leave** | 8 h/day, 40 h/week; generally 22 working days annual leave |
| **AT Payroll Filing (DMR)** | **10th** of the following month (separate from Social Security; AT Circular 1/2026 **and post-DL n.º 212/2026** updated withholding tables) |
| **Social Security Filing & SCC Transition** | Traditional *Declaração Mensal de Remunerações* due by **10th** of next month (**August administrative extension** typically applies for **July** SS return; payment window **10th–25th**). Under **DL n.º 127/2025**, employers may voluntarily adopt the **Simplified Contribution Cycle (SCC)** during 2026 (confirm/amend ISS-proposed values by **20th** of next month); **mandatory SCC coverage starts 1 January 2027**. |
| **Hiring Notification** | Notify Segurança Social *before* work starts. |

---

### 3.5 Investments, Capital Gains & Crypto

- **Dividends & Interest (Cat. E):** **28%** flat *taxa liberatória* (or opt for *englobamento* progressive aggregation). **35%** from blacklisted jurisdictions.
- **Listed Shares / Securities CGT (Cat. G):** **28%** flat (or *englobamento*). **Mandatory aggregation** (*englobamento obrigatório*) applies to net gains from securities held **<365 days** when the taxpayer's taxable income reaches the **top IRS bracket (>€86,634 in 2026)**.
- **Crypto-Assets (Cat. G — Non-Security Tokens):**
  - Held **≥365 days**: **0% (exempt from tax)** — **must still be reported** on Modelo 3 (*Annex G1* or *Annex J* for foreign platforms).
  - Held **<365 days**: **28%** flat (or optional *englobamento*). Non-security crypto is **excluded** from mandatory top-bracket aggregation.
  - **Crypto-to-crypto swaps**: Not a taxable event; taxed upon conversion to fiat (FIFO per exchange/platform).
  - **DAC8 / CARF (2026):** Crypto-asset service providers report balances and transactions automatically to AT under EU DAC8.
- **Real Estate CGT (Cat. G):** **50%** inclusion of net gain for tax residents (and qualifying non-residents post-harmonisation), added to progressive IRS brackets. **Full/partial reinvestment exemption** if selling a primary residence (HPP) and reinvesting net proceeds (after mortgage repayment) in another HPP within **24 months prior or 36 months after** sale.
- **Rental Income (Cat. F):** **25%** flat default rate (reduced rates apply to long-term residential leases; optional *englobamento*). **Moderate-rent relief (*Decreto-Lei n.º 97/2026*, from 25 May 2026; EBF Art. 45.º-C):** **10% flat IRS / WHT** on qualifying residential leases with monthly rent **≤ €2,300/month** through **31 December 2029**.

---

### 3.6 Wealth, Inheritance & Gift Taxes

- **No general net wealth tax** (only **AIMI** on aggregate real estate VPT >€600,000 individual / €1.2M joint).
- **No traditional Inheritance / Estate Tax:** Covered by **Imposto do Selo (Verba 1.2)** at **10%** on gratuitous transfers (inheritances & gifts) of Portuguese-situs assets.
- **Direct-family exemption:** **Spouse / civil partner, descendants, and ascendants are 100% exempt** from the 10% Stamp Duty. *(Caveat: **inter vivos** gifts of real estate remain subject to **0.8%** Verba 1.1 Stamp Duty on VPT, unless a statutory exception applies.)* Cash gifts up to €5,000 between exempt relatives carry no complex reporting.

---

### 3.7 Inbound Expat Regime — IFICI ("NHR 2.0")

Replaced legacy NHR (closed to new entrants, grandfathered for existing beneficiaries) for qualifying newcomers:
- **Eligibility:** Become Portuguese tax resident; **not tax-resident in Portugal in any of the 5 preceding years**; hold a qualifying scientific research, higher education, R&D/innovation, or high-value-added technology/listed-entity role (ministerial *portaria*).
- **Tax Treatment:** **20% flat IRS rate** on qualifying Portuguese-source Cat. A & B income + **exemption on most foreign-source income** (dividends, interest, royalties, capital gains, rental; **foreign pensions excluded**). Blacklisted-jurisdiction income taxed at **35%**.
- **Duration:** **10 consecutive years** (non-renewable). Incompatible with IRS Jovem.
- **Application Deadline:** **15 January** of the year following the year tax residency begins (via Portal das Finanças).

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Specification for `PtCountryFinanceHandler`

| Handler Field / Rule | Exact 2026 Value / Contract |
| --- | --- |
| `countryCode` | `'PT'` |
| `currency` | `'EUR'` |
| `fiscalYearDefault` | `{ startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 }` |
| `taxRegions` | `['PT-CONT', 'PT-AC', 'PT-MA', 'PT-MA-CINM']` (required on entity, invoice, & employee) |
| `nifRegex` / `validateNif(s)` | `/^[1-9]\d{8}$/` (prefixes incl. `78`) + Mod-11 weights `[9,8,7,6,5,4,3,2]`, `r = sum % 11`, `check = r < 2 ? 0 : 11 - r` |
| `vatRegex` / `validateVat(s)` | `/^PT\d{9}$/` + `validateNif(s.slice(2))` |
| `nissRegex` / `validateNiss(s)` | `/^[12]\d{10}$/` + Prime weights `[29,23,19,17,13,11,7,5,3,2]`, `check = 9 - (sum % 10)` |
| `atcudRegex` | Printed: `/^ATCUD:[A-Za-z0-9]{8,}-[1-9]\d*$/` · SAF-T `<ATCUD>`: `/^[A-Za-z0-9]{8,}-[1-9]\d*$/` (strip `ATCUD:` prefix in XML) |
| `ivaRatesByRegion` | `PT-CONT: { normal: 0.23, intermediate: 0.13, reduced: 0.06 }`; `PT-MA` & `PT-MA-CINM: { normal: 0.22, intermediate: 0.12, reduced: 0.04 }`; `PT-AC: { normal: 0.16, intermediate: 0.09, reduced: 0.04 }` |
| `ivaArt53Threshold` | `{ domesticCapEur: 15000, toleranceCapEur: 18750, euSmeCapEur: 100000, exemptionCode: 'M10' }` · `vatGroups`: Lei 62/2025 eff. `2026-07-01` (≥75% capital, >50% votes) |
| `ivaCadenceThresholdEur` | `650000` (≥ monthly, < quarterly); filing day `20`, payment day `25` of M+2 (June/Q2 → Sep) |
| `intrastat2026Eur` | `PT-CONT` / `PT-AC`: `{ arrivals: 650000, dispatches: 600000 }`; `PT-MA`: `{ arrivals: 50000, dispatches: 50000 }`; `statThreshold: 6500000`; `dueDay: 15` |
| `irc2026` | `PT-CONT: { standard: 0.19, smeFirst50k: 0.15, interiorStartupFirst50k: 0.125, derramaMunMax: 0.015, derramaEstadual: [[1500000, 0.03], [7500000, 0.05], [35000000, 0.09]] }`; `PT-MA: { standard: 0.133, smeFirst50k: 0.105, startupFirst50k: 0.0875, derramaRegional: [[1500000, 0.021], [7500000, 0.035], [35000000, 0.063]] }`; `PT-AC: { standard: 0.133, smeFirst50k: 0.105, startupAndPmeEbf41B5: 0.0875, derramaRegional: [[1500000, 0.024], [7500000, 0.04], [35000000, 0.072]] }`; `PT-MA-CINM: { standard: 0.05 }` (Lei 64/2025: 19%→18%→17%) |
| `ircDeadlines` | `{ modelo22: '05-31', iesDa: '07-15', ppc: ['07-31', '09-30', '12-15'] }` |
| `irs2026Brackets` (DL 212/2026) | `PT-CONT`: `[[8342, 0.122, 0], [12587, 0.152, 250.26], [17838, 0.207, 942.55], [23089, 0.236, 1459.85], [29397, 0.306, 3076.08], [43090, 0.346, 4251.96], [46566, 0.431, 7914.61], [86634, 0.446, 8613.10], [Infinity, 0.480, 11558.65]]` · `PT-MA`/`PT-AC`: `[0.0854, 0.1064, 0.1449, 0.1652, 0.2142, 0.2422, 0.3017, 0.3122, 0.3360]` |
| `irsSolidaritySurcharge` | `[[80000, 0.025], [250000, 0.05]]` |
| `irsConstants2026` | `{ iasMonthly: 537.13, catASpecificDedFloor: 4587.09, minimoExistencia: 12880.00, minimoExistenciaL: 14628.01, minimoExistenciaMaxGross: 16543.60, irsJovemCapEur: 29542.15, modelo3Window: ['04-01', '06-30'], moderateRentRate: 0.10, moderateRentCap: 2300 }` |
| `tsu2026` | `{ employee: 0.11, employer: 0.2375, paymentsPerYear: 14, smnByRegion: { 'PT-CONT': 920, 'PT-AC': 966, 'PT-MA': 980 }, mealCashCap: 6.15, mealCardCap: 10.455, teleworkCaps: { elec: 0.10, net: 0.40, other: 0.50, dmrCode: 'A27' }, selfEmployedRate: 0.214, selfEmployedMaxBase: 6445.56, selfEmployedMaxCap: 1379.35, selfEmployedServiceFactor: 0.70, selfEmployedGoodsFactor: 0.20 }` |
| `payrollDeadlines` | `{ dmrDueDay: 10, ssTraditionalDueDay: 10, ssJulyAugustExtension: true, sccConfirmDueDay: 20, ssPaymentWindow: [10, 25], sccMandatoryFrom: '2027-01-01' }` |
| `exportDialect` | **SAF-T (PT) XML v1.04_01** billing file (due **5th** of M+1 via *e-Fatura* portal or web service); `CurrencyCode = 'EUR'`; bare `<ATCUD>` value (no `ATCUD:` prefix), QR payload, AT cert number, source document refs, and `Mxx` exemption codes. **In force today (Lei 73-A/2025):** **Accounting SAF-T** `year >= 2027` (first delivery 2028) & **PDF QES** from `2027-01-01` — feature-flag OE 2027 1-year extension (`2028-01-01`) **pending promulgation**. **B2G CIUS-PT XML** enabled for SMEs from `2027-01-01`. |

---

### 4.2 Complete 2026 Worked Demo Scenario (Mainland Lda)

**Assumptions:**
- Entity: Portuguese **Lda** in Mainland Portugal (`PT-CONT`), qualifying **SME (PME)**, municipality **Derrama municipal = 1.5%** (max rate, e.g., Lisbon/Porto).
- Revenue ex-IVA: **€200,000.00** (Mainland B2B @ 23% IVA).
- Employee: 1 full-time resident employee (single, 0 dependents, non-IRS Jovem, non-IFICI), gross annual salary **€42,000.00** paid in **14 monthly payments** (€3,000.00/mo × 14). *(No meal allowance in base figures to keep arithmetic transparent; optional tax-free card cap is €10.455/day, rounded display €10.46/day.)*
- Other deductible operating expenses: **€48,025.00** (€30,000.00 subject to 23% deductible IVA + €18,025.00 IVA-exempt/non-IVA costs such as rent, insurance, depreciation) → yields exactly **€100,000.00** taxable corporate profit (`€200,000.00 − €51,975.00 − €48,025.00`).
- Profit distribution: 100% of post-tax profit distributed as dividend to resident individual shareholder (28% *liberatória* WHT; *note: in practice, Commercial Companies Code requires 5% legal reserve until reaching 20% of share capital*).

#### A. IVA (VAT 23% Mainland — Quarterly Filer, turnover < €650k)

| Line | Formula | Amount (€) |
| --- | --- | --- |
| Output IVA (Sales) | €200,000.00 × 23% | €46,000.00 |
| Input IVA (Deductible OpEx) | €30,000.00 × 23% | −€6,900.00 |
| **Net IVA Payable to AT** | €46,000.00 − €6,900.00 | **€39,100.00** |

#### B. Payroll & Social Security (TSU)

| Line | Formula | Amount (€) |
| --- | --- | --- |
| Gross Annual Salary (14 × €3,000.00) | 14 × €3,000.00 | €42,000.00 |
| Employer TSU (23.75%) | €42,000.00 × 23.75% | €9,975.00 |
| **Total Personnel Cost (deductible in IRC)** | €42,000.00 + €9,975.00 | **€51,975.00** |
| Employee TSU (11.00%) | €42,000.00 × 11.00% | €4,620.00 |

#### C. Employee IRS (2026 Final Rates — DL n.º 212/2026)

- Category A specific deduction = `max(€4,587.09, €4,620.00)` = **€4,620.00** *(employee TSU exceeds 8.54 × IAS floor!)*.
- Taxable income (*rendimento coletável*) = €42,000.00 − €4,620.00 = **€37,380.00** (falls in **6th bracket**).

| Bracket Slice | Taxable Slice (€) | Rate | Tax (€) |
| --- | --- | --- | --- |
| €0.00 – €8,342.00 | €8,342.00 | 12.2% | €1,017.72 |
| €8,342.00 – €12,587.00 | €4,245.00 | 15.2% | €645.24 |
| €12,587.00 – €17,838.00 | €5,251.00 | 20.7% | €1,086.96 |
| €17,838.00 – €23,089.00 | €5,251.00 | 23.6% | €1,239.24 |
| €23,089.00 – €29,397.00 | €6,308.00 | 30.6% | €1,930.25 |
| €29,397.00 – €37,380.00 | €7,983.00 | 34.6% | €2,762.12 |
| **Gross IRS (*Coleta Total*)** | Check: `€37,380.00 × 0.346 − €4,251.96` *(sum of rounded slices = €8,681.53; €0.01 rounding delta)* | | **€8,681.52** |
| Less standard *despesas gerais familiares* cap | (if documented via e-Fatura) | | −€250.00 |
| **Net IRS (after €250 credit)** | | | **€8,431.52** |
| **Employee Net Take-Home (before / after €250 credit)** | €42,000 − €4,620 − IRS | | **€28,698.48 / €28,948.48** |

#### D. Corporate Tax (IRC 2026 + Derrama)

| Line | Formula | Amount (€) |
| --- | --- | --- |
| Taxable Corporate Profit | €200,000.00 − €51,975.00 − €48,025.00 | €100,000.00 |
| SME IRC — First €50,000 | €50,000.00 × **15.0%** | €7,500.00 |
| Standard IRC — Next €50,000 | €50,000.00 × **19.0%** | €9,500.00 |
| **Base IRC** | €7,500.00 + €9,500.00 | **€17,000.00** |
| Derrama Municipal (max 1.5%) | €100,000.00 × 1.5% | €1,500.00 |
| Derrama Estadual | Profit < €1,500,000 | €0.00 |
| **Total Corporate Tax** | Effective rate **18.50%** | **€18,500.00** |
| **Net Distributable Profit** | €100,000.00 − €18,500.00 | **€81,500.00** |

#### E. Dividend Distribution (28% Flat *Liberatória*)

| Line | Formula | Amount (€) |
| --- | --- | --- |
| Gross Dividend | 100% of post-tax profit | €81,500.00 |
| Dividend WHT (28%) | €81,500.00 × 28% | −€22,820.00 |
| **Net Dividend to Shareholder** | €81,500.00 − €22,820.00 | **€58,680.00** |

#### F. Total Consolidated Tax & Social Security Summary (Excl. IVA Pass-Through)

| Component | Amount (€) |
| --- | --- |
| Employer TSU (23.75%) | €9,975.00 |
| Employee TSU (11.00%) | €4,620.00 |
| Employee IRS (*Coleta Total*, before €250 credit) | €8,681.52 |
| Corporate Tax (IRC €17,000 + Derrama €1,500) | €18,500.00 |
| Dividend WHT (28%) | €22,820.00 |
| **Total Income & Payroll Tax + SS Wedge** | **€64,596.52** |
| *(Memo: Net IVA collected & remitted)* | *(€39,100.00)* |

---

## 5. Official Sources & Verification Date

**Verified on:** `2026-12-20`

1. **Orçamento do Estado 2026 (Lei n.º 73-A/2025, de 30 de dezembro):** [diariodarepublica.pt/dr/detalhe/lei/73-a-2025-993270096](https://diariodarepublica.pt/dr/detalhe/lei/73-a-2025-993270096) — initial IRS brackets, Accounting SAF-T (2027/2028) & PDF QES (1 Jan 2027) schedules in force as of 20 Dec 2026. *(OE 2027 decree sent to President 15 Dec 2026; pending promulgation.)*
2. **Multi-Year IRC Rate Reduction (Lei n.º 64/2025, de 7 de novembro):** Diário da República — 19% (2026) → 18% (2027) → 17% (2028+); 15% PME first €50k.
3. **Non-Resident IMT & Moderate-Rent Relief (Decreto-Lei n.º 97/2026, from 25 May 2026):** Diário da República — 7.5% flat IMT for non-resident housing buyers & 10% IRS/WHT (EBF Art. 45.º-C, rents ≤€2,300/mo through 31 Dec 2029).
4. **VAT Groups (Lei n.º 62/2025, eff. 1 July 2026):** Diário da República — optional VAT grouping (≥75% capital & >50% votes).
5. **Retroactive 2026 IRS Rate Cut (Decreto-Lei n.º 212/2026, de 4 de novembro):** Diário da República (authorised by *Lei n.º 64-B/2026, de 22 de outubro*) — final 2026 brackets 1–6 (12.2%–34.6%) retroactive to 1 Jan 2026.
6. **Regional IRS Scales:** Madeira **DLR 17/2026/M** & Azores **DLR 2/1999/A** (30% below Mainland across all 9 brackets).
7. **SNC Thresholds — EU Directive 2023/2775 Transposition (Decreto-Lei n.º 126-B/2025, de 5 de dezembro):** Diário da República — Micro/Small/Medium/Large balance sheet & turnover limits effective 1 Jan 2026.
8. **EU SME VAT Exemption Scheme (Decreto-Lei n.º 35/2025, de 24 de março):** Diário da República — Art. 53 €15,000 / €18,750 tolerance & €100,000 EU-wide SME scheme.
9. **Social Security SCC Reform (Decreto-Lei n.º 127/2025):** [diariodarepublica.pt/dr/detalhe/decreto-lei/127-2025-967317021](https://diariodarepublica.pt/dr/detalhe/decreto-lei/127-2025-967317021) — optional 2026 SCC transition, mandatory 1 Jan 2027.
10. **SMN 2026 Mainland (Decreto-Lei n.º 139/2025):** [diariodarepublica.pt/dr/detalhe/decreto-lei/139-2025-992879809](https://diariodarepublica.pt/dr/detalhe/decreto-lei/139-2025-992879809) (€920.00); [Azores Regional Portal](https://portal.azores.gov.pt/web/drqpe/sal%C3%A1rio-m%C3%ADnimo-atualizado) (€966.00); [Madeira Labour Authority](https://www.madeira.gov.pt/drtai/Estrutura/DRT/ctl/Read/mid/10326/InformacaoId/252052/UnidadeOrganicaId/24/CatalogoId/0) (€980.00).
11. **AT 2026 Withholding Tables (Circular n.º 1/2026 & post-DL 212/2026 tables):** [info.portaldasfinancas.gov.pt — Circular_1_2026.pdf](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/instrucoes_administrativas/Documents/Circular_1_2026.pdf).
12. **AT Tax Codes & e-Fatura / SAF-T / ATCUD:**
    - CIVA Arts. 16, 27, 36, 41, 44, 52, 78: [info.portaldasfinancas.gov.pt — CIVA](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/civa_rep/Pages/iva36.aspx)
    - e-Fatura fields & v1.04_01: [faqs-00978.aspx](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00978.aspx) · Nil month: [faqs-00993.aspx](https://info.portaldasfinancas.gov.pt/pt/faturas/Pages/faqs-00993.aspx)
    - ATCUD scope: [faqs-00594.aspx](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00594.aspx) · QR code: [faqs-00084.aspx](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00084.aspx) · FX/SAF-T: [faqs-00082.aspx](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/questoes_frequentes/pages/faqs-00082.aspx)
    - Fuel VAT transition (Lei n.º 65/2026): [diariodarepublica.pt/dr/detalhe/lei/65-2026-1191346238](https://diariodarepublica.pt/dr/detalhe/lei/65-2026-1191346238)
13. **IAS 2026 (Portaria n.º 480-A/2025/1):** €537.13/month.
14. **Segurança Social DMR & SCC Guides:** [seg-social.pt — SCC](https://www.seg-social.pt/ptss/pssd/menu/trabalho/entrada-saida-destacamento-trabalhadores/simplificacao-ciclo-contributivo?dswid=-1) · [AT DMR Instructions](https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/modelos_formularios/irs_irc/documents/modelo_dmr-at_instrucoes.pdf).
15. **INE Intrastat Portal:** [ine.pt](https://www.ine.pt) (2026 thresholds €650k/€600k Mainland & Azores; €50k/€50k Madeira; €6.5M statistical value).
16. **Madeira International Business Centre (CINM):** [ibc-madeira.com](https://www.ibc-madeira.com).

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied all corrections and additions from the independent Grok 4.7 adversarial review:
- Clarified **OE 2027 enactment status** (parliamentary decree sent to President **15 Dec 2026**, not yet promulgated): under **Lei n.º 73-A/2025** in force today, plain PDFs end **31 Dec 2026** (QES/seal/EDI from 1 Jan 2027) and Accounting SAF-T covers **2027 periods (first delivery 2028)**; flagged OE 2027's 1-year extensions as *pending promulgation*.
- Fixed IRC rate-cut citation to **Lei n.º 64/2025, de 7 de novembro** (19%→18%→17%; 15% PME first €50k), regional IRC & startup rates (**13.30% / 10.50% / 8.75%**, Azores **EBF Art. 41.º-B n.º 5**), and Madeira Intrastat thresholds (**€50,000 / €50,000**, statistical value **€6.5M**).
- Added **Madeira (DLR 17/2026/M) & Azores (DLR 2/1999/A)** exact 2026 9-bracket IRS scale (`8.54% / 10.64% / 14.49% / 16.52% / 21.42% / 24.22% / 30.17% / 31.22% / 33.60%`) and **Decreto-Lei n.º 97/2026** (**7.5% flat IMT** non-resident housing buyers & **10% moderate-rent IRS/WHT**, EBF Art. 45.º-C, rents ≤€2,300/mo through 31 Dec 2029).
- Added **VAT Groups** (Lei n.º 62/2025, eff. 1 Jul 2026, ≥75% capital & >50% votes), **NIF prefix `78`**, **Cat. B 11.5% WHT** (code `1519`) & €15k/€25 *dispensa*, self-employed SS ceiling (**12 × IAS = €6,445.56/mo**, cap **€1,379.35**), **Mínimo de existência** formula (`L = €14,628.01`, exclusion >€16,543.60), **post-DL 212/2026** withholding tables & **August extension** for July SS return, exact meal-card cap **€10.455**, telework daily caps (**€0.10/€0.40/€0.50**, DMR `A27`), **IMI 7.5%** blacklisted rate, Cat. B vehicle autonomous tax (**CIRS Art. 73**), **SAF-T `<ATCUD>`** bare value vs printed `ATCUD:` label, and the **€8,681.52 *parcela* vs €8,681.53 slice rounding** note.
