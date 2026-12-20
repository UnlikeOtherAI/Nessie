# France (FR) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

**Prepared for:** Nessie CFO & Finance (`FrCountryFinanceHandler`)  
**Jurisdiction:** French Republic (`FR`) — Metropolitan France, Corsica, and Overseas Departments (DROM/DOM)  
**Verification Date:** 20 December 2026  
**Primary Legislative Texts:**
- **Loi de finances pour 2026 (LF 2026):** Loi n° 2026-103 du 19 février 2026 (JO 20 février 2026)
- **Loi de financement de la sécurité sociale pour 2026 (LFSS 2026):** Loi n° 2025-1403 du 30 décembre 2025 (JO 31 décembre 2025)
- **Loi de finances pour 2025 (LF 2025):** Loi n° 2025-127 du 14 février 2025 (relevant multi-year measures still in force in 2026)
- **SMIC December 2026 Revaluation:** Décret n° 2026-1082 (effective 1 December 2026)
- **Existing Nessie Country Skill Baseline:** [`docs/platform-skills/finance-accounting-fr/SKILL.md`](../../platform-skills/finance-accounting-fr/SKILL.md) and [`employment.md`](../../platform-skills/finance-accounting-fr/employment.md) (checked 7 December 2026)

> **Key 2026 Legislative Changes to Note (vs. 2024/2025 assumptions):**
> 1. **PFU / Social Levies Raised:** Under LFSS 2026 (Loi n° 2025-1403), CSG on most capital/securities income rose by +1.4 pts (9.2% → **10.6%**), raising prélèvements sociaux from 17.2% to **18.6%** and the **PFU (flat tax) from 30% to 31.4%** for dividends, interest, securities CGT, crypto (Art. 150 VH bis CGI), PEA/PER gains, and LMNP. Historic **17.2%** remains for assurance-vie, revenus fonciers, real estate CGT, PEL/CEL, and PEP.
> 2. **RGDU Replaces Fillon Reduction:** Effective **1 January 2026**, the *Réduction Générale Dégressive Unique* (RGDU) merges the former Fillon reduction and reduced maladie/famille employer rates into one formula covering salaries up to **3 SMIC** (anchored on the 1 January 2026 SMIC of €12.02/h / €21,876.40/yr).
> 3. **E-Invoicing Live (Wave 1):** Effective **1 September 2026**, all VAT-taxable French businesses must be able to **receive** e-invoices via a *Plateforme Agréée* (PA, formerly PDP); large companies and ETIs must also **issue** them and submit e-reporting. SMEs and microenterprises begin issuing on **1 September 2027**.
> 4. **TVA Simplified Regime Repealed (2027):** The general *régime simplifié d'imposition* (CA12) ends on **1 January 2027** (final CA12 for calendar-year 2026 due **4 May 2027**), shifting affected businesses to CA3 (quarterly by default if turnover ≤ €1M, monthly above).
> 5. **Tax Document Retention Extended (2027):** Under Art. 36 of the fraud-fighting law amending Art. L. 102 B LPF, tax retention rises from **6 to 10 years** for documents whose 6-year period expires after **1 January 2027** (aligning with the 10-year Commercial Code rule).
> 6. **Cash Register Self-Attestation Restored:** After LF 2025 repealed editor self-attestations, **Art. 125 of LF 2026** (effective 21 February 2026) restored individual editor attestations (model `BOI-LETTRE-000242`) alongside accredited certificates (NF525 / LNE).
> 7. **SMIC Revalued Across 3 Steps in 2026:** **1 Jan:** €12.02/h (€1,823.03/mo, RGDU anchor €21,876.40/yr) · **1 Jun:** €12.31/h (€1,867.02/mo; Mayotte €9.56/h) · **1 Dec:** €12.51/h (€1,897.35/mo; Mayotte €9.71/h, €1,472.68/mo) · Minimum garanti **€4.39**.

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Parameter | Value / Specification |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `FR` / `FRA` / `250` |
| **Currency** | Euro (`EUR`, `€`, 2 decimal places; comma `,` decimal separator in French statutory exports such as FEC) |
| **Language of Statutory Books** | French (Code de commerce, Art. L. 123-22) |
| **Tax Year (Individuals)** | Calendar year (1 January – 31 December) |
| **Accounting / Fiscal Year (Companies)** | Any 12-month period elected in bylaws (calendar year 1 Jan – 31 Dec is standard; first exercise may be up to 24 months) |
| **Tax Authority** | **DGFiP** (*Direction générale des finances publiques*) — [impots.gouv.fr](https://www.impots.gouv.fr) |
| **Social Security Authority** | **URSSAF** (*Unions de recouvrement des cotisations de sécurité sociale et d'allocations familiales*) — [urssaf.fr](https://www.urssaf.fr) & [net-entreprises.fr](https://www.net-entreprises.fr) |
| **Business Registration & Filing Portal** | **INPI Guichet Unique** — [procedures.inpi.fr](https://procedures.inpi.fr) (replaces legacy CFE portals; feeds RNE, SIRENE, Greffe/INPI) |
| **Accounting Standards Setter** | **ANC** (*Autorité des normes comptables*) — Plan Comptable Général (PCG) |

### 1.1 Statutory Identifier Formats & Validation Regexes

| Identifier | Description | Format & Checksum | Validation Regex |
| --- | --- | --- | --- |
| **TVA intracommunautaire** | EU VAT ID (prefix `FR` + 2-char key + 9-digit SIREN) | `FR` + 2 chars (digits or uppercase letters excluding `O` and `I` in key algorithm) + 9-digit SIREN. Key = `(12 + 3 * (SIREN % 97)) % 97` for numeric keys. | `^FR[0-9A-Z]{2}\d{9}$` (strict key-char: `^FR[0-9A-HJ-NP-Z]{2}\d{9}$`) |
| **SIREN** | Unique legal entity identifier (INSEE) | 9 digits; Luhn checksum (note: La Poste `356000000` uses a legacy sum-of-digits exception). | `^\d{9}$` |
| **SIRET** | Establishment identifier (`SIREN` + 5-digit `NIC`) | 14 digits; Luhn checksum (La Poste exception). | `^\d{14}$` |
| **SPI / NIF** | Individual tax identification number (*Numéro fiscal de référence*) | 13 digits; first digit is `0`, `1`, `2`, or `3` (digits 11–13 are control key mod 511 of digits 1–10). | `^[0-3]\d{12}$` |
| **NIR** | Social security number (*Numéro d'inscription au répertoire*) | 15 characters: sex (`1`/`2`, or provisional/temporary digits `3`/`4`/`7`/`8`), YY, MM (`01`–`12` or special), dept (`01`–`95`, `2A`/`2B` for Corsica, `97`–`99`), commune (3 digits), order (3 digits), + 2-digit key (`97 - (NIR13 % 97)`, with `2A` → `19`, `2B` → `18` before modulo). | `^[123478]\d{2}(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2[AB])\d{6}\d{2}$` (accept `[0-9]{2}` for MM to handle INSEE non-standard birth month codes `20`, `30–42`, `50–99`). |

### 1.2 Territorial Scope & Special Regimes

| Territory | ISO Subdivision / Dept | VAT (TVA) Applicability | Special Tax / Payroll Notes |
| --- | --- | --- | --- |
| **Metropolitan France** | `01`–`95` (excl. Corsica) | Standard rates: **20% / 10% / 5.5% / 2.1%** | Baseline CGI, URSSAF, PCG, and EU VAT territory. |
| **Corsica** | `2A`, `2B` | Special reduced rates: **20% / 13% / 10% / 2.1% / 0.9%** | Insularity reductions (Art. 297 CGI); CII rate 35% (medium) or 40% (small). |
| **Guadeloupe, Martinique, La Réunion** | `971`, `972`, `974` | DOM rates: **8.5% / 2.1% / 1.75% / 1.05%** | *Octroi de mer* applies to imports/local goods; CIR 50%, CII 60%; EU customs territory but outside EU VAT directive scope. |
| **Guyane (French Guiana) & Mayotte** | `973`, `976` | **Not applicable** (Art. 294-1 CGI) | Out of scope of TVA (*TVA non applicable*). Mayotte has a distinct SMIC (**€9.71/h** from 1 Dec 2026) and distinct social security schedule (*CSSM*). |
| **Monaco** | `MC` (customs/VAT union) | French TVA applies (`FR` VAT numbering via Monaco fiscal rules) | Bilateral fiscal/VAT customs union for TVA; distinct corporate/personal tax rules. |
| **COMs (Saint-Martin, Saint-Barthélemy, Polynesia, New Caledonia, etc.)** | `975`, `977`, `978`, `986`–`988` | Separate local tax regimes (not French TVA) | Autonomous fiscal codes; verify local treaties individually. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Impôt sur les sociétés* — IS)

| Element | 2026 Rule / Rate | Conditions & Notes |
| --- | --- | --- |
| **Standard Rate** | **25%** | All profits above €42,500 (or all profits if ineligible for SME rate). |
| **SME Reduced Rate (*taux réduit PME*)** | **15%** on first **€42,500** of taxable profit | Requires ALL of: (1) HT turnover **≤ €10,000,000** (annualized), (2) share capital **100% paid up**, (3) **≥ 75%** held continuously by individuals (or qualifying SMEs meeting the same test). |
| **Social Surcharge (*Contribution sociale sur l'IS*)** | **3.3%** | Assessed on gross IS **exceeding €763,000** per 12-month period. Exempt if turnover < €7.63M AND ≥75% owned by individuals (or qualifying companies). |
| **Exceptional Large-Company Surtax (LF 2025 / LF 2026)** | **2025:** ≥€1B CA (20.6% for €1B–€3B; 41.2% for ≥€3B)<br>**2026 (extended by LF 2026):** threshold raised to **`≥ €1.5B` CA** — **20.6%** (€1.5B–€3B CA) / **41.2%** (≥€3B CA) | Assessed on the average of current-year and prior-year IS; **smoothing zone applies for `€1.5B–€1.6B` CA** (and €3B–€3.1B). Mandatory **98% advance instalment due 15 December 2026** (calendar FY). ETIs between €1B and €1.5B excluded in 2026. |
| **IP Box (Art. 238 CGI)** | **10%** reduced IS rate | Optional regime on qualifying net income from patents, patentable inventions, and copyrighted software (nexus-ratio formula). |
| **Long-Term Participation Share Gains (Art. 219 I a quinquies CGI)** | **0%** with **12% *quote-part*** → **3% effective tax** | Capital gains on qualifying *titres de participation* held ≥ 2 years (12% QPFC taxed at 25% standard IS rate = 3.00% effective). |
| **Tax Losses — Carryforward (*report en avant*)** | Unlimited in time | Capped at **€1,000,000 + 50%** of taxable profit exceeding €1,000,000 per year. |
| **Tax Losses — Carryback (*report en arrière*)** | **1 year** (optional) | Capped at **€1,000,000**; creates a refundable IS credit after 5 years if unused. |
| **Parent-Subsidiary Exemption (*régime mère-fille*)** | **95% exempt** (5% *quote-part de frais et charges* taxed at 25% → **1.25%** effective tax) | ≥5% ownership stake held for ≥2 years (1% QPFC inside a French tax consolidation group, *intégration fiscale*). |
| **R&D Tax Credit (CIR — Art. 244 quater B CGI)** | **30%** on eligible R&D ≤ **€100M**; **5%** above €100M (**50%** in DOM) | Updated by LF 2025/2026: overhead flat-rate reduced from 43% to **40%** of R&D staff costs; **jeunes docteurs** 2× multiplier abolished; patent/COV registration and technology-watch fees excluded. Filed on **Form 2069-A-SD**. |
| **Innovation Tax Credit (CII — SMEs only)** | **20%** mainland (reduced from 30%); **60%** DOM; **35%/40%** Corsica | Eligible base capped at **€400,000/yr** (max **€80,000** mainland credit). Extended through **31 December 2027**. |
| **Pillar Two (GloBE Minimum Tax — 15%)** | **15%** effective minimum tax | Applies to MNE & large domestic groups with consolidated revenue **≥ €750M** in ≥2 of the last 4 fiscal years. Transposed in France effective FYs starting **31 December 2023** (IIR + QDMTT *impôt complémentaire national*); UTPR applies from FYs starting **31 December 2024**. |
| **Quarterly Instalments (*acomptes d'IS*)** | **15 March, 15 June, 15 September, 15 December** (calendar FY) | 4 × 25% of prior-year IS (each instalment = 6.25% of prior-year profit at 25%, 3.75% at 15%). Form **2571-SD** (exempt if prior-year IS ≤ €3,000). |
| **Final Balance (*solde d'IS*)** | **15 May** (calendar FY) or 15th of the 4th month post FY-end | Form **2572-SD** (EDI-PAI). |
| **Annual Return (*liasse fiscale*)** | **2nd business day after 1 May** (calendar FY) or **+3 months** after FY-end | Form **2065-SD** + annexes (2050–2059 simplified or normal), mandatory electronic **EDI-TDFC** (or EFI for micro/small eligible entities). |

### 2.2 Value Added Tax (*Taxe sur la valeur ajoutée* — TVA)

#### Rates (2026)

| Territory | Standard | Intermediate | Reduced | Super-Reduced / Particular |
| --- | --- | --- | --- | --- |
| **Metropolitan France** | **20%** | **10%** (restaurants, hospitality, passenger transport, certain home renovations, non-reimbursed meds) | **5.5%** (basic food, books, energy subscriptions, disability equipment, menstrual protection) | **2.1%** (reimbursed medicines, registered press, first 140 live performances) |
| **Corsica** | **20%** | **13%** (petroleum/fuels) / **10%** (real estate works, low-voltage electricity, on-site alcohol) | **2.1%** (food, reimbursed meds, transport, accommodation) | **0.9%** (certain live animals sold to non-taxable persons; first performances) |
| **Guadeloupe, Martinique, La Réunion** | **8.5%** | — | **2.1%** | **1.75%** (live slaughter animals to non-taxable persons) / **1.05%** (press, first 140 live performances) |
| **Guyane & Mayotte** | **N/A** (out of scope, Art. 294-1 CGI) | — | — | — |

#### *Franchise en base de TVA* Thresholds (2026 — Art. 293 B CGI)

The proposed single €25,000 threshold was **abandoned**. Enacted 2026 thresholds are:

| Activity Category | Base Threshold (N−1) | Enhanced Threshold (Current Year N) |
| --- | --- | --- |
| **Supply of goods, catering, accommodation** | **€85,000** | **€93,500** |
| **Services (general BIC/BNC)** | **€37,500** | **€41,250** |
| **Lawyers, authors, performing artists (regulated activity)** | **€50,000** | **€55,000** |
| **Lawyers, authors, artists (ancillary / non-regulated)** | **€35,000** | **€38,500** |

*Mechanics:* Exceeding the base threshold in N−1 (without exceeding the enhanced threshold) keeps the exemption for N, losing it on 1 January of N+1. Exceeding the **enhanced threshold** during N loses exemption **immediately** from the day of crossing (invoice must bear TVA from that date; exempt invoices must state *"TVA non applicable, art. 293 B du CGI"*).

#### Filing Regimes & 2027 Repeal of CA12

| Regime | 2026 Eligibility & Form | Deadlines & Notes | 1 January 2027 Change |
| --- | --- | --- | --- |
| **Normal Regime (*Régime réel normal*)** | **CA3** (Form 3310-CA3) **monthly** (or **quarterly** if annual net TVA due < **€4,000**) | Exact due date (generally 15th–24th of following month) shown in the taxpayer's DGFiP *espace professionnel*. | Absorbs the former simplified regime; **quarterly CA3 becomes default** when HT turnover (+ taxable acquisitions) ≤ **€1,000,000** (N−1) / €1,100,000 (N); monthly above or by option. |
| **Simplified Regime (*Régime simplifié* — RSI)** | **CA12** (Form 3517-S) annual + 2 semi-annual instalments (July 55%, December 40%) | Calendar FY: due **2nd business day after 1 May** (final 2026 CA12 due **4 May 2027**). Non-calendar FY: +3 months post-FY-end. | **REPEALED effective 1 January 2027** (Art. 38 LF; agricultural RSA and franchise en base remain unaffected). |

#### Cross-Border VAT, Reverse Charge & FX
- **Import VAT Reverse Charge (*auto-liquidation de la TVA à l'importation*):** **Mandatory** since 1 January 2022 for all VAT-registered entities; import VAT is automatically pre-filled on the CA3 (using DGFiP customs data) and simultaneously deducted on the same return (cash-flow neutral).
- **EU Reporting:**
  - **État récapitulatif TVA** (formerly part of DEB): monthly summary of intra-EU B2B supplies of goods (filed via Douane portal by 10th business day of following month).
  - **DES** (*Déclaration européenne de services*): monthly summary of intra-EU B2B services supplied (due 10th business day of following month).
  - **EMEBI** (*Enquête mensuelle statistique sur les échanges de biens intra-UE*): statistical trade survey for sampled enterprises above threshold.
- **FX Conversion for VAT:** Original foreign-currency invoice values must be preserved. Euro VAT conversion uses either the daily **Banque de France / ECB reference exchange rate** on the tax point date, or the customs monthly exchange rate (*taux de change mensuel douanier*) elected consistently.

### 2.3 Withholding Taxes (*Retenue à la source* — RAS)

| Income Type (Paid to Non-Residents) | Domestic Statutory Rate | Exceptions / EU Directives / Treaties |
| --- | --- | --- |
| **Dividends** | **25%** (corporate recipient, aligned with IS rate)<br>**12.8%** (individual recipient) | **0%** under **EU Parent-Subsidiary Directive** (≥10% stake, ≥2 yrs, EU/EEA qualifying entities); **75%** if paid to an NCST (*État ou territoire non coopératif*). Reduced/eliminated by tax treaties. |
| **Royalties & Certain Service Fees (Art. 182 B CGI)** | **25%** (aligned with IS rate) | **0%** under **EU Interest & Royalties Directive** (≥25% direct holding, ≥2 yrs); **75%** for NCSTs. Treaty rates typically 0%–10%. |
| **Interest** | **0%** (domestic exemption for non-NCST lenders) | **75%** if paid to or through an **NCST** (unless taxpayer proves no tax-avoidance purpose). |
| **Branch-Profits WHT (Art. 115 quinquies CGI)** | **25%** on after-tax profits deemed distributed by French branches of foreign corporations | Exempt where foreign head office is resident in an EU/EEA state (and subject to corporate tax) or reduced/eliminated under applicable DTTs. |

### 2.4 Local, Business & Transaction Taxes

| Tax | 2026 Rate / Threshold | Phase-Out / Key Notes |
| --- | --- | --- |
| **CFE (*Cotisation foncière des entreprises*)** | Municipal rate × rental value of business premises (minimum base depends on turnover brackets) | Component 1 of CET (*Contribution économique territoriale*). Exempt in creation year; 50% reduction in year 2. Form **1447-C** (creation) / payment **15 December**. |
| **CVAE (*Cotisation sur la valeur ajoutée des entreprises*)** | Max rate **0.28%** (turnover > €50M; progressive scale starting > €500k turnover) | Component 2 of CET. **Stabilized Phase-Out Schedule:** 2025: 0.19% (+ temp. surtax) · **2026: 0.28%** · **2027: 0.28%** · **2028: 0.19%** · **2029: 0.09%** · **2030: 0% (abolished)**. Form **1330-CVAE** / **1329-DEF** by 2nd business day after 1 May. |
| **CET Cap (*Plafonnement en fonction de la valeur ajoutée*)** | **1.531%** of value added (**Art. 1647 B sexies CGI**) | Trajectory: **2026–2027: 1.531%** · **2028: 1.438%** · **2029: 1.344%** · **2030: 1.25%** (CFE only). Relief claimed on Form **1327-CET**. |
| **C3S (*Contribution sociale de solidarité des sociétés*)** | **0.16%** on HT turnover **exceeding €19,000,000** | Allowance of €19M deducted from base; declared & paid on **net-entreprises.fr** by **15 May 2026**. |
| **Taxe sur les salaires** | **2026 Annual Progressive Brackets (per employee):**<br>• ≤ **€9,229**: **4.25%**<br>• **€9,229 – €18,423**: **8.50%**<br>• > **€18,423**: **13.60%**<br>**DOM flat rates:** **2.95%** (Guadeloupe, Martinique, La Réunion) · **2.55%** (Guyane, Mayotte) | Applies only to employers **not subject to TVA** on ≥90% of turnover (banks, insurers, medical, holdings). **Décote:** exempt if annual tax ≤ **€1,200**; partial relief `3/4 × (€2,040 − tax)` between €1,200 and **€2,040**. **Nonprofit *abattement*:** **€24,256**. Paid monthly/quarterly/annually via Form **2501/2502**. |
| **DMTO (*Droits de mutation à titre onéreux* — Real Estate Transfer Tax)** | Standard dept share 4.50% + communal 1.20% + State collection fee 2.37% of dept = **~5.81%** total.<br>**Optional Hike (1 Apr 2025 – 31 Mar 2028):** departments may raise dept share up to **5.00%** → **~6.32%** total. | Applies to existing property transfers (*ancien*); reduced rates for new-builds subject to TVA. Share transfers: 0.1% (SA/SAS) or 3% (SARL after €23k abatement); 5% for real estate-rich entities (*prépondérance immobilière*). |
| **French DST (*Taxe sur les services numériques* — TSN)** | **3%** of French-attributable revenue | Entities with **≥ €750M** worldwide and **≥ €25M** French digital-service turnover (online intermediation, targeted advertising). |
| **French FTT (*Taxe sur les transactions financières* — TTF)** | **0.4%** (raised from 0.3% effective **1 April 2025**, LF 2025) | Acquisitions of equity securities of French-headquartered companies with market cap **> €1B** (as of 1 Dec N−1); Art. 235 ter ZD CGI. Intraday trades, primary issuances, and ETFs generally exempt. |

### 2.5 Statutory Accounting, Financial Reporting & Audit

- **PCG 2025 Modernization (Règlement ANC n° 2022-06):** Mandatory for fiscal years opening on or after **1 January 2025** (applicable throughout **2026**). Modernizes chart of accounts (fewer base accounts), standardizes balance sheet/income statement formats, abolishes *transferts de charges* accounts, and strictly restricts *résultat exceptionnel* to major and unusual events.
- **Consolidated Statements:** **IFRS** (EU-endorsed) mandatory for EU-listed companies; optional for unlisted groups (otherwise French GAAP — Règlement ANC n° 2020-01).
- **EU Directive 2023/2775 Size Thresholds** (transposed via **Décret n° 2024-152** of 28 Feb 2024; 2 of 3 criteria):
  - **Micro-enterprise:** Balance sheet ≤ €450k · Turnover ≤ €900k · Employees ≤ 10
  - **Small enterprise (*petite entreprise*):** Balance sheet ≤ **€7.5M** · Turnover ≤ **€15M** · Employees ≤ **50**
  - **Medium enterprise:** Balance sheet ≤ €25M · Turnover ≤ €50M · Employees ≤ 250
  - **Large enterprise:** Exceeds 2 of 3 medium thresholds
- **Statutory Audit (*Commissaire aux comptes* — CAC) Thresholds** (Art. L. 225-218 / D. 221-5 C. com., standalone commercial companies):
  - **Entry trigger:** Exceeding **2 of 3 limits at ONE year-end** triggers mandatory CAC appointment for the **following fiscal year**.
  - **Exit test:** Remaining **below 2 of 3 limits for 2 consecutive fiscal years** allows exiting the mandate.
  - **Standalone limits:** Balance sheet **€5,000,000** · HT Turnover **€10,000,000** · Average employees **50**.
  - **Significant-subsidiary group thresholds** (subsidiaries of "small groups"): Balance sheet **€2,500,000** · HT Turnover **€5,000,000** · Average employees **25** (separate EIP/PIE designation rules apply).
- **Filing at Greffe / INPI Guichet Unique:** Annual accounts (*comptes annuels*) must be approved by shareholders within **6 months** of FY-end and filed via INPI Guichet Unique within **1 month** (or **2 months** if filed electronically) of approval. Micro/small/medium companies may elect confidentiality options (*déclaration de confidentialité*) for balance sheet (micro), income statement (small), or abbreviated publication (medium).
- **Document Retention Periods:**
  - **Commercial Code (Art. L. 123-22):** **10 years** from financial year-end (ledgers, invoices, supporting evidence).
  - **Tax Code (LPF, Art. L. 102 B):** **6 years** historically, **extended to 10 years effective 1 January 2027** for all documents whose 6-year period expires after 1 January 2027 (e.g., 2021 tax documents must now be kept through 2031).
  - **Payslips (*bulletins de paie*):** **5 years** (employer copy, Labour Code).

### 2.6 E-Invoicing, CTC (E-Reporting), FEC Audit File & Fiscalization

#### Reform Timetable & Platforms (*Plateforme Agréée* — PA, formerly PDP)

| Milestone | Scope | Requirement |
| --- | --- | --- |
| **1 September 2026** | **All VAT-taxable French-established businesses** (incl. microenterprises in *franchise en base*) | **Mandatory receipt** of domestic B2B e-invoices via an accredited **Plateforme Agréée (PA)**. |
| **1 September 2026** | **Large enterprises & ETIs** (and VAT groups containing them) | **Mandatory issuance** of domestic B2B e-invoices + **e-reporting** (B2C & international transactions + payment data for services taxed on collection). |
| **1 September 2027** | **SMEs & Microenterprises** | **Mandatory issuance** of domestic B2B e-invoices + **e-reporting**. |

- **Accepted Structured Formats:** **Factur-X** (hybrid PDF/A-3 + XML), **UBL 2.1**, **CII** (UN/CEFACT Cross-Industry Invoice). Original structured or complete hybrid files must be stored as issued/received — an ordinary PDF or scan does **not** satisfy compliance.
- **E-Reporting Windows (Monthly Normal Regime):** Transaction e-reporting has **3 decadal windows per month** (**1–10**, **11–20**, **21–month-end**); **payment e-reporting** (for services with TVA *sur les encaissements*) is **monthly**. **Transmission deadline: +10 days** after the end of each reporting window (or month-end for payment e-reporting). Preserve **PA lifecycle statuses & references** (issued, deposited, rejected, refused, paid).

#### FEC — *Fichier des Écritures Comptables* (Art. L. 47 A & A. 47 A-1 LPF)

Mandatory electronic audit file for **every** taxpayer keeping computerized accounts; must be delivered immediately at the start of a DGFiP tax audit (*vérification de comptabilité*). Validated via DGFiP's official **`TestComptaDemat`** tool.

- **Encoding & File Format:** **Art. A. 47 A-1 LPF** specifies **ASCII**, **ISO 8859-15**, or **EBCDIC** (UTF-8 without BOM is widely used and accepted by modern DGFiP `TestComptaDemat` workflows, though strict statutory text cites ASCII / ISO 8859-15 / EBCDIC — validate encoding during export checks). Flat text (`.txt`) or XML (per DGFiP XSD).
- **Delimiter:** Pipe **`|`** (preferred) or horizontal tab **`\t`** (no delimiter inside field values; no trailing delimiter).
- **Header Row:** Exact 18 column names in exact order below.
- **Date Format:** Strict **`YYYYMMDD`** (`AAAAMMJJ`, e.g., `20261231`), no slashes or hyphens.
- **Decimal Format:** **Comma `,`** (e.g., `1250,50`), **no** thousands separators, no currency symbols. Either `Debit` or `Credit` is populated (zero `0,00` in the other, or blank where specified; Nessie uses `0,00`).
- **File Naming Convention:** `<SIREN>FEC<YYYYMMDD>.txt` (e.g., `123456789FEC20261231.txt`, where date = FY-end date).
- **Immutability:** Must contain **validated, balanced, sequential** entries (`ValidDate` non-empty; `sum(Debit) == sum(Credit)` per `EcritureNum` and globally).

| # | Exact Column Name | Type | Description / Rule |
| ---: | --- | --- | --- |
| 1 | `JournalCode` | Alphanumeric | Journal code (e.g., `VT` sales, `AC` purchases, `BQ` bank, `OD` misc, `PA` payroll) |
| 2 | `JournalLib` | Alphanumeric | Journal label (e.g., `Journal des ventes`) |
| 3 | `EcritureNum` | Alphanumeric | Sequential, gap-free entry number per journal |
| 4 | `EcritureDate` | Date `YYYYMMDD` | Accounting posting date |
| 5 | `CompteNum` | Alphanumeric | PCG account number (min 3 digits, e.g., `411000`, `706000`, `445710`) |
| 6 | `CompteLib` | Alphanumeric | PCG account label |
| 7 | `CompAuxNum` | Alphanumeric | Auxiliary sub-ledger account (customer/supplier code; optional value, column **mandatory**) |
| 8 | `CompAuxLib` | Alphanumeric | Auxiliary account name (optional value, column **mandatory**) |
| 9 | `PieceRef` | Alphanumeric | Supporting document reference (invoice/receipt/payroll ID) |
| 10 | `PieceDate` | Date `YYYYMMDD` | Supporting document date |
| 11 | `EcritureLib` | Alphanumeric | Entry line description (in French) |
| 12 | `Debit` | Numeric (`,`) | Debit amount in EUR (e.g., `1200,00`) |
| 13 | `Credit` | Numeric (`,`) | Credit amount in EUR (e.g., `0,00`) |
| 14 | `EcritureLet` | Alphanumeric | Matching/reconciliation code (*lettrage*, optional value) |
| 15 | `DateLet` | Date `YYYYMMDD` | Matching date (optional value) |
| 16 | `ValidDate` | Date `YYYYMMDD` | Final validation/lock date of the entry (mandatory for closed periods; cannot precede `EcritureDate` rules) |
| 17 | `Montantdevise` | Numeric (`,`) | Amount in original foreign currency (if non-EUR; blank/optional otherwise) |
| 18 | `Idevise` | Alphanumeric | ISO 4217 currency code (e.g., `USD`, `GBP`; blank or `EUR` if domestic) |

*(Strict **`TestComptaDemat`** Guard: Emit **strictly 18 columns** in exact order — do **not** append extra/19th columns unless expressly mandated by a specific statutory consolidation exception.)*

#### Cash Register Fiscalization (NF525 / LNE — Art. 286 I 3° bis CGI)
- Every VAT-taxable business recording B2C payments via POS/cash-register software must guarantee **inalterability, security, retention, and archiving** (*ISCA*).
- **2026 Rule (Art. 125 LF 2026, effective 21 Feb 2026):** After LF 2025 repealed editor self-attestations (originally forcing third-party certification by 31 Aug 2026), **LF 2026 restored both proof options on equal footing**:
  1. Accredited third-party certificate (**NF525** by Infocert or **LNE**), **OR**
  2. Individual editor attestation (*auto-attestation*) strictly matching official template **`BOI-LETTRE-000242`**.

---

## 3. Personal Taxes (Individuals, Sole Traders, Directors, Investors, Expats)

### 3.1 Tax Residency & Exit Tax
- **Domestic Residency Criteria (Art. 4 B CGI — any ONE suffices):**
  1. *Foyer* (permanent home/family center) in France;
  2. *Lieu de séjour principal* (>183 days in France, or more time in France than any other country);
  3. Primary professional activity in France (unless ancillary);
  4. *Centre des intérêts économiques* (center of economic interests/investments) in France.
- **Exit Tax (Art. 167 bis CGI):** Applies when a French tax resident (≥6 of the last 10 years) relocates abroad holding substantial corporate shares worth **> €800,000** or representing **≥ 50%** of profits. Unrealized gains are taxed at 12.8% IR + 18.6% PS (deferred automatically for EU/EEA moves; cancelled after **2 years** if shares ≤ €2.57M or **5 years** if > €2.57M, for post-2019 departures).

### 3.2 Personal Income Tax (*Impôt sur le revenu* — IR)

#### 2026 Progressive Brackets (Applied in 2026 to 2025 Income, Indexed +0.9% by LF 2026)

| Taxable Income per Part (*Quotient Familial*) | Marginal Rate (TMI) |
| --- | :---: |
| Up to **€11,600** | **0%** |
| **€11,601 – €29,579** | **11%** |
| **€29,580 – €84,577** | **30%** |
| **€84,578 – €181,917** | **41%** |
| Above **€181,917** | **45%** |

- **Quotient Familial (QF):** Single = **1 part**; married/PACS = **2 parts**; first 2 dependent children = **+0.5 part each**; 3rd+ child = **+1 part each**.
- **QF Advantage Cap (2026 / 2025 income):** **€1,807** per standard additional half-part; **€4,262** for first additional half-part of a single parent (*parent isolé*, box `T`); **€1,079** for widowed/single/divorced having raised a child alone for ≥5 years.
- **Décote (Low-Income Reduction, 2026):**
  - Single: applies if gross IR < **€1,982** → `897 − (0.4525 × gross_IR)`
  - Couple: applies if gross IR < **€3,277** → `1,483 − (0.4525 × gross_IR)`
- **Standard Employment Deduction:** **10%** flat deduction on salary *net imposable* (**min €509 – max €14,555** for 2026 / 2025 income; optional *frais réels*).

#### High-Income Surtaxes: CEHR & CDHR (2026)
- **CEHR (*Contribution exceptionnelle sur les hauts revenus* — Art. 223 sexies CGI):**
  - Single: **3%** on RFR €250,001–€500,000; **4%** above €500,000.
  - Couple: **3%** on RFR €500,001–€1,000,000; **4%** above €1,000,000.
- **CDHR (*Contribution différentielle sur les hauts revenus* — Reconducted by LF 2026):**
  - Guarantees a **20% minimum effective IR + CEHR tax rate** on adjusted RFR for households exceeding **€250,000** (single) or **€500,000** (couple).
  - **2026 adjustments:** CEHR attributable to exceptional income is counted at 25% (matching the 1/4 inclusion of exceptional income); revised rules for tax credits/reductions.
  - **Mandatory 95% Advance Instalment:** Paid online on `impots.gouv.fr` between **1 December and 15 December 2026** (20% penalty for omission/material under-estimation). Remains active until France's public deficit drops below 3% of GDP.

#### Withholding & 2026 Filing Deadlines
- **PAS (*Prélèvement à la source*):** Monthly withholding via employer **DSN** (salaries) or direct bank debit instalments (self-employed/rental income).
- **2026 Annual Declaration (2025 Income, `impots.gouv.fr` Form 2042):**
  - **Paper** (eligible exceptions only): **19 May 2026**
  - **Zone 1** (Depts `01`–`19` + non-residents): **21 May 2026**
  - **Zone 2** (Depts `20`–`54`, incl. Corsica): **28 May 2026**
  - **Zone 3** (Depts `55`–`974`/`976`): **4 June 2026**

### 3.3 Self-Employed / *Micro-Entrepreneur* / *Entreprise Individuelle* (2026)

| Category | Micro Turnover Ceiling (2026) | Flat Tax Abatement | URSSAF Micro-Social Rate (2026) | *Versement libératoire* IR Rate |
| --- | ---: | :---: | :---: | :---: |
| **Micro-BIC — Goods, retail, food, classic accommodation** | **€203,100** | **71%** | **12.30%** | **1.0%** |
| **Micro-BIC — Commercial/artisan services & long-term furnished** | **€83,600** | **50%** | **21.20%** | **1.7%** |
| **Micro-BIC — Classified tourist furnished (*meublé classé*)** | **€83,600** | **50%** | **6.00%** (mandatory URSSAF if > €23k/yr) | **1.7%** (check classification) |
| **Micro-BIC — Non-classified tourist furnished** | **€15,000** | **30%** | *Micro-social abolished → standard TNS real regime* | *N/A* |
| **Micro-BNC — Liberal professions (SSI)** | **€83,600** | **34%** | **25.60%** | **2.2%** |
| **Micro-BNC — Regulated liberal (CIPAV)** | **€83,600** | **34%** | **23.20%** | **2.2%** |

- ***Versement libératoire* Eligibility (2026):** Prior-2-year (2024) RFR per QF part ≤ **€29,315** (upper bound of 2nd IR bracket for reference year N−2).
- **EI Standard (*régime réel*):** Default opt-out or above thresholds; subject to standard TNS cotisations (SSI) calculated on net profit, or optional IS taxation (*assimilation EURL*).
- **TNS Majority-Manager Dividends (SARL/EURL *gérant majoritaire*):** Dividends (plus distributed share premiums and shareholder loans) **exceeding 10% of share capital** (including premiums and average shareholder current-account balance) are **subject to SSI social contributions** (Art. L. 131-6 CSS) rather than solely 18.6% social levies.
- **Micro-Entrepreneur CFP (*Contribution à la formation professionnelle*):** Additional mandatory training contribution on turnover — **0.10%** (commercial/BIC goods), **0.20%** (liberal/BNC), **0.30%** (artisan).
- **PASS 2026 Ceiling:** **€48,060/year** (€4,005/month) governs pension, sickness, and disability caps for both TNS and employees.

### 3.4 Employment, Payroll & Social Security (2026)

#### Key 2026 Statutory Benchmarks

| Benchmark | 2026 Value | Effective Date / Source |
| --- | --- | --- |
| **PASS (Annual Social Security Ceiling)** | **€48,060** | 1 Jan – 31 Dec 2026 |
| **PMSS (Monthly)** / Quarterly / Daily / Hourly | **€4,005** / €12,015 / €220 / €30 | 1 Jan – 31 Dec 2026 |
| **SMIC — 1 January 2026 (Metropolitan)** | **€12.02/h** · **€1,823.03/mo** (35h) · **€21,876.40/yr** (`1,820 × €12.02`) | Also frozen base for **RGDU 2026** (`3× = €65,629.20`) |
| **SMIC — 1 June 2026 (Metropolitan / Mayotte)** | **€12.31/h** · **€1,867.02/mo** (35h) · Mayotte: **€9.56/h** | Mid-year automatic/statutory revaluation |
| **SMIC — 1 December 2026 (Metropolitan)** | **€12.51/h** · **€1,897.35/mo** (35h) (~€1,501.94 net) | Décret n° 2026-1082 |
| **SMIC — 1 December 2026 (Mayotte)** | **€9.71/h** · **€1,472.68/mo** (35h) | Décret n° 2026-1082 |
| **Minimum Garanti (2026)** | **€4.39** | Reference benchmark for benefits-in-kind (meals/housing) |
| **Working Time & Leave** | **35 h/week** statutory; **5 weeks** (30 working days / 25 business days) paid leave/yr | Labour Code |

#### Private-Sector Contribution Rates (2026)

*Bases:* **T1** = 0 to 1 PMSS (€4,005/mo; €48,060/yr) · **T2** = 1 to 8 PMSS (€4,005–€32,040/mo) · **CSG/CRDS base** = **98.25%** of gross salary (up to 4 PASS).

| Contribution | Base | Employee Rate | Employer Rate |
| --- | --- | :---: | :---: |
| **Maladie, maternité, invalidité, décès** | Total gross | — | **13.00%** *(reduced rates merged into RGDU)* |
| **Vieillesse plafonnée (Old Age — capped)** | T1 | **6.90%** | **8.55%** |
| **Vieillesse déplafonnée (Old Age — uncapped)** | Total gross | **0.40%** | **2.11%** |
| **Allocations familiales (Family)** | Total gross | — | **5.25%** *(reduced rates merged into RGDU)* |
| **AT/MP (Work Accidents)** | Total gross | — | **Variable** by risk/sector (typ. 0.5%–3%; ~0.7% office) |
| **Assurance chômage (Unemployment)** | Up to 4 PMSS | — | **4.00%** |
| **AGS (Wage Guarantee)** | Up to 4 PMSS | — | **0.25%** |
| **CSA (Autonomy Solidarity)** | Total gross | — | **0.30%** |
| **FNAL (Housing)** | T1 (<50) / Total (≥50) | — | **0.10%** (<50 staff) / **0.50%** (≥50 staff) |
| **Agirc-Arrco T1** | T1 | **3.15%** | **4.72%** |
| **Agirc-Arrco T2** | T2 | **8.64%** | **12.95%** |
| **CEG T1 / T2** | T1 / T2 | **0.86%** / **1.08%** | **1.29%** / **1.62%** |
| **CET** *(only if salary > 1 PMSS)* | T1 + T2 | **0.14%** | **0.21%** |
| **APEC** *(cadres only)* | Up to 4 PMSS | **0.024%** | **0.036%** |
| **Prévoyance Cadre (Death/Disability)** *(cadres only)* | T1 | — | **1.50%** *(statutory minimum employer contribution)* |
| **Versement Mobilité** *(employers ≥ 11 staff)* | Total gross | — | **Variable by AOM/municipality** (0%–3.2%; e.g. Île-de-France zones) |
| **Formation professionnelle** | Total gross | — | **0.55%** (<11 staff) / **1.00%** (≥11 staff) |
| **Taxe d'apprentissage** | Total gross | — | **0.68%** |
| **Dialogue social** | Total gross | — | **0.016%** |
| **CSG — Deductible** | 98.25% gross (≤4 PASS) | **6.80%** | — |
| **CSG — Non-deductible** | 98.25% gross (≤4 PASS) | **2.40%** | — |
| **CRDS — Non-deductible** | 98.25% gross (≤4 PASS) | **0.50%** | — |
| *(Total Salary CSG + CRDS)* | *98.25% gross* | **9.70%** *(9.2% CSG + 0.5% CRDS)* | — |

*(Note: Mandatory employer complementary health insurance `mutuelle` is 50%-funded by employer; rates vary by policy.)*

#### RGDU 2026 (*Réduction Générale Dégressive Unique*)
Replaces Fillon + reduced maladie/famille employer rates effective **1 January 2026** for gross remuneration **< 3 SMIC** (**€65,629.20/yr** using frozen 1 Jan 2026 SMIC of **€21,876.40** = `1,820 × €12.02`):

$$C = T_{\min} + T_{\delta} \times \left[\frac{1}{2} \times \left(\frac{3 \times \text{SMIC}_{\text{annuel}}}{\text{Rémunération}_{\text{annuelle}}} - 1\right)\right]^P$$

- `T_min = 0.0200` (2%) · `P = 1.75`
- `T_delta = 0.3781` (<50 employees, FNAL 0.10%) or `0.3821` (≥50 employees, FNAL 0.50%)
- Max coefficient at 1 SMIC: **0.3981** (<50 staff) / **0.4021** (≥50 staff). **Cliff rule:** coefficient remains floored at **2%** just **below** 3 SMIC (`< €65,629.20`), and drops to **0% at or above 3 SMIC** (`≥ €65,629.20`).

#### Operational Payroll & Reporting
- **DPAE (*Déclaration préalable à l'embauche*):** Filed with URSSAF **before** start date (earliest 8 days prior).
- **DSN (*Déclaration sociale nominative*):** Monthly per establishment (SIRET); technical spec **DSN 2026.1**. Due **5th** of following month (employers ≥50 staff) or **15th** of following month (<50 staff). Event signals (stoppage, termination) due within **5 working days**.
- **Work Stoppages:** *Attestation de salaire* to Assurance Maladie (track subrogation vs direct employee payment).
- **Exit Documents:** Work certificate, France Travail attestation, *reçu pour solde de tout compte*.

### 3.5 Investments, Capital Gains, Rental & Crypto (2026)

| Asset / Income Type | 2026 IR Rate | 2026 Social Levies (*Prélèvements sociaux*) | Combined Rate / Notes |
| --- | :---: | :---: | --- |
| **Dividends, Interest, Securities CGT** | **12.8%** (PFU default; optional progressive IR via box `2OP` with 40% dividend abatement) | **18.6%** *(CSG 10.6% + CRDS 0.5% + solidarité 7.5%)* | **31.4% PFU** *(raised from 30% by LFSS 2026)* |
| **Crypto-Assets (*actifs numériques*, Art. 150 VH bis CGI)** | **12.8%** (optional progressive scale) | **18.6%** | **31.4% PFU**. **DAC8** collection started **1 January 2026**; first automatic exchange with DGFiP in **2027**. |
| **PEA & PEA-PME** (>5 yrs) | **0%** (exempt from IR; **€150k** standard PEA cap, **€225k combined PEA + PEA-PME cap**) | **18.6%** *(new LFSS 2026 rate on affected net gains)* | Verify historical *taux historiques* rules for pre-2018 tranches. |
| **Assurance-vie & Capitalization Contracts** | >8 yrs after €4.6k/€9.2k allowance: **7.5%** on gains tied to premiums **≤ €150k** / **12.8%** on excess **> €150k** (post-27 Sep 2017 premiums) | **17.2%** *(retained exception)* | Exempted from LFSS 2026 +1.4 pt CSG hike. |
| **Unfurnished Rental (*Revenus fonciers*)** | Progressive IR (30% *micro-foncier* ≤€15k or *réel*) | **17.2%** *(retained exception)* | Exempted from LFSS 2026 +1.4 pt CSG hike. |
| **Furnished Rental (*LMNP*)** | Progressive IR (real regime or micro-BIC) | **18.6%** | Covered by LFSS 2026 +1.4 pt CSG hike (social levies if non-TNS; TNS URSSAF if >€23k tourist/LMP). |
| **Real Estate CGT (*Plus-values immobilières*, non-primary)** | **19%** (+ surtax 2%–6% if net gain > €50k) | **17.2%** *(retained exception)* | **Primary residence: 100% exempt.** Taper: **IR 0% after 22 years** (6%/yr yrs 6–21, 4% yr 22); **PS 0% after 30 years** (1.65%/yr yrs 6–21, 1.60% yr 22, 9%/yr yrs 23–30). |
| **PEL / CEL (pre-2018 historic) & PEP** | Per contract rules | **17.2%** *(retained exception)* | Exempted from LFSS 2026 hike. |

### 3.6 Wealth, Property & Inheritance / Gift Tax (2026)

- **IFI (*Impôt sur la fortune immobilière*):** Triggered if **net taxable real estate > €1,300,000** as of 1 January (30% discount on primary residence; deductible mortgages/property taxes). Form **2042-IFI** filed with IR return.
  - Progressive brackets (applied once >€1.3M): €0–€800k: **0%** · €800k–€1.3M: **0.50%** · €1.3M–€2.57M: **0.70%** · €2.57M–€5M: **1.00%** · €5M–€10M: **1.25%** · >€10M: **1.50%**.
  - **IFI *Décote* (Art. 977 CGI):** For net taxable real estate between **€1,300,000 and €1,400,000**, tax is reduced by `€17,500 − (1.25% × net_taxable_value)`.
- **Taxe foncière:** Annual local real estate tax assessed on owners (1 Jan ownership); payable October.
- **Inheritance & Gift Tax (*Droits de succession / donation* — Direct Line, Parent ↔ Child):**
  - Tax-free allowance: **€100,000 per parent per child every 15 years** (Art. 784 CGI; separate *don familial de sommes d'argent* €31,865 under conditions).
  - Direct-line progressive brackets (Art. 777 CGI, after allowance):
    - ≤ €8,072: **5%** · €8,072–€12,109: **10%** · €12,109–€15,932: **15%** · €15,932–€552,324: **20%** · €552,324–€902,838: **30%** · €902,838–€1,805,677: **40%** · > €1,805,677: **45%**.
  - Surviving spouse / PACS partner: **0% inheritance tax** (gift tax allowance €80,724).

### 3.7 Inbound / Expat Regime (*Régime des impatriés* — Art. 155 B CGI)
- **Eligibility:** Employees/officers recruited or seconded from abroad who were **not** French tax residents in the **5 calendar years** prior to starting duties.
- **Tax Exemptions (up to 31 Dec of the 8th calendar year following arrival — max ~8.99 years):**
  - Actual impatriation bonus (*prime d'impatriation*) **OR** optional **30% flat exemption** of total net compensation (capped by comparable local-hire reference salary).
  - **50% IR exemption** on eligible foreign-source passive income (dividends, interest, royalties, capital gains on securities) — **social levies (18.6%) still apply**.
  - Proportion of salary attributable to workdays performed outside France (combined cap options: 50% total comp or 20% foreign-days cap).

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `FrCountryFinanceHandler`

| Config Key | Value (2026) | Validation / Dialect Notes |
| --- | --- | --- |
| `countryCode` | `"FR"` | ISO 3166-1 alpha-2 |
| `currency` | `"EUR"` | 2 decimals; half-up rounding (`ROUND_HALF_UP`) |
| `vatNumberRegex` | `^FR[0-9A-HJ-NP-Z]{2}\d{9}$` | Also verify key `(12 + 3 * (siren % 97)) % 97` for numeric keys |
| `entityIdRegex.SIREN` | `^\d{9}$` | Luhn check (La Poste `356000000` exception) |
| `entityIdRegex.SIRET` | `^\d{14}$` | Luhn check; `slice(0,9) === SIREN` |
| `taxIdRegex.SPI` | `^[0-3]\d{12}$` | 13-digit personal NIF/SPI |
| `ssnRegex.NIR` | `^[123478]\d{2}(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2[AB])\d{6}\d{2}$` | 15 chars; sex `1`/`2` or temp `3`/`4`/`7`/`8`; mod-97 key check (`2A`→`19`, `2B`→`18`) |
| `tvaRates.metropolitan` | `{ standard: 0.20, intermediate: 0.10, reduced: 0.055, superReduced: 0.021 }` | Default zone |
| `tvaRates.corsica` | `{ standard: 0.20, fuel: 0.13, intermediate: 0.10, reduced: 0.021, superReduced: 0.009 }` | Dept `2A`, `2B` |
| `tvaRates.dom` | `{ standard: 0.085, reduced: 0.021, particular1: 0.0175, particular2: 0.0105 }` | Depts `971`, `972`, `974` |
| `tvaRates.exemptTerritories` | `["973", "976"]` | Guyane & Mayotte (out of TVA scope) |
| `tvaFranchiseThresholds2026` | `{ goods: [85000, 93500], services: [37500, 41250], lawyersRegulated: [50000, 55000], lawyersAncillary: [35000, 38500] }` | `[base_N_minus_1, enhanced_N]` |
| `tvaSimplifiedEndDate` | `"2027-01-01"` | Final CA12 for FY2026 due `"2027-05-04"`; 2027 CA3 quarterly threshold `1_000_000` |
| `isRates2026` | `{ standard: 0.25, smeReduced: 0.15, smeProfitCap: 42500, smeTurnoverCap: 10000000, ipBox: 0.10, ltcpShareEffective: 0.03, branchProfitsWht: 0.25, socialSurchargeRate: 0.033, socialSurchargeThresholdIS: 763000 }` | Exceptional surtax 2026: `{ minTurnover: 1500000000, smoothMax: 1600000000, rate1: 0.206, tier2Turnover: 3000000000, rate2: 0.412, instalmentPct: 0.98, instalmentDue: "2026-12-15" }` |
| `irBrackets2026` | `[{ upTo: 11600, rate: 0.00 }, { upTo: 29579, rate: 0.11 }, { upTo: 84577, rate: 0.30 }, { upTo: 181917, rate: 0.41 }, { upTo: null, rate: 0.45 }]` | Plus `qfCapPerHalfPart: 1807`, `empDeduction10Pct: { min: 509, max: 14555 }`, `decoteSingle: { threshold: 1982, fixed: 897, slope: 0.4525 }`, `decoteCouple: { threshold: 3277, fixed: 1483, slope: 0.4525 }` |
| `pfu2026` | `{ ir: 0.128, psStandard: 0.186, totalStandard: 0.314, psRealEstateAndLifeIns: 0.172, totalHistoric: 0.30 }` | `psStandard = CSG 0.106 + CRDS 0.005 + solidarité 0.075` |
| `payroll2026` | `{ pass: 48060, pmss: 4005, smicJan: [12.02, 1823.03, 21876.40], smicJun: [12.31, 1867.02], smicDec: [12.51, 1897.35], smicMayotteJun: 9.56, smicMayotteDec: [9.71, 1472.68], minGaranti: 4.39, cadreDeathDisabilityT1: 0.015, csgCrdsBaseFactor: 0.9825, csgDed: 0.068, csgNonDed: 0.024, crds: 0.005 }` | **RGDU 2026:** `{ Tmin: 0.02, TdeltaSmall: 0.3781, TdeltaLarge: 0.3821, P: 1.75, smicRefAnnual: 21876.40, maxMultiple: 3, cliffAtOrAbove3Smic: 0 }` |
| `cvaeAndCetSchedule` | `{ cvae: { 2026: 0.0028, 2027: 0.0028, 2028: 0.0019, 2029: 0.0009, 2030: 0.0 }, cetCap: { 2026: 0.01531, 2027: 0.01531, 2028: 0.01438, 2029: 0.01344, 2030: 0.0125 } }` | CVAE abolished 1 Jan 2030; Art. 1647 B sexies CGI |
| `retentionYears` | `{ commercial: 10, taxPre2027: 6, taxPost2027: 10, payslips: 5 }` | Art. L. 102 B LPF transition: any document whose 6-yr expiry > `2027-01-01` → 10 yrs |
| `eInvoicing` | `{ receiveAll: "2026-09-01", issueGeEti: "2026-09-01", issueSmeMicro: "2027-09-01", formats: ["Factur-X", "UBL-2.1", "CII"], rail: "PA", eReportingTransmissionDays: 10 }` | Decadal e-reporting windows: `[1..10, 11..20, 21..end]` + 10 days |
| `auditFileDialect` | **`FEC` (Art. A. 47 A-1 LPF)** | **Strict 18 mandatory columns** (`TestComptaDemat` guard) · Delimiter `|` (or `\t`) · UTF-8 (no BOM) · Date `YYYYMMDD` · Decimal `,` (no thousands sep) · Filename `<SIREN>FEC<YYYYMMDD>.txt` · `sum(Debit) == sum(Credit)` per `EcritureNum` |

#### Nessie France Monthly Accountant Handoff Fields & Artifacts
- **`fr-journal-working-entries.csv`:** Double-entry postings carrying journal, entry number/date, account, debit, credit, piece ref/date, label, and **VAT split by rate** confirming **TVA *sur les débits* vs collection date** (invoice, delivery, collection, and posting dates; settlement allocations with payment date, reference, amount, and reversal).
- **`fr-avoir-links.csv`:** Explicit link from every *avoir* (credit note) or replacement invoice back to its original invoice reference.
- **CA3 & Import Fields:** Separate deductible TVA on **fixed assets** vs **other purchases/services**; track **import *auto-liquidation*** pre-filled customs amounts separately.
- **PA E-Invoicing Artifacts:** Retain original **Factur-X / UBL 2.1 / CII** files (never plain PDF alone), platform submission references, and lifecycle statuses (issued, deposited, rejected, refused, paid).

#### FEC Export Dialect Checklist (Nessie Generator)
1. Validate entity has 9-digit `SIREN` and closed/locked period (`ValidDate` populated on every row).
2. Emit exact header row:
   ```text
   JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise
   ```
3. Format dates strictly as `YYYYMMDD` (no hyphens); amounts with comma decimal and 2 digits (`1234,56`).
4. Strip `|`, `\t`, `\r`, `\n` from free-text labels (`JournalLib`, `CompteLib`, `CompAuxLib`, `EcritureLib`).
5. Assert `EcritureNum` is continuous per `JournalCode` and balanced (`Debit - Credit = 0,00`) per entry and across the entire file.
6. Verify UTF-8 encoding and PCG 2025 account numbering compliance.

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity Profile:** `Nessie Demo France SAS` (Paris, Metropolitan France)  
- Legal form: **SAS**, 100% individual-owned, fully paid-up share capital, <11 employees (FNAL 0.10%, formation 0.55%, illustrative AT/MP 0.70%)  
- Fiscal year: 1 January – 31 December 2026 (normal TVA regime, monthly CA3)  
- Staff: **1 full-time non-cadre employee** (single, 1 QF part), annual gross salary **€50,000.00** (€4,166.67/month)  
- Target taxable profit: **€100,000.00** · Dividend distributed to French-resident individual founder: **€50,000.00 gross**

*(All arithmetic verified with `ROUND_HALF_UP` to €0.01.)*

#### A. Revenue, Purchases & TVA (CA3 Full-Year Reconciliation)

| Line Item | Net HT (€) | TVA Rate | TVA (€) | Gross TTC (€) |
| --- | ---: | :---: | ---: | ---: |
| Domestic B2B services invoiced | 200,000.00 | 20% | 40,000.00 | 240,000.00 |
| EU B2B services (reverse charge, DES) | 20,000.00 | 0% | 0.00 | 20,000.00 |
| **Total Revenue & TVA Collected** | **220,000.00** | — | **40,000.00** | **260,000.00** |
| Office rent, IT, SaaS & accounting | 36,000.00 | 20% | 7,200.00 | 43,200.00 |
| Supplies & misc. services | 10,000.00 | 20% | 2,000.00 | 12,000.00 |
| Deductible business meals | 2,000.00 | 10% | 200.00 | 2,200.00 |
| **Total Purchases & Deductible TVA** | **48,000.00** | — | **9,400.00** | **57,400.00** |
| **Net TVA Payable to DGFiP (CA3)** | — | — | **30,600.00** | — |

#### B. Annual Payroll, URSSAF/Agirc-Arrco & RGDU (1 Employee, €50,000 Gross)

- **Bases:** `T1 = €48,060.00` (PASS 2026) · `T2 = €1,940.00` · `CSG/CRDS base = 98.25% × €50,000 = €49,125.00`

| Contribution | Base (€) | EE Rate | Employee (€) | ER Rate | Employer (€) |
| --- | ---: | :---: | ---: | :---: | ---: |
| Maladie / maternité / invalidité / décès | 50,000.00 | — | 0.00 | 13.00% | 6,500.00 |
| Vieillesse plafonnée (T1) | 48,060.00 | 6.90% | 3,316.14 | 8.55% | 4,109.13 |
| Vieillesse déplafonnée | 50,000.00 | 0.40% | 200.00 | 2.11% | 1,055.00 |
| Allocations familiales | 50,000.00 | — | 0.00 | 5.25% | 2,625.00 |
| AT/MP (illustrative office rate) | 50,000.00 | — | 0.00 | 0.70% | 350.00 |
| Assurance chômage | 50,000.00 | — | 0.00 | 4.00% | 2,000.00 |
| AGS | 50,000.00 | — | 0.00 | 0.25% | 125.00 |
| CSA | 50,000.00 | — | 0.00 | 0.30% | 150.00 |
| FNAL (<50 staff, T1) | 48,060.00 | — | 0.00 | 0.10% | 48.06 |
| Agirc-Arrco T1 | 48,060.00 | 3.15% | 1,513.89 | 4.72% | 2,268.43 |
| Agirc-Arrco T2 | 1,940.00 | 8.64% | 167.62 | 12.95% | 251.23 |
| CEG T1 | 48,060.00 | 0.86% | 413.32 | 1.29% | 619.97 |
| CEG T2 | 1,940.00 | 1.08% | 20.95 | 1.62% | 31.43 |
| CET (salary > PASS) | 50,000.00 | 0.14% | 70.00 | 0.21% | 105.00 |
| Formation professionnelle (<11 staff) | 50,000.00 | — | 0.00 | 0.55% | 275.00 |
| Taxe d'apprentissage | 50,000.00 | — | 0.00 | 0.68% | 340.00 |
| Dialogue social | 50,000.00 | — | 0.00 | 0.016% | 8.00 |
| CSG deductible | 49,125.00 | 6.80% | 3,340.50 | — | 0.00 |
| CSG non-deductible | 49,125.00 | 2.40% | 1,179.00 | — | 0.00 |
| CRDS non-deductible | 49,125.00 | 0.50% | 245.63 | — | 0.00 |
| **Subtotal Statutory Contributions** | — | **20.93%** | **10,467.05** | **41.72%** | **20,861.25** |
| **RGDU 2026 Employer Relief** *(below 3 SMIC)* | 50,000.00 | — | — | −3.47% | **−1,735.00** |
| **Final Totals (excl. mutuelle)** | — | **20.93%** | **10,467.05** | **38.25%** | **19,126.25** |

- **RGDU Calculation Check:** `ratio = 0.5 × ((3 × 21,876.40 / 50,000) − 1) = 0.156292` · `C = 0.0200 + 0.3781 × (0.156292)^1.75 = 0.034689 → 0.0347` (rounded to 4 decimals per Art. D. 241-7 CSS) · `50,000 × 0.0347 = €1,735.00`.
- **Total Employer Payroll Cost:** `€50,000.00 + €19,126.25 = €69,126.25`.
- **Employee Net Salary Before PAS:** `€50,000.00 − €10,467.05 = €39,532.95`.
- **Employee *Net imposable*:** `€39,532.95 + €1,179.00 + €245.63 = €40,957.58`.

#### C. Corporate Profit & Loss and IS (15% + 25%)

| Line Item | Amount (€) |
| --- | ---: |
| Total Revenue HT | 220,000.00 |
| Operating Purchases HT | −48,000.00 |
| Total Payroll Cost (Gross + Net Employer Contributions) | −69,126.25 |
| Other Deductible Costs (CFE, insurance, bank fees, depreciation) | −2,873.75 |
| **Taxable Profit (*Résultat fiscal*)** | **100,000.00** |
| IS @ **15%** on first €42,500.00 (SME rate qualified) | 6,375.00 |
| IS @ **25%** on remaining €57,500.00 | 14,375.00 |
| **Total IS (Form 2572-SD, effective rate 20.75%)** | **20,750.00** |
| **Net Distributable Profit After IS** | **79,250.00** |

#### D. Employee Personal IR (2026 Brackets, 1 Part) & Founder Dividend (2026 PFU 31.4%)

- **Employee IR (single, 1 part, standard 10% deduction):**
  - *Net imposable*: €40,957.58 → after 10% deduction: **€36,861.82**
  - €0 – €11,600 @ 0%: **€0.00**
  - €11,600 – €29,579 (€17,979.00) @ 11%: **€1,977.69**
  - €29,579 – €36,861.82 (€7,282.82) @ 30%: **€2,184.85**
  - **Total Annual IR (above décote threshold €1,982):** **€4,162.54** (effective PAS rate ≈ **10.16%** of *net imposable*; employee net after IR ≈ **€35,370.41/yr**).
- **Founder Dividend (€50,000.00 gross, 2026 PFU 31.4%):**
  - IR component (**12.8%**): **€6,400.00**
  - Social levies (**18.6%** = CSG 10.6% `€5,300.00` + CRDS 0.5% `€250.00` + solidarité 7.5% `€3,750.00`): **€9,300.00**
  - **Total PFU Withheld (Form 2777-SD, due 15th of following month):** **€15,700.00** (**31.40%**)
  - **Net Dividend Received:** **€34,300.00**

#### E. Sample Balanced FEC Extract (First Sales Invoice — Pipe-Delimited UTF-8)

```text
JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise
VT|Journal des ventes|VT20260001|20260115|411000|Clients|C00042|ACME SAS|FA-2026-001|20260115|Prestation conseil Janvier 2026|12000,00|0,00|||20260131||
VT|Journal des ventes|VT20260001|20260115|706000|Prestations de services|||FA-2026-001|20260115|Prestation conseil Janvier 2026|0,00|10000,00|||20260131||
VT|Journal des ventes|VT20260001|20260115|445710|TVA collectee 20%|||FA-2026-001|20260115|TVA 20% FA-2026-001|0,00|2000,00|||20260131||
```

---

## 5. Official Sources & Verification Date

**Verified:** 20 December 2026

| Topic | Official Source / Reference |
| --- | --- |
| **LF 2026 (Loi n° 2026-103 du 19 fév. 2026)** | [Légifrance — Loi de finances pour 2026](https://www.legifrance.gouv.fr/loda/id/JORFTEXT000051283621/) |
| **LFSS 2026 (Loi n° 2025-1403 du 30 déc. 2025)** | [Légifrance — LFSS pour 2026 (ELI)](https://www.legifrance.gouv.fr/eli/loi/2025/12/30/CPPX2521641L/jo/article_snum2) (JORF n° 0306 du 31 déc. 2025) |
| **SMIC Dec 2026 (Décret n° 2026-1082)** | [Légifrance — JORFTEXT000055143987](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000055143987) · [Service Public A17008](https://www.service-public.gouv.fr/particuliers/actualites/A17008) |
| **TVA Regimes & 2027 CA12 Repeal** | [impots.gouv.fr — Régimes TVA](https://www.impots.gouv.fr/professionnel/les-regimes-dimposition-la-tva) · [impots.gouv.fr — Suppression RSI 2027](https://www.impots.gouv.fr/actualite/le-regime-simplifie-dimposition-la-tva-est-supprime-compter-du-1er-janvier-2027) |
| **E-Invoicing / PA / E-Reporting** | [impots.gouv.fr — Calendrier réforme](https://www.impots.gouv.fr/professionnel/questions/partir-de-quand-suis-je-concerne-par-la-reforme-de-la-facturation) · [Format Fiche 1](https://www.impots.gouv.fr/sites/default/files/media/1_metier/2_professionnel/EV/2_gestion/290_facturation_electronique/fiches_reforme/fiche-1_f_v.pdf#page=11) · [E-reporting BOFiP 20260930](https://bofip.impots.gouv.fr/bofip/13901-PGP.html/identifiant%3DBOI-TVA-DECLA-20-30-60-20260930) |
| **FEC (Art. A. 47 A-1 LPF)** | [impots.gouv.fr — FEC Specifications](https://www.impots.gouv.fr/fichiers-standards-des-ecritures-comptables) · Légifrance: *Livre des procédures fiscales*, Art. L. 47 A & Art. A. 47 A-1 (arrêté du 29 juillet 2013) |
| **Commercial & Tax Retention (10 Years)** | [Légifrance L. 123-22 C. com.](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219327/2026-07-06) · [Service Public A18906](https://entreprendre.service-public.gouv.fr/actualites/A18906) |
| **VAT FX Conversion** | [BOFiP TVA Conversion PDF](https://bofip.impots.gouv.fr/export/pdf/2013#page=9) |
| **URSSAF Rates, PASS & RGDU 2026** | [urssaf.fr — Taux secteur privé](https://www.urssaf.fr/accueil/outils-documentation/taux-baremes/taux-cotisations-secteur-prive.html) · [urssaf.fr — DPAE](https://www.urssaf.fr/accueil/employeur/embaucher-gerer-salaries/embaucher/declaration-prealable-embauche.html) · [boss.gouv.fr](https://boss.gouv.fr) |
| **DSN 2026.1 & Payslip Retention** | [net-entreprises — DSN Cahier technique 2026.1](https://www.net-entreprises.fr/media/documentation/dsn-cahier-technique-2026.1.pdf#page=12) · [Service Public F34059](https://entreprendre.service-public.gouv.fr/vosdroits/F34059?language=fr) · [Service Public F559](https://entreprendre.service-public.gouv.fr/vosdroits/F559) |
| **Personal Income Tax / CDHR / IFI / Expat** | [impots.gouv.fr](https://www.impots.gouv.fr) · [economie.gouv.fr](https://www.economie.gouv.fr) · [service-public.gouv.fr](https://www.service-public.gouv.fr) |
| **Business Registration (Guichet Unique)** | [INPI Guichet Unique](https://procedures.inpi.fr) |
| **Internal Nessie Baseline Skills** | [`finance-accounting-fr/SKILL.md`](../../platform-skills/finance-accounting-fr/SKILL.md) · [`finance-accounting-fr/employment.md`](../../platform-skills/finance-accounting-fr/employment.md) |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated and reconciled in this dossier:
- **CET Cap & Trajectory (Art. 1647 B sexies CGI):** Fixed 2026 CET cap from 1.438% to **1.531%** (2026–2027: 1.531%, 2028: 1.438%, 2029: 1.344%, 2030: 1.25% CFE).
- **SMIC 2026 All 3 Steps & RGDU Cliff:** Added 1 Jan (`€12.02/h`, `€1,823.03/mo`, annual anchor **`€21,876.40`**, `3× = €65,629.20`), 1 Jun (`€12.31/h`, `€1,867.02/mo`, Mayotte `€9.56/h`), and 1 Dec (`€12.51/h`, `€1,897.35/mo`, Mayotte `€9.71/h` / `€1,472.68/mo`), minimum garanti `€4.39`, RGDU cliff rule (2% floor below 3 SMIC → **0% at or above 3 SMIC**), and updated demo ratio **`0.156292`** (`C = 0.0347`, €1,735.00).
- **Statutory Audit & Large-Company IS Surtax:** Corrected CAC entry trigger (2 of 3 at **one** year-end triggers next year; 2 consecutive years below is the exit test) + significant-subsidiary group thresholds (€2.5M / €5M / 25); updated IS surtax threshold to **`≥ €1.5bn`** with `€1.5bn–€1.6bn` smoothing zone and **98% instalment due 15 Dec 2026**.
- **Corporate, Payroll & Personal Rules:** Added IP Box (Art. 238 CGI, 10%), long-term participation gains (Art. 219 I a quinquies, 0% / 12% QPFC = 3% effective), branch-profits WHT (Art. 115 quinquies, 25%), *Taxe sur les salaires* DOM flat rates (2.95% / 2.55%) + €1,200/€2,040 décote + €24,256 nonprofit abatement, cadre 1.50% death/disability, *versement mobilité* (≥11 staff), micro-entrepreneur CFP (0.10%/0.20%/0.30%), IFI décote (Art. 977, €1.3M–€1.4M), PEA-PME €225k combined cap, Assurance-vie €150k 7.5%/12.8% split, TNS majority-manager dividends >10% capital SSI rule, and 10% employment deduction bounds (€509–€14,555).
- **Digital Compliance & Nessie Skill Fields:** Added e-reporting **+10-day** transmission deadline, NIR provisional sex digits `3/4/7/8`, strict 18-column FEC `TestComptaDemat` guard, and full Nessie France handoff artifacts (`fr-avoir-links.csv`, TVA debits vs collection date, CA3 fixed-asset vs other split, import auto-liquidation, PA lifecycle refs, Factur-X/UBL/CII original storage).
