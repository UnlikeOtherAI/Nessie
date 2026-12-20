# Slovakia (SK) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification date:** 2026-12-20  
> **Scope:** Authoritative 2026 commercial, personal, accounting, payroll, transaction-tax, and digital-reporting legislation for Slovakia (`SK`), plus enacted **2027** (*eFaktúra* mandate) and **2028** (Financial Transaction Tax repeal) changes.  
> **Cross-checked against:** [`docs/platform-skills/finance-accounting-sk/SKILL.md`](../../platform-skills/finance-accounting-sk/SKILL.md) and [`docs/platform-skills/finance-accounting-sk/employment.md`](../../platform-skills/finance-accounting-sk/employment.md).

---

## 0. Key 2025–2026 Legislative Updates & Enacted 2027–2028 Changes

Slovakia enacted two consecutive public-finance consolidation packages plus major digital-invoicing and cash-register overhauls. Implementers must reflect these statutes rather than pre-2025 baselines:

| Statute (`Z. z.` / Coll.) | Effective | Material Impact |
| --- | --- | --- |
| **Act No. 278/2024 Z. z.** *(2025 Consolidation Package)* | 2025-01-01 | VAT standard rate raised 20% → **23%** (new three-tier **23% / 19% / 5%**); CIT tiered at **10%** (≤€100k revenue) / **21%** / **24%** (>€5M revenue); dividend WHT **reverted from 10% (2024 profits only) back to 7%** for profits earned from 2025 onward; max social insurance base raised **7× → 11×** avg wage; VAT registration thresholds shifted to calendar-year **€50,000 / €62,500** + EU SME scheme. |
| **Act No. 279/2024 Z. z.** *(Financial Transaction Tax — FTT)* | 2025-04-01 | Introduces *daň z finančných transakcií*: **0.4%** outbound bank transfers (capped at **€40/tx**), **0.8%** cash withdrawals (uncapped), **€2/yr** per payment card. |
| **Act No. 261/2025 Z. z.** *(2026 Consolidation Package)* | 2026-01-01 *(micro-levy 2026-07-01)* | • **PIT expanded to 4 brackets:** **19% / 25% / 30% / 35%**.<br>• **NČZD taper tightened:** full allowance threshold lowered to **91.8×** subsistence minimum (`€26,083.13`, phases out completely at `€43,983.32`).<br>• **Health insurance hiked +1 pp (temporary 2026–2027, § 38ezk Act 580/2004):** employee 4% → **5%**, employer 10% → **11%**, SZČO 15% → **16%** (reverts to **4% / 10% / 15%** on 1 Jan 2028).<br>• **SZČO social insurance overhaul:** min base raised **50% → 60%** avg wage (`€914.40` → **`€303.11/mo`** from 1 Jan 2026); contribution holiday shortened from 12 → **6 months**; new low-income **micro-contribution €131.34/mo** effective **1 July 2026** (1 Oct 2026 if extended return).<br>• **Minimum corporate tax (*daňová licencia*):** new **€11,520** top tier for revenue **>€5M**.<br>• **FTT sole-trader carve-out:** natural-person entrepreneurs (*SZČO* / independent professionals) **exempt from FTT** from 2026-01-01.<br>• **VAT shifts:** selected **high-sugar / high-salt processed foods** moved 19% → **23%**; **flat-rate 50% input VAT cap** on mixed-use passenger cars (`M1`, `L1e`, `L3e`; § 85n sunset **30 Jun 2028**).<br>• **Sickness pay:** employer covers first **14 calendar days** (up from 10) for spells starting ≥ 2026-01-01. |
| **Act No. 384/2025 Z. z.** *(New Sales Recording / eKasa Act)* | 2026-01-01 / 2026-05-01 | Expands **eKasa** online cash register obligation across nearly all POS services (removing legacy exemptions). From **2026-05-01**, merchants accepting POS payments **> €1** must offer a **cashless payment option** (card terminal or eKasa-integrated QR payment). |
| **Act No. 385/2025 Z. z.** *(eFaktúra / IS EFA)* | 2027-01-01 *(voluntary 2026; 2027 grace periods)* | Mandatory structured **EN 16931 / Peppol BIS Billing 3.0** XML e-invoicing and 5-corner near-real-time reporting (*digitálni poštári*) for domestic B2B/B2G VAT-registered supplies. PDFs are no longer valid tax invoices in scope (subject to 8 Dec 2026 grace periods below). |
| **8 December 2026 Parliamentary Package** *(pending promulgation / Coll. number)* | 2027-01-01 / 2028-01-01 | • **FTT repeal:** full abolition of Financial Transaction Tax effective **1 January 2028** (*legal entities continue paying FTT throughout 2026 and 2027*).<br>• **5-year individual share-sale exemption (§ 9(1)(u) ZDP, eff. 2027-01-01):** gains on individual sales of `s.r.o.` / partnership / cooperative shares held > 5 years exempt.<br>• **eFaktúra 2027 penalty grace periods:** until **28 Feb 2027** to sign postman contract (if chosen by **31 Dec 2026**); **1 Jan – 30 Jun 2027** grace period on issuing/reporting penalties; **buyer domestic reporting dropped**; paper corrections for pre-2027 invoices allowed through **30 Jun 2030**.<br>• **Employee housing depreciation:** accelerated **6-year** tax depreciation for qualifying employee housing. |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `SK` / `SVK` |
| **Official Name** | Slovak Republic (*Slovenská republika*) |
| **Primary Currency** | `EUR` (Euro, ISO 4217 numeric `978`, 2 decimals — eurocents; €0.05 cash rounding applies to cash payments) |
| **Fiscal / Accounting Year** | Calendar year (1 Jan – 31 Dec) default; legal entities may elect a non-calendar **fiscal year** (*hospodársky rok*) of 12 consecutive calendar months via tax-office notification (natural persons always use calendar year). |
| **Tax Authority** | **Finančná správa SR** (`FS SR` — *Financial Administration of the Slovak Republic*) — <https://www.financnasprava.sk> · Support portal: <https://podpora.financnasprava.sk> |
| **Social Security Authority** | **Sociálna poisťovňa** (`SP` — *Social Insurance Agency*) — <https://www.socpoist.sk> |
| **Health Insurance Funds** | **Zdravotné poisťovne** (`ZP`): state-owned **VšZP** (*Všeobecná zdravotná poisťovňa*, <https://www.vszp.sk>), **Dôvera** (<https://www.dovera.sk>), and **Union** (<https://www.union.sk>). |
| **Commercial Register** | **Obchodný register Slovenskej republiky** (`ORSR`) — <https://www.orsr.sk> |
| **Register of Financial Statements** | **Register účtovných závierok** (`RÚZ`) — <https://www.registeruz.sk> |
| **Customs / Intrastat** | **Finančná správa SR — Colná správa** & **Štatistický úrad SR** (`ŠÚ SR`, <https://slovak.statistics.sk>) |
| **FX Authority** | **European Central Bank (ECB)** / **Národná banka Slovenska (NBS)** (<https://nbs.sk>) daily reference rates |
| **Legislation Portal** | **Slov-Lex** — <https://www.slov-lex.sk> |

### Statutory Identifiers & Validation Regexes

| Identifier | Slovak Name | Format / Checksum | Validation Regex |
| --- | --- | --- | --- |
| **VAT ID** | `IČ DPH` (*Identifikačné číslo pre daň z pridanej hodnoty*) | Prefix `SK` + 10 digits (identical digits to `DIČ`; assigned to full VAT payers § 4, foreign payers § 5, and special cross-border registrants § 7 / § 7a). **Checksum:** 10-digit integer divisible by **11** (assigned post-1993). | `^SK\d{10}$` |
| **Tax ID** | `DIČ` (*Daňové identifikačné číslo*) | Exactly 10 digits (no country prefix), assigned to all income-tax registrants (legal and natural persons). | `^\d{10}$` |
| **Company / Business ID** | `IČO` (*Identifikačné číslo organizácie*) | Exactly 8 digits (historically 6-digit codes zero-padded on left to 8). **Checksum:** weighted mod-11 (weights `8,7,6,5,4,3,2`; remainder `r = sum % 11`; check digit: `0→1`, `1→0`, else `11−r`). | `^\d{8}$` |
| **Birth / Personal ID** | `RČ` (*Rodné číslo*) | `YYMMDD/XXXX` (10 digits, born ≥ 1954; divisible by **11**, with legacy `sum % 11 == 10 → 0` exception) or `YYMMDD/XXX` (9 digits, born ≤ 1953). Females add **`+50`** to month. | `^\d{6}/?\d{3,4}$` |
| **Bank Account (IBAN)** | `IBAN` | `SK` + 2 check digits + 4-digit bank code + 6-digit prefix + 10-digit account number (24 chars total; mod-97 ISO 13616 check). | `^SK\d{22}$` |
| **eKasa Register Code** | `Kód eKasa pokladnice` (`OKP`/`ORP`/`VRP`) | 17-digit cash-register identifier for *online registračná pokladnica* (`ORP`) or *virtuálna registračná pokladnica* (`VRP`). | `^\d{17}$` |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (`DPPO` — *Daň z príjmov právnických osôb*)

Governed by **Act No. 595/2003 Z. z.** (*Zákon o dani z príjmov*, `ZDP`), amended by Acts **278/2024 Z. z.** and **261/2025 Z. z.**

#### Tiered CIT Rates (2026 — determined by *annual taxable revenue*, NOT profit)

> **Critical implementation rule:** The rate applies to the **entire** taxable profit base once a revenue bracket is crossed — it is a **cliff/flat-by-revenue-band** rate, not marginal slices.

| Annual Taxable Revenue (`zdaniteľné príjmy / výnosy`) | 2026 CIT Rate | Notes |
| --- | --- | --- |
| **≤ €100,000** | **10%** | Reduced micro-entity/small-company rate (effective from tax periods starting ≥ 2025-01-01). |
| **€100,000.01 – €5,000,000** | **21%** | Standard corporate income tax rate. |
| **> €5,000,000** | **24%** | Top tier for large enterprises (effective from tax periods starting ≥ 2025-01-01). |

#### Minimum Corporate Tax (*Daňová licencia* — 2026, 5 Tiers)

Mandatory minimum tax payable even when the company records zero profit or a tax loss (new **€11,520** top tier enacted for 2026 by Act 261/2025 Z. z.):

| Annual Taxable Revenue | Minimum Tax / Year |
| --- | --- |
| **≤ €50,000** | **€340** |
| **€50,001 – €250,000** | **€960** |
| **€250,001 – €500,000** | **€1,920** |
| **€500,001 – €5,000,000** | **€3,840** |
| **> €5,000,000** | **€11,520** |

* **Credit carryforward:** Positive excess of minimum tax over computed tax may be credited against actual CIT exceeding minimum tax in the **next 3 consecutive tax periods**.
* **Exemptions & reductions:** Newly incorporated companies are **exempt in their 1st tax period** (except legal successors). Halved (**50%**) for employers with ≥ 20% employees with disabilities (*ZŤP*). Also exempt: selected non-profits, public-benefit bodies, and entities under liquidation/bankruptcy.

#### Other Core CIT Rules (2026)

| Parameter | 2026 Rule |
| --- | --- |
| **Micro-Taxpayer (*mikrodaňovník*, § 2(w))** | Taxable revenue **≤ €60,000** *(separate from the €100,000 10% rate threshold!)*, no controlled related-party transactions, not in liquidation/bankruptcy. Benefits: **100% loss offset**, discretionary tax depreciation (groups 0–4, excl. luxury cars), simplified bad-debt write-offs. |
| **Tax Loss Carryforward (§ 30)** | **5 consecutive tax periods**. **Standard taxpayers:** capped at **50% of tax base** per year. **Micro-taxpayers (`≤ €60,000`):** up to **100% of tax base** per year. No loss carryback. |
| **R&D Super-Deduction (§ 30c)** | **100%** extra deduction on qualifying R&D costs (in addition to 100% standard operating-expense deduction = 200% effective relief) + incremental bonus on YoY R&D growth where applicable. Unused deduction due to insufficient tax base carries forward **5 consecutive periods**. |
| **ATAD Interest Limitation (§ 17k)** | Net borrowing costs deductible up to **€3,000,000** safe harbour; above €3M capped at **30% of tax EBITDA**. Disallowed excess carries forward **5 tax periods**. Takes precedence over legacy 25% related-party thin-cap rule (§ 21a) for contracts entered/modified after 2023-12-31. |
| **Participation Exemption** | Dividends received by Slovak corporate shareholders from Slovak/EU/treaty subsidiaries are generally **exempt (0%)** (unless paid from non-cooperative states or matching tax-deductible payment/hybrid). Capital gains on shares held by a qualifying parent may be exempt (`≥ 10%` direct stake for **≥ 24 consecutive months** + substantial domestic activity test). |
| **Pillar Two Global Minimum Tax** | Transposed via **Act No. 507/2023 Z. z.** (**15%** QDMTT / IIR / UTPR) for MNE/large domestic groups with consolidated revenue **≥ €750M** in ≥ 2 of 4 preceding years. |
| **CIT Advance Payments (§ 42)** | Based on prior-year tax liability (*posledná známa daňová povinnosť*):<br>• **≤ €5,000:** none.<br>• **€5,000.01 – €16,600:** **quarterly** (`1/4` each, due end of quarter).<br>• **> €16,600:** **monthly** (`1/12` each, due end of month). |
| **Filing Deadlines & Extensions** | • **Standard:** **31 March** (3 months post year-end) — mandatory **electronic** XML filing for all legal entities and VAT payers.<br>• **+3-month extension (to 30 June):** automatic upon filing *Oznámenie o predĺžení lehoty* before 31 March.<br>• **+6-month extension (to 30 September):** available when taxable income includes **foreign-source income**.<br>*Payment due on the same date as the applicable filing deadline.* |

---

### 2.2 Value Added Tax (`DPH` — *Daň z pridanej hodnoty*)

Governed by **Act No. 222/2004 Z. z.** (*Zákon o dani z pridanej hodnoty*), amended by **Act No. 278/2024 Z. z.**, **Act No. 261/2025 Z. z.**, and **Act No. 385/2025 Z. z.**

#### Rates (2026 — Three-Tier System)

| Rate | 2026 Scope |
| --- | --- |
| **23%** *(standard)* | Most goods and services (raised from 20% effective 2025-01-01). **New in 2026 (Act 261/2025 Z. z.):** selected **high-sugar / high-salt processed foods** moved from 19% → 23% (confectionery, chocolate, cakes/pastries, ice cream, jams, sweetened non-alcoholic drinks/syrups, potato crisps, salted nuts/snacks; baby food, diabetic foods, raw sugar/salt, 100% juices, drinking water, and whole-grain bread remain protected). |
| **19%** *(reduced)* | Electricity, selected non-high-sugar/salt foods, **non-alcoholic beverages served in restaurants/hospitality** (*reštauračné a stravovacie služby* — non-alcoholic drinks only; alcoholic drinks remain 23%). |
| **5%** *(super-reduced)* | Essential basic food staples, pharmaceuticals & medical devices, **books/e-books/newspapers** (subject to content criteria), **accommodation services**, fitness centres/sports venues, social housing construction/renovation, food served in restaurants (*jedlá*, excl. beverages). |
| **0% / Exempt with Credit** | Exports outside EU, intra-EU supplies of goods, international passenger transport, qualifying exemptions with right to deduct. |

#### Registration, Reporting & 2026 Special Rules

| Parameter | 2026 Rule |
| --- | --- |
| **Domestic Registration Thresholds** *(calendar-year basis since 2025-01-01)* | • **€50,000** prior/current calendar-year domestic turnover → mandatory VAT registration effective **1 January of the following year** (application due within **5 working days** of crossing).<br>• **€62,500** current calendar-year domestic turnover → **immediate** mandatory VAT payer status **from the exact supply that crosses €62,500** (application within **5 working days**).<br>• Voluntary registration remains available below €50,000. |
| **Foreign / Non-Resident Entities** | **No threshold** — register before first taxable supply in Slovakia where reverse charge does not apply (distance-selling B2C OSS threshold EUR 10,000 EU-wide). |
| **EU Cross-Border SME Scheme** | From 2025-01-01, EU-established small enterprises with **total EU annual turnover ≤ €100,000** (and below each target state's domestic threshold) may apply for cross-border exemption (`EX` identifier) with quarterly reporting. |
| **Filing Period (Monthly vs Quarterly)** | • **Monthly** default (mandatory for first **12 calendar months** after registration month).<br>• **Quarterly** may be elected after >12 calendar months from registration month end if turnover in the preceding **12 consecutive months < €100,000**.<br>• Return, payment, KV DPH, and SV due within **25 days** of period end. |
| **Passenger Car Input VAT Cap (§ 85n, NEW 2026)** | Effective **2026-01-01 through 30 June 2028** (statutory sunset), **flat-rate 50% input VAT deduction** applies to acquisition, lease, fuel, and operating expenses of **mixed-use passenger cars (`M1`, `L1e`, `L3e`)**, unless full business-only use is proven via rigorous **electronic logbook + tax-office notification** to claim 100%. **Exempt:** rental, taxi, driving-school, demo vehicles, and short-term hire **≤ 30 days**. **Non-deductible 50% input VAT is NOT CIT-deductible.** |
| **Control Statement (`KV DPH`)** | Mandatory **XML** filing alongside VAT return (due **25th day**). Pre-deadline **opravný KV** replaces full statement; post-deadline **dodatočný KV** contains only affected rows with code **`1`** (cancel) and **`2`** (add). Sections: **A.1** (standard issued B2B), **A.2** (issued domestic reverse charge § 69(12)), **B.1** (received reverse charge self-assessment), **B.2** (received domestic invoices claiming input VAT), **B.3.1** (simplified/eKasa receipts aggregated when total period deducted VAT **`< €3,000`**), **B.3.2** (itemized by supplier `IČ DPH` when period deducted VAT **`≥ €3,000`**), **C.1** (issued credit/debit notes), **C.2** (received credit/debit notes), **D.1** (eKasa B2C turnover), **D.2** (other non-invoice sales aggregates). |
| **EU Sales List (`SV` — *Súhrnný výkaz*)** | Intra-EU supplies of goods, triangular trades, and B2B services (`§ 15(1)`). Monthly (or quarterly if only services and quarterly value `< €50,000`), due within **25 days** of period end. |
| **Intrastat-SK (2026)** | Standard thresholds: **€1,000,000** arrivals / **€1,000,000** dispatches per calendar year (lower **€200,000** arrivals / **€400,000** dispatches for agri-food sector; **assimilation window: Oct 2024 – Sep 2025**). Filed monthly by the **15th calendar day** of the following month starting the month crossed. |
| **FX Conversion (VAT Act § 26)** | **ECB / NBS reference rate** valid for the **day preceding the tax point** (*deň predchádzajúci dňu vzniku daňovej povinnosti*), or documented election for customs FX rate. |
| **Input VAT & Recordkeeping** | Input VAT deduction generally valid within the taxable year / following rules; 10-year archive for accounting & VAT documents. |

---

### 2.3 Withholding Taxes (`Daň vyberaná zrážkou`, § 43 ZDP)

| Income Type | Resident Individual | Resident Corporate | Non-Resident (Treaty / EU) | Non-Cooperative State / Unidentified UBO |
| --- | --- | --- | --- | --- |
| **Dividends — profits ≥ 2025-01-01** *(incl. 2026 profits)* | **7%** *(reverted from 10%!)* | **0%** | **7%** *(0% EU Parent-Subsidiary)* | **35%** |
| **Dividends — profits from 2024 only** | **10%** *(1-year rate!)* | **0%** | **10%** *(0% EU Parent-Subsidiary)* | **35%** |
| **Dividends — profits 2017–2023** | **7%** | **0%** | **7%** *(0% EU Parent-Subsidiary)* | **35%** |
| **Dividends — profits 2004–2016** | **0%** | **0%** | **0%** | **0% / 35%** *(check anti-avoidance)* |
| **Interest** *(non-state bonds, loans)* | **19%** | **0%** / 19% *(banks)* | **19%** *(0% EU Interest-Royalties / DTT; state bonds exempt)* | **35%** |
| **Royalties** *(copyright, software, patents, know-how)* | **19%** *(with specific author opt-out)* | **0%** *(subject to treaty)* | **19%** *(0% EU Interest-Royalties / DTT)* | **35%** |
| **Selected Services** *(management, advisory, tech)* | N/A | N/A | **0%** / DTT | **35%** *(non-coop only)* |

> **Implementation trap:** Dividend WHT depends strictly on the **fiscal year in which the underlying profit was generated**, NOT the payment date! A dividend declared in 2026 out of retained **2024** profit is **10%**, whereas a dividend out of **2025 or 2026** profit is **7%**.

---

### 2.4 Local & Transaction Taxes

#### Financial Transaction Tax (`DFT` — *Daň z finančných transakcií*, Act No. 279/2024 Z. z.)

| Parameter | 2026 Rule |
| --- | --- |
| **In-Scope Taxpayers (2026)** | **Legal entities** (`s.r.o.`, `a.s.`, etc.) and Slovak branches / permanent establishments of foreign entities. **EXEMPT from 2026-01-01:** sole traders / *SZČO* and independent professionals (*fyzická osoba – podnikateľ* removed by amendment!). |
| **Enacted Repeal** | Full repeal approved **December 2026**, effective **2028-01-01**. **Still fully payable in 2026 and 2027.** |
| **Outbound Bank Transfers / Debits** | **0.4%** per debit transaction, **capped at €40.00 per transaction** (cap hit at €10,000 transaction amount). |
| **Cash Withdrawals** *(ATM or branch)* | **0.8%** — **NO cap**. |
| **Business Payment Cards** | Flat **€2.00 / year** per card (individual card purchases are exempt from the 0.4% debit tax). |
| **Recharged / Allocated Costs** | **0.4%** (capped at €40/tx if underlying transactions are demonstrably identified; **uncapped** if pooled/unidentifiable). |
| **Key Exemptions** | Payments of **taxes, duties, social security & health insurance**; internal transfers between own accounts **at the same bank**; card swipe transactions (covered by €2 fee); public bodies / municipalities / Social Insurance Agency; SZČO (from 2026-01-01). |
| **Tax Period & Remittance** | **Calendar month** (annual for €2 card fee), due **last day of the following month**. Slovak banks withhold and remit automatically; **self-filing** required if using foreign bank accounts without a Slovak branch. |
| **CIT Deductibility** | FTT paid is a **tax-deductible operating expense** for CIT purposes. |

#### Real Estate Tax & Motor Vehicle Tax

| Tax | 2026 Rule |
| --- | --- |
| **Real Estate Tax (*Daň z nehnuteľností*)** | Municipal annual tax (land, buildings, apartments). Low statutory national base rates (e.g. `0.25%` land value; `€0.033/m²` buildings) heavily scaled by **municipal coefficients**. Filing deadline: **31 January** of the tax year (only when ownership/parameters change). |
| **Motor Vehicle Tax (*Daň z motorových vozidiel*)** | Annual tax on business-use vehicles (categories `L, M, N, O`, including private employee cars reimbursed for business trips). Based on engine displacement (passenger cars) or max weight & axles (trucks), adjusted by vehicle age (*1st registration year*). Return & payment due **31 January / 1 February** of following year (2026 due **1 Feb 2027**). |

---

### 2.5 Statutory Accounting, Audit & Retention

Governed by **Act No. 431/2002 Z. z.** (*Zákon o účtovníctve*).

* **Accounting Standards:** Slovak GAAP (*podvojné účtovníctvo* — double-entry for legal entities; *jednoduché účtovníctvo* — single-entry option for qualifying SZČO/non-profits). **IFRS** mandatory for listed entities, banks, insurers, and large qualifying entities (assets > €170M / turnover > €170M / >2,000 employees — 2 of 3).
* **Statutory Audit Thresholds (§ 19 Act 431/2002 Z. z.):** Mandatory if exceeding **at least 2 of 3** criteria in **both** the current and immediately preceding accounting period:
  1. **Total gross assets:** **> €4,000,000**
  2. **Net turnover:** **> €8,000,000**
  3. **Average employees:** **> 50**  
  *(Public-interest entities, banks/insurers, and selected `a.s.` entities / consolidated groups require audit regardless. Note EU Delegated Directive 2023/2775 inflation adjustments leave member states discretion on national audit limits.)*
* **Register of Financial Statements (`RÚZ`):** Electronic filing of balance sheet, P&L, and notes within **6 months** post year-end (**30 June** for calendar year, or matching extended CIT return deadline if filed within filing period).
* **Document Retention:** **10 years** following the accounting year concerned (financial statements, journals/ledgers, vouchers, invoices, inventory lists, chart of accounts, **and structured eFaktúra XML originals**).

---

### 2.6 E-Invoicing & Fiscalization

| System | Mandate & Status (2026–2027) |
| --- | --- |
| **eKasa** *(Act No. 384/2025 Z. z.)* | Expanded online fiscalization effective **2026-01-01** across nearly all physical & service POS businesses (many legacy exemptions abolished). **Mandatory cashless payment option** for POS sales **> €1** enforceable **2026-05-01** (card terminal or integrated QR payment). |
| **KV DPH XML** | Active throughout 2026 (separate period-end cross-check statement; continues alongside early eFaktúra rollout). |
| **eFaktúra / IS EFA** *(Act No. 385/2025 Z. z. + 8 Dec 2026 package)* | • **2026:** Voluntary testing & onboarding.<br>• **2027-01-01 (MANDATORY):** Domestic B2B & B2G VAT-registered supplies. **PDF/paper invoices cease to be valid tax invoices in scope.**<br>• **Receiving mandate:** All Slovak-established businesses/legal entities (including non-VAT payers) must be able to *receive* structured e-invoices from 2027-01-01.<br>• **8 Dec 2026 penalty grace periods** *(pending promulgation)*: (1) **28 Feb 2027** deadline to conclude a *digitálny poštár* contract if selected by **31 Dec 2026**; (2) **1 Jan – 30 Jun 2027** penalty grace period on e-invoice issuing & reporting; (3) **buyer domestic reporting dropped**; (4) **paper corrections for pre-2027 invoices allowed through 30 Jun 2030**.<br>• **Format & Network:** **EN 16931 / Peppol BIS Billing 3.0** (`UBL 2.1` XML) over a **5-corner decentralized Peppol network** via accredited **"Digital Postmen"** (*digitálni poštári*) reporting transaction data to `FS SR`.<br>• **Exclusions:** B2C, cross-border (EU ViDA planned ~July 2030), simplified/eKasa receipts `< €400`. |

---

## 3. Personal Taxes, Self-Employment & Payroll

### 3.1 Tax Residency

An individual is a Slovak **tax resident** (taxed on **worldwide income**) if they have:
* a **permanent residence** (*trvalý pobyt*) or habitual home (*obvyklé miesto pobytu*) in Slovakia, **OR**
* physical presence of **≥ 183 days** in the calendar year (continuously or across multiple stays).

Non-residents are taxed only on Slovak-source income.

---

### 3.2 Personal Income Tax (`DPFO` — *Daň z príjmov fyzických osôb*, 2026)

**Major 2026 Consolidation Change (Act No. 261/2025 Z. z.):** Slovakia moved from a 2-tier (19%/25%) to a **4-tier progressive PIT structure**, anchored to the subsistence minimum (*životné minimum*) of **€284.13/mo** (valid 1 Jul 2025 – 30 Jun 2026):

| Annual Active Tax Base (*základ dane*) | 2026 Marginal PIT Rate | Monthly Payroll Equivalent |
| --- | --- | --- |
| **Up to €43,983.32** (`154.8× ŽM`) | **19%** | Up to €3,665.28 |
| **€43,983.33 – €60,349.21** | **25%** | €3,665.29 – €5,029.10 |
| **€60,349.22 – €75,010.32** | **30%** | €5,029.11 – €6,250.86 |
| **Over €75,010.32** | **35%** | Over €6,250.86 |

* **Non-Taxable Taxpayer Allowance (`NČZD na daňovníka`, 2026):**
  * **Full annual maximum:** **€5,966.73 / yr** (`21 × €284.13`; monthly payroll flat deduction **`€497.23 / mo`**).
  * **Full-allowance threshold (tightened 2026!):** annual partial tax base **≤ €26,083.13** (`91.8 × €284.13`).
  * **Phase-out formula** (for `€26,083.13 < TB < €43,983.32`): `NČZD = €14,661.11 − (TB / 3)` (`51.6 × ŽM − TB/3`, rounded up to eurocent).
  * **Phases out to €0** at tax base **≥ €43,983.32**.
* **Child Tax Bonus (*Daňový bonus na dieťa*, 2026):**
  * **€100 / mo** per dependent child **under age 15**.
  * **€50 / mo** per dependent child **aged 15 to 17** *(no bonus from age 18+)*.
  * **Income phase-out:** begins once partial tax base exceeds **1.5× avg wage from 2 yrs prior = €27,432 / yr** (`~€2,286 / mo`), reduced by **€0.10 per €1** above the threshold (subject to % of tax base cap by number of children). Requires ≥ 90% Slovak-source income if taxpayer has foreign income (reconciled at year-end).
* **Filing Deadline:** **31 March** (2026 return due **31 March 2027**); **+3 months (30 June)** / **+6 months (30 September)** with foreign income by notification. Employees with only Slovak employment income may request **employer annual reconciliation** (*ročné zúčtovanie dane*) by 15 February.

---

### 3.3 Self-Employed / Sole Traders (`SZČO`, 2026)

Macro anchor: **2024 average monthly wage = €1,524.00**.

| Parameter | 2026 Rule |
| --- | --- |
| **Preferential Tax Rate** | **15%** flat rate on active business income if annual **taxable revenues ≤ €100,000**. Above €100,000, standard progressive PIT brackets apply (**19% / 25% / 30% / 35%**). |
| **Flat-Rate Expenses (*paušálne výdavky*)** | **60%** of gross business revenue, **capped at €20,000 / year**, **plus** actual paid social & health insurance contributions on top. Not available to full-year VAT payers. |
| **Social Insurance — Standard Minimum (2026)** | Base raised **50% → 60%** of avg wage (`€1,524 × 0.60 =` **`€914.40 / mo`**) × **33.15%** (`4.4%` sickness + `18%` old-age + `6%` invalidity + `4.75%` reserve fund) = **`€303.11 / mo`**. Regular bases above **€9,144.00** use the **`1.486`** divisor coefficient (`(income − expenses + paid levies) / 1.486 / 12`). |
| **Social Insurance — Low-Income Micro-Contribution (eff. 1 Jul 2026)** | If prior-year gross income was **`€2,876.91 – €9,144.00`**: reduced base `€396.24` × `33.15%` = **`€131.34 / mo`**. **Effective 1 July 2026** (**1 Oct 2026** if extended return; **Jan–Jun 2026 stays minimum €303.11**). Below `€2,876.90`: exempt. |
| **Social Insurance — Newcomer Holiday (2026)** | Shortened from 12 → **6 months**: starts on the **1st day of the 6th calendar month after registration** at the **`€131.34/mo` micro-levy** (applies **only** to first-time entrepreneurs or after a **> 60-month break**). |
| **Health Insurance — Minimum (2026–2027)** | Base **50%** of avg wage (`€1,524 × 0.50 =` **`€762.00 / mo`**) × **16.0%** *(temporary **1 Jan 2026 – 31 Dec 2027** per § 38ezk Act 580/2004; reverts to **15%** on 1 Jan 2028; **ZŤP disabled half = 8%**, min **€60.96/mo**)* = **`€121.92 / mo`**. **No upper ceiling.** |
| **Combined Mandatory Minimum Monthly Levies** | **`€425.03 / mo`** (`€303.11` social + `€121.92` health; excludes micro-contribution tier). |
| **Financial Transaction Tax (FTT)** | **EXEMPT (€0)** effective **2026-01-01** (sole traders carved out of Act 279/2024 Z. z.). |

---

### 3.4 Employment & Payroll Social/Health Contributions (2026)

* **2026 Statutory Minimum Wage:** **€915.00 / month** or **€5.259 / hour** (higher difficulty grades apply per Labour Code). Standard week: max **40 hrs**; basic leave: **4 weeks** (**5 weeks** if age ≥ 33 or permanently caring for a child).
* **Sickness Pay (NEW 2026):** For ordinary sickness starting ≥ **2026-01-01**, employer covers days **1–14** (up from 1–10); Sociálna poisťovňa takes over on day **15**.
* **Maximum Monthly Assessment Base (Social Insurance, 2026):** **11×** avg wage (`11 × €1,524 =` **`€16,764.00 / month`**; raised from 7× in 2025). **Exception:** Employer **accident insurance (`0.8%`)** and **all health insurance** have **NO upper ceiling**.

#### Statutory Contribution Breakdown (2026 — Ordinary Private-Sector Employee)

| Fund / Branch | Employee Rate | Employer Rate | Upper Monthly Cap (2026) |
| --- | --- | --- | --- |
| Sickness (*nemocenské*) | **1.40%** | **1.40%** | €16,764.00 |
| Old-age pension (*starobné*) | **4.00%** | **14.00%** | €16,764.00 |
| Invalidity (*invalidné*) | **3.00%** | **3.00%** | €16,764.00 |
| Unemployment (*v nezamestnanosti*) | **1.00%** | **0.50%** | €16,764.00 |
| Short-time work support (*financovanie podpory / kurzarbeit*) | — | **0.50%** | €16,764.00 |
| Guarantee (*garančné*) | — | **0.25%** | €16,764.00 |
| Accident (*úrazové*) | — | **0.80%** | **None (uncapped)** |
| Reserve fund of solidarity (*rezervný fond solidarity*) | — | **4.75%** | €16,764.00 |
| **Subtotal Social Insurance (`Sociálna poisťovňa`)** | **9.40%** | **25.20%** | — |
| **Public Health Insurance (`Zdravotná poisťovňa`)** *(temp. 2026–2027; § 38ezk Act 580/2004)* | **5.00%** *(ZŤP: **2.50%**; reverts to **4%** on 2028-01-01)* | **11.00%** *(ZŤP: **5.50%**; reverts to **10%** on 2028-01-01)* | **None (uncapped)** |
| **TOTAL STATUTORY PAYROLL LEVIES** | **14.40%** | **36.20%** | — |

---

### 3.5 Investments, Capital Gains, Crypto, Wealth & Expat Rules

| Area | 2026 Rule |
| --- | --- |
| **Dividends (individual)** | **7%** WHT on profits earned **≥ 2025-01-01** (10% for **2024** profits only; 0% for 2004–2016; **35%** non-cooperative states). **No health insurance** on dividends for profits earned from 2017 onward. |
| **Interest (bank / non-state bonds)** | **19%** WHT (final tax on domestic bank deposits). |
| **Listed Securities / ETFs (1-Year Time Test)** | **100% exempt** from PIT & health insurance if admitted to trading on a **regulated market**, not business assets, and held **> 1 year (365 days)**. Sold ≤ 1 year: taxed at progressive PIT (**19%–35%**) + health insurance (**16%** self-payer annual reconciliation). |
| **Real Estate Disposal (5-Year Time Test)** | **100% exempt** if owned **> 5 years** (not held as business assets). Sold ≤ 5 years: gain taxed at progressive PIT + health insurance. |
| **Rental Income (§ 6(3))** | **€500/yr exemption**; actual expenses deductible (no 60% lump-sum); taxed at progressive PIT (**19%–35%**); no social/health insurance if not operated as business trade license. |
| **Private `s.r.o.` / Partnership / Coop Share Sales (NEW 2027)** | Under the **8 Dec 2026 parliamentary package** (*pending promulgation*, **§ 9(1)(u) ZDP**, eff. **2027-01-01**): individual capital gains on sales of `s.r.o.`, partnership, or cooperative shares held **> 5 years** are **exempt** from PIT. |
| **Cryptocurrency (2026)** | Prior 7% long-term crypto experiment was **repealed**. Gains treated as "other income" (§ 8 ZDP): taxed at **progressive PIT (19% / 25% / 30% / 35%)** **PLUS health insurance (16%; 8% ZŤP)** — paid **health insurance is deductible** against the taxable crypto base. Crypto-to-crypto swaps are taxable disposal events. **Asymmetrical losses:** losses cannot offset other income or carry forward. **No 1-year exemption.** |
| **DAC8 / CARF (2026)** | **Effective 2026-01-01**: EU **DAC8** / OECD CARF obligates CASPs (including NBS MiCA-licensed & passported exchanges) to collect and automatically report Slovak resident crypto transactions and balances to `FS SR`. |
| **Wealth / Inheritance / Gift Tax** | **None (0%).** No net wealth tax, inheritance tax, or gift tax on private transfers. |
| **Expat Rules** | No special expat flat-tax or remittance-basis regime; standard residency (permanent home or ≥ 183 days) and progressive PIT apply. EU/EEA and DTT rules prevent double taxation and coordinate social security (`A1` certificate). |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `SkCountryFinanceHandler` Parameter Table (2026)

| Parameter Key | 2026 Value / Rule |
| --- | --- |
| `countryCode` / `currency` | `'SK'` / `'EUR'` (2 decimals) |
| `identifierRegexes.icDph` | `/^SK\d{10}$/` (+ mod-11 check on 10 digits) |
| `identifierRegexes.dic` | `/^\d{10}$/` |
| `identifierRegexes.ico` | `/^\d{8}$/` (+ weighted mod-11 weights `[8,7,6,5,4,3,2]`) |
| `identifierRegexes.rc` | `/^\d{6}\/?\d{3,4}$/` (mod-11 check, female month `+50`) |
| `identifierRegexes.iban` | `/^SK\d{22}$/` (ISO 13616 mod-97) |
| `vat.rates` | `{ standard: 0.23, reduced: 0.19, superReduced: 0.05, zero: 0.00 }` |
| `vat.registrationThresholdAnnualEur` | `50000` (next Jan 1) / `62500` (immediate same-day) |
| `vat.quarterlyTurnoverLimitEur` | `100000` (after >12 calendar months registered) |
| `vat.mixedCarInputVatCap` | `0.50` (eff. `2026-01-01`, **sunset `2028-06-30`**, § 85n; exempt: rental/taxi/driving-school/demo/short-term hire ≤30d; non-deductible VAT not CIT-deductible) |
| `vat.fxRateSource` | `'ECB_PREVIOUS_DAY'` (NBS reference rate day before tax point) |
| `vat.filingDueDayOfNextMonth` | `25` (`DPH`, `KV DPH`, `SV`) |
| `vat.intrastatThresholdsEur` | `{ arrivals: 1000000, dispatches: 1000000, agriArrivals: 200000, agriDispatches: 400000, dueDay: 15, assimilationWindow: '2024-10..2025-09' }` |
| `vat.kvDphXml.dialect` | `'SK_KVDPH_v2021'` — Sections `A.1`, `A.2`, `B.1`, `B.2`, `B.3.1` (`<€3k`), `B.3.2` (`≥€3k`), `C.1`, `C.2`, `D.1`, `D.2`; *opravný* = full replace, *dodatočný* = delta rows `1` cancel / `2` add |
| `eInvoicing.mandatoryStart` | `'2027-01-01'` (Peppol BIS Billing 3.0 / EN 16931 UBL 2.1, 5-corner *digitálni poštári*; 8 Dec 2026 grace: postman contract `'2027-02-28'` if chosen by `'2026-12-31'`, issue/report penalty grace `'2027-01-01'..'2027-06-30'`, buyer domestic reporting `false`, pre-2027 paper corrections until `'2030-06-30'`) |
| `cit.rateByTaxableRevenue` | `[{ maxRev: 100000, rate: 0.10 }, { maxRev: 5000000, rate: 0.21 }, { maxRev: Infinity, rate: 0.24 }]` *(cliff on revenue, whole profit base; 6-yr employee-housing depreciation per 8 Dec 2026 package)* |
| `cit.minimumTaxTiersEur` | `[{ maxRev: 50000, tax: 340 }, { maxRev: 250000, tax: 960 }, { maxRev: 500000, tax: 1920 }, { maxRev: 5000000, tax: 3840 }, { maxRev: Infinity, tax: 11520 }]` |
| `cit.microTaxpayerMaxRevenueEur` | `60000` (100% loss carryforward; standard cap 50%, 5 yrs) |
| `cit.rdSuperDeductionRate` | `1.00` (extra deduction, 5-yr carryforward) |
| `cit.advanceThresholdsEur` | `{ noneUpTo: 5000, quarterlyUpTo: 16600 }` (`>16600` monthly) |
| `wht.dividendByProfitYear` | `{ '2017-2023': 0.07, '2024': 0.10, '2025+': 0.07, nonCoop: 0.35, euCorporate: 0.00 }` |
| `wht.interestRoyalties` | `{ standard: 0.19, nonCoop: 0.35 }` |
| `ftt.enabled` / `ftt.repealDate` | `true` / `'2028-01-01'` *(corporates only; `szcoExempt: true` from 2026-01-01)* |
| `ftt.rates` | `{ bankTransfer: 0.004, bankTransferCapEur: 40.00, cashWithdrawal: 0.008, cashCapEur: null, cardAnnualFeeEur: 2.00 }` |
| `pit.brackets2026` | `[{ upTo: 43983.32, rate: 0.19 }, { upTo: 60349.21, rate: 0.25 }, { upTo: 75010.32, rate: 0.30 }, { upTo: Infinity, rate: 0.35 }]` |
| `pit.nczd2026` | `{ maxAnnual: 5966.73, monthlyPayroll: 497.23, fullUpTo: 26083.13, taperBase: 14661.11, taperDivisor: 3, zeroAt: 43983.32 }` |
| `pit.childBonus2026` | `{ under15Monthly: 100, age15to17Monthly: 50, phaseOutAnnualThreshold: 27432, phaseOutRate: 0.10 }` |
| `payroll.minWage2026` | `{ monthly: 915.00, hourly: 5.259 }` |
| `payroll.employerSickDays2026` | `14` (spells starting ≥ 2026-01-01) |
| `payroll.socialMaxMonthlyBase2026` | `16764.00` (11× €1,524; uncapped for health & accident `0.80%`) |
| `payroll.employeeRates2026` | `{ social: { sickness: 0.014, pension: 0.04, invalidity: 0.03, unemployment: 0.01, total: 0.094 }, health: 0.05, healthZtp: 0.025, healthReverts2028: 0.04 }` |
| `payroll.employerRates2026` | `{ social: { sickness: 0.014, pension: 0.14, invalidity: 0.03, unemployment: 0.005, kurzarbeit: 0.005, guarantee: 0.0025, accident: 0.008, reserve: 0.0475, total: 0.252 }, health: 0.11, healthZtp: 0.055, healthReverts2028: 0.10 }` |
| `szco.2026` | `{ taxRateUnder100k: 0.15, lumpSumPct: 0.60, lumpSumCapEur: 20000, minSocialBase: 914.40, socialRate: 0.3315, minSocialMonthly: 303.11, regularDivisor: 1.486, microSocialMonthly: 131.34, microEffectiveFrom: '2026-07-01', microEffectiveFromExtended: '2026-10-01', microIncomeMin: 2876.91, microIncomeMax: 9144.00, minHealthBase: 762.00, healthRate: 0.16, healthZtpRate: 0.08, minHealthMonthly: 121.92, minHealthZtpMonthly: 60.96, healthReverts2028: 0.15 }` |

---

### 4.2 Complete 2026 Worked Demo Scenario — Slovak `s.r.o.`

**Scenario Setup (Calendar Year 2026):**
* **Entity:** Slovak `s.r.o.`, standard monthly VAT payer, Slovak bank account, 100% owned by a Slovak tax-resident individual shareholder, 1 corporate debit card.
* **Employee:** 1 full-time ordinary private-sector employee, gross salary **`€3,000.00 / mo`** (`€36,000.00 / yr`), claims standard monthly NČZD (`€497.23`), no children, no disability (*ZŤP*).
* **Target Profit Before Tax:** **`€100,000.00`** → Because employer payroll cost alone is `€49,032.00`, the company **must** generate **> €100,000 revenue** to earn €100,000 profit — placing it in the **21% CIT bracket**, NOT the 10% bracket!

#### A. Employee Payroll & Employer Cost (2026)

| Line Item | Monthly (`€`) | Annual (`€`) | Rate / Rule |
| --- | ---: | ---: | --- |
| **Gross Salary** | **3,000.00** | **36,000.00** | ≤ €16,764 social cap |
| Employee Sickness | −42.00 | −504.00 | 1.40% |
| Employee Old-Age Pension | −120.00 | −1,440.00 | 4.00% |
| Employee Invalidity | −90.00 | −1,080.00 | 3.00% |
| Employee Unemployment | −30.00 | −360.00 | 1.00% |
| *Subtotal Employee Social* | *−282.00* | *−3,384.00* | **9.40%** |
| Employee Health Insurance *(2026 hike)* | −150.00 | −1,800.00 | **5.00%** *(was 4%)* |
| **Total Employee Levies** | **−432.00** | **−5,184.00** | **14.40%** |
| **Employee Partial Tax Base** | **2,568.00** | **30,816.00** | Gross − Levies |
| Less Monthly NČZD (flat payroll deduction) | −497.23 | *(reconciled below)* | `€5,966.73 / 12` |
| Monthly Taxable Base | 2,070.77 | — | ≤ €3,665.28 → 19% |
| Monthly PIT Advance Withheld | −393.44 | −4,721.28 | `2,070.77 × 19% = 393.4463` ↓ |
| **Monthly Net Cash Salary Paid** | **2,174.56** | **26,094.72** | `3,000 − 432 − 393.44` |
| **Annual Reconciliation (2026 NČZD Taper!)** | | | |
| Tapered Annual NČZD *(since €30,816 > €26,083.13)* | — | **4,389.11** | `14,661.11 − (30,816 / 3)` |
| True Annual Taxable Base | — | **26,426.89** | `30,816.00 − 4,389.11` |
| True Annual PIT (all in 19% bracket) | — | **5,021.10** | `26,426.89 × 19% = 5,021.1091` ↓ |
| **Annual Tax Underpayment (*nedoplatok*)** | — | **299.82** | `5,021.10 − 4,721.28` |
| **True Effective Annual Net Pay** | **2,149.58** | **25,794.90** | `36,000 − 5,184 − 5,021.10` |
| **Employer Cost on Top of Gross** | | | |
| Employer Sickness (`1.40%`) | 42.00 | 504.00 | Capped €16,764 |
| Employer Old-Age Pension (`14.00%`) | 420.00 | 5,040.00 | Capped €16,764 |
| Employer Invalidity (`3.00%`) | 90.00 | 1,080.00 | Capped €16,764 |
| Employer Unemployment (`0.50%`) | 15.00 | 180.00 | Capped €16,764 |
| Employer Short-Time Support (`0.50%`) | 15.00 | 180.00 | Capped €16,764 |
| Employer Guarantee (`0.25%`) | 7.50 | 90.00 | Capped €16,764 |
| Employer Accident (`0.80%`) | 24.00 | 288.00 | Uncapped |
| Employer Reserve Fund (`4.75%`) | 142.50 | 1,710.00 | Capped €16,764 |
| *Subtotal Employer Social* | *756.00* | *9,072.00* | **25.20%** |
| Employer Health Insurance (`11.00%`) | 330.00 | 3,960.00 | Uncapped |
| **Total Employer Levies** | **1,086.00** | **13,032.00** | **36.20%** |
| **Total Cost of Employment (P&L Expense)** | **4,086.00** | **49,032.00** | `3,000 + 1,086` |

#### B. Company VAT (23%), FTT, P&L, CIT (21%) & Dividend (7%)

| Line Item | Net / Amount (`€`) | VAT / Tax (`€`) | Gross / Note |
| --- | ---: | ---: | --- |
| Domestic B2B Sales Revenue | 160,000.00 | **+36,800.00** (23%) | 196,800.00 gross invoiced |
| Operating Expenses (12 monthly invoices × €900 net) | −10,800.00 | **−2,484.00** (23%) | 13,284.00 gross (`€1,107/mo`) |
| **Net VAT Payable to `FS SR` (DPH + KV DPH)** | — | **34,316.00** | `36,800.00 − 2,484.00` |
| Total Payroll Cost (`36,000 + 13,032`) | −49,032.00 | — | Tax/levy payments **FTT-exempt** |
| **FTT — Supplier wires** (`12 × €1,107 × 0.4%`) | −53.16 | — | `€4.428 → €4.43/mo` |
| **FTT — Net salary wires** (`12 × €2,174.56 × 0.4%`) | −104.40 | — | `€8.698 → €8.70/mo` |
| **FTT — Business payment card** (`1 card/yr`) | −2.00 | — | Flat €2.00 annual fee |
| Bank Account Fees (non-VAT-able) | −8.44 | — | Balances P&L to exact €100k |
| **Profit Before Tax (= Tax Base)** | **100,000.00** | — | `160,000 − 49,032 − 10,800 − 159.56 − 8.44` |
| **CIT Payable (21% — revenue €160k > €100k)** | — | **−21,000.00** | Floor *daňová licencia* = €960 (exceeded) |
| *Next-year CIT advance trigger* | — | *1,750.00 / mo* | `€21,000 > €16,600` → monthly |
| **Net Distributable Profit After CIT** | **79,000.00** | — | Available for dividend |
| **Dividend WHT (7% — 2026 profit year)** | — | **−5,530.00** | `79,000 × 7%` *(not 10%!)* |
| **Net Dividend to Shareholder** | **73,470.00** | — | Bank transfer triggers **€40.00 capped FTT** to `s.r.o.` in 2027 |

**Effective Corporate + Dividend Burden Summary:**
* **Revenue €160,000 (21% CIT + 7% Dividend):** `€21,000 + €5,530 = €26,530` → **26.53%** combined effective tax on €100,000 profit *(vs **16.30%** — `10% + 90% × 7%` — if annual taxable revenue had stayed ≤ €100,000!)*.
* **Employee Cash Efficiency:** Employer spends **€49,032.00** (`€4,086.00/mo`) → Employee keeps **€25,794.90** (`€2,149.58/mo`) after annual tax reconciliation (**52.61%** net-to-total-cost ratio; **47.39%** total tax & levy wedge).

---

## 5. Official Sources & Verification Date

**Verification Date:** **2026-12-20**

* **Finančná správa SR (Tax Administration):** <https://www.financnasprava.sk>
* **Finančná správa — Support & Accounting Books / Retention:** <https://podpora.financnasprava.sk/205768-%C3%9A%C4%8Dtovn%C3%A9-knihy-%C3%BA%C4%8Dtov%C3%BD-rozvrh> · <https://podpora.financnasprava.sk/263497-Uchov%C3%A1vanie-a-ochrana-%C3%BA%C4%8Dtovnej-dokument%C3%A1cie>
* **Finančná správa — VAT Returns, KV DPH & SV:** <https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/danove-podanie-dph> · <https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/kontrolny-vykaz-dph> · <https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/suhrnny-vykaz-dph/_1>
* **Finančná správa — 2026 VAT Guide & eFaktúra FAQs:** <https://www.financnasprava.sk/_img/pfsedit/Dokumenty_PFS/Zverejnovanie_dok/Sprievodca/Sprievodca_danami/2026/2026.01.13_DPH_2026.pdf> · <https://www.financnasprava.sk/_img/pfsedit/Dokumenty_PFS/Zverejnovanie_dok/Aktualne/DPH/2026/2026.11.20_009_DPH_2026_IM_FAQ_eFakt.pdf>
* **Sociálna poisťovňa (2026 Contribution Tables & Employer Guides):** <https://www.socpoist.sk/socialne-poistenie/platenie-poistneho/tabulky-platenia-poistneho/tabulky-platenia-poistneho-od-1-6> · <https://www.socpoist.sk/en/who-i-am/employer/sending-reports-and-documents/send-all-documents-correctly-and-time>
* **Slov-Lex (Primary Statutes):** <https://www.slov-lex.sk> — Act No. `595/2003 Z. z.` (Income Tax), Act No. `222/2004 Z. z.` (VAT), Act No. `431/2002 Z. z.` (Accounting), Act No. `507/2023 Z. z.` (Pillar Two), Act No. `278/2024 Z. z.` (2025 Consolidation), Act No. `279/2024 Z. z.` (FTT), Act No. `261/2025 Z. z.` (2026 Consolidation), Act No. `384/2025 Z. z.` (eKasa / Cashless Payments), Act No. `385/2025 Z. z.` (eFaktúra).
* **Register of Financial Statements (`RÚZ`) & Commercial Register (`ORSR`):** <https://www.registeruz.sk> · <https://www.orsr.sk>
* **Ministry of Labour (`MPSVR SR`) — Minimum Wage Difficulty Grades:** <https://www.employment.gov.sk/sk/praca-zamestnanost/vztah-zamestnanca-zamestnavatela/odmenovanie/minimalne-mzdove-naroky/>
* **Authoritative Practitioner Cross-Checks (2026):** PwC Worldwide Tax Summaries Slovakia (<https://taxsummaries.pwc.com/slovak-republic>), KPMG Slovakia Consolidation Alerts, Crowe Slovakia (Act 261/2025 Z. z.), Accace Slovakia, RSM Slovakia (Dec 2026 FTT repeal effective 2028-01-01).

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated:
- Fixed SZČO micro-levy (`€131.34/mo`) and `€2,876.91–€9,144` test effective date (**1 July 2026**; `1 Oct 2026` if extended return; `Jan–Jun 2026` stays min `€303.11`), added the **`1.486`** divisor coefficient for regular bases `> €9,144`, and clarified that the newcomer holiday begins on the 1st day of the 6th calendar month after registration at the `€131.34` micro-levy (first-time / `> 60-month` break only).
- Added § 85n 50% passenger-car VAT cap sunset (**30 June 2028**), exemptions (rental, taxi, driving-school, demo, short-term hire `≤ 30 days`), and non-CIT-deductibility of the disallowed VAT portion.
- Flagged the `5% EE / 11% ER / 16% SZČO` health rate (§ 38ezk Act 580/2004) as temporary (**1 Jan 2026 – 31 Dec 2027**, reverting to **`4% / 10% / 15%`** on 1 Jan 2028) and added disabled halves (`2.5% / 5.5% / 8%`, min `€60.96/mo`).
- Added the complete **8 December 2026 parliamentary package** (pending promulgation / collection number): 5-year individual `s.r.o.`/partnership/coop share-sale exemption (§ 9(1)(u), eff. 1 Jan 2027), eFaktúra 2027 penalty grace periods (`28 Feb 2027` postman contract if chosen by `31 Dec 2026`; `1 Jan–30 Jun 2027` issue/reporting grace; buyer domestic reporting dropped; pre-2027 paper corrections through `30 Jun 2030`), and 6-year employee-housing depreciation.
- Added crypto health-insurance deductibility and Intrastat `15th` filing deadline / `Oct 2024 – Sep 2025` assimilation window.
