# Latvia (LV) — 2026 Commercial & Personal Financial and Tax Legislation

> **Verification date:** 2026-12-20
> **Jurisdiction:** Republic of Latvia (`LV`)
> **Primary authority:** Valsts ieņēmumu dienests (**VID** — State Revenue Service), [vid.gov.lv](https://www.vid.gov.lv)
> **Scope:** Authoritative 2026 commercial, corporate, indirect, payroll, personal, and e-invoicing rules incorporating Latvia's **2025/2026 Labour & Dividend Tax Reform** (PIT simplified to 25.5% / 33% + 3% > €200,000, fixed non-taxable minimum €550/mo, 25.5% CGT/crypto, €780/mo minimum wage, temporary 12% basic-food VAT pilot from 1 July 2026, optional 15% CIT + 6% PIT dividend split from 1 January 2026, and B2B e-invoicing postponement to 1 January 2028).
> **Existing country skill references:** [SKILL.md](../../platform-skills/finance-accounting-lv/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-lv/employment.md)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Specification |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `LV` / `LVA` |
| **EU / EEA / Eurozone** | EU Member State (2004), Eurozone (2014), OECD Member |
| **Legal Currency** | Euro (`EUR`, €) |
| **Calendar / Fiscal Year** | Standard fiscal year = calendar year (`1 January – 31 December`). Companies may elect a different 12-month financial year in their Articles of Association (first year may be up to 18 months). Personal tax year is strictly the calendar year. |
| **Tax Authority** | **Valsts ieņēmumu dienests (VID)** — State Revenue Service ([vid.gov.lv](https://www.vid.gov.lv)) |
| **Electronic Filing Portal** | **Elektroniskās deklarēšanas sistēma (EDS)** ([eds.vid.gov.lv](https://eds.vid.gov.lv)) |
| **Single Tax Account** | **Vienotais nodokļu konts** — consolidated Treasury IBAN for nearly all tax remittances (most monthly taxes due the **23rd** of the following month). |
| **Company Registry** | **Uzņēmumu reģistrs (UR)** — Register of Enterprises of the Republic of Latvia ([ur.gov.lv](https://www.ur.gov.lv)) |
| **Social Insurance Agency** | **Valsts sociālās apdrošināšanas aģentūra (VSAA)** ([vsaa.gov.lv](https://www.vsaa.gov.lv)) |
| **Statistical Office (Intrastat)** | **Centrālā statistikas pārvalde (CSP)** — portal **e-Pārskats** ([stat.gov.lv](https://stat.gov.lv)) |
| **Accounting Standards** | *Gada pārskatu un konsolidēto gada pārskatu likums* (Law on Annual Financial Statements) + Cabinet Regulations; IFRS mandatory for listed entities and financial institutions (permitted for selected groups). |
| **Primary Language** | Latvian (`lv`); EDS & statutory filings in Latvian. |

### Statutory Identifier Formats & Validation Regexes

| Identifier | Description | Format & Notes | Canonical Regex |
| --- | --- | --- | --- |
| **PVN number (VAT ID)** | *Pievienotās vērtības nodokļa numurs* | `LV` prefix + 11 digits. For legal entities, the 11 digits match the UR registration number; for natural persons/sole proprietors, they map to the personal code (or assigned taxpayer code). EU SME cross-border exemption adds an `EX` suffix (`LV...-EX` under §§139¹–139²). | `^LV\d{11}$` (strict); case-insensitive: `^(?:LV\|lv)\d{11}$` |
| **UR Registration Number** | *Uzņēmumu reģistrācijas numurs* (11 digits) | Issued by UR (Commercial Register, Associations, etc.). Commercial entities (`SIA`, `AS`) typically start with `4` or `5` (e.g., `40003...`, `50003...`). | General: `^\d{11}$` · Commercial: `^[45]\d{10}$` |
| **Personas kods (Personal ID)** | Latvian national personal identity code | Legacy pre-July 2017 format encoded DOB (`DDMMYY-CXXXX`, with hyphen); **post-1 July 2017** non-DOB privacy format starts with `32` (`32XXXX-XXXXX` or `32XXXXXXXXX`, 11 digits). | Combined (optional hyphen): `^(?:[0-3]\d[01]\d{3}\|32\d{4})-?\d{5}$` · Modern `32`-prefix only: `^32\d{4}-?\d{5}$`. |

> **Validation note:** Do not assume every `Personas kods` decodes to a birth date — codes issued from 1 July 2017 onward begin with `32` followed by 9 digits. Always accept an optional hyphen (`-`) in UI input and strip it before backend comparison/EDS export where required.

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (CIT / *Uzņēmumu ienākuma nodoklis — UIN*)

Latvia operates a **distributed-profit (deferred-taxation) CIT model** (in force since 1 January 2018 under the *Uzņēmumu ienākuma nodokļa likums*), alongside a **brand-new voluntary alternative split-tax regime effective 1 January 2026**.

#### A. Standard Distributed-Profit Regime (Default)

| Parameter | 2026 Rule |
| --- | --- |
| **Retained / reinvested profits** | **0%** CIT — no annual corporate tax on undistributed earnings. |
| **Distributed profits (dividends, deemed dividends, non-business expenses, excess representation > 5% of prior-year gross wages, bad debts, transfer-pricing adjustments, etc.)** | **20% on grossed-up base = 25% of net distributed amount (`20/80` rule, coefficient `÷ 0.80`)**. |
| **Formula** | `Taxable Base = Net Distribution ÷ 0.80`; `UIN = Taxable Base × 0.20` (= `Net × 0.25`). |
| **Shareholder PIT on standard SIA dividends** | **0% PIT** for resident and non-resident individuals (already taxed at company level), **except** total annual income exceeding **€200,000** triggers the **3% additional PIT rate (*papildu likme*)** (see Section 3.2). |
| **Pre-2018 retained earnings** | Grandfathering rules apply; dividends from profits accumulated before 2018 are exempt from UIN but subject to individual PIT. |
| **Thin capitalisation / interest** | Interest deductibility capped (debt/equity 4:1 ratio and €3M EBITDA-based 30% rule under ATAD), with excess treated as deemed distribution taxed at 20/80. |
| **Monthly UIN Return (*UIN deklarācija*)** | Filed via VID EDS **by the 20th of the following month** (nil return not required if no taxable object arose in the month, except for the last month of the tax year). |
| **Payment Deadline** | **23rd of the following month** to the Single Tax Account (shifted to next working day if weekend/holiday). |

#### B. NEW 1 January 2026 Alternative Split-Tax Dividend Regime (15% CIT + 6% PIT)

Effective **1 January 2026**, amendments to the *Corporate Income Tax Law* and *Personal Income Tax Law* introduced a **voluntary alternative dividend taxation regime** designed primarily to eliminate economic double taxation for **foreign individual shareholders** (whose home countries frequently refused foreign tax credits for Latvia's 20% company-level UIN).

| Parameter | 2026 Alternative Regime Rule |
| --- | --- |
| **Eligibility** | Capital companies (e.g., `SIA`, `AS`) whose **direct shareholders/participants are 100% natural persons (individuals)**. Not available if any shareholder is a legal entity. |
| **Scope / Election** | **Voluntary, all-or-nothing** per company and period — **applies only to dividends** (non-business expenses and other deemed distributions remain on **20/80**). Company notifies VID via EDS of the election. Does **not** apply to pre-2018 accumulated profits. |
| **Company-level CIT (UIN)** | **15% on grossed-up base (`15/85` rule, coefficient `÷ 0.85`)**. Formula: `UIN = (Declared Gross Dividend ÷ 0.85) × 0.15`. Paid by the company from its own funds. |
| **Shareholder-level PIT (IIN)** | **6% PIT withheld** by the company **from the declared gross dividend** paid to each natural person (allocated to the individual's municipality; creditable abroad as personal dividend withholding tax under most DTTs). Formula: `IIN = Declared Gross Dividend × 0.06`. |
| **Effective Combined Rate** | **20.10%** of the total distributed profit pool (vs. **20.00%** under standard 20/80). Unrounded `€1,000.00` gross dividend: `UIN = 1,000 / 0.85 × 0.15 = €176.47`, `IIN = €60.00`, `Net = €940.00`, `Outflow = €1,176.47`, `Total tax = €236.47` (`20.10%`). *(Note: VID's whole-euro example rounds UIN to `€176`, whereas `€1,176 × 0.15 = €176.40 ≠ €176`.)* |
| **High-income 3% additional PIT** | Dividends remain includable in the €200,000 annual income threshold for the **3% additional PIT rate (*papildu likme*)**. |
| **Filing & Payment** | Monthly UIN return due **20th** of the following month; remittances due **23rd** of the following month via EDS/Single Tax Account. |

#### C. Pillar Two (OECD Global Minimum Tax — EU Directive 2022/2523)

- **Enabling law:** *Lielu uzņēmumu grupu globāla minimāla nodokļu līmeņa nodrošināšanas likums* (adopted 6 June 2024, in force **21 June 2024**, [likumi.lv/ta/id/352937](https://likumi.lv/ta/id/352937)).
- **Article 50 Deferral:** Latvia qualified under **Article 50** (≤ 12 in-scope Ultimate Parent Entities resident in Latvia) and formally elected to **defer both IIR and UTPR** for up to six consecutive fiscal years — i.e., until fiscal years beginning **on or after 31 December 2029** (practically FY2030).
- **No QDMTT:** Latvia has **not** enacted a Qualified Domestic Minimum Top-up Tax during the deferral period.
- **Reporting obligation:** Latvian constituent entities of MNE groups with consolidated revenue ≥ **€750 million** must still designate a foreign filing entity and supply required data for the group's GloBE Information Return.

---

### 2.2 Value Added Tax (VAT / *Pievienotās vērtības nodoklis — PVN*)

Governed by the *Pievienotās vērtības nodokļa likums* (VAT Law, [likumi.lv/ta/en/id/253451-value-added-tax-law](https://likumi.lv/ta/en/id/253451-value-added-tax-law)) and Cabinet Regulation No. 40 ([likumi.lv/ta/id/254279](https://likumi.lv/ta/id/254279-noteikumi-par-pievienotas-vertibas-nodokla-deklaracijam)).

#### 2026 VAT Rates (VAT Law §42)

| Rate | Scope in 2026 |
| --- | --- |
| **21%** (Standard) | All goods and services not covered by a reduced, zero, or exempt category. From 1 Jan 2026, also applies to books/press published in languages **other than** Latvian, Latgalian written language, Livonian, EU/EEA, Swiss, or OECD official languages (e.g., Russian-language publications). |
| **12%** (Reduced) | Permanently applies to: medicines & medical devices; specialised infant food; domestic regular passenger transport; tourist accommodation services; firewood/district heating supplied to households; **fresh fruits, berries, and vegetables characteristic of Latvia** (washed, peeled, cut, packaged — Annex 1, §42(16)). **NEW temporary pilot (1 July 2026 – 30 June 2027):** reduced 12% VAT on four basic food categories previously at 21%: (1) **bread** (excl. sweetened/filled pastries & confectionery), (2) **milk** (fresh, pasteurised, sterilised cow/sheep/goat incl. lactose-free; excl. UHT), (3) **fresh chilled/minced poultry** (salt ≤ 1%; excl. marinated/processed/cooked), and (4) **unprocessed poultry eggs in shell**. |
| **5%** (Super-reduced) | **Books, educational literature, and press publications** (printed and electronic/online), strictly **subject to the 1 January 2026 language rule**: Latvian, Latgalian, Livonian, or EU/EEA/Swiss/OECD official languages only (§42(5), (7)). *(Constitutional Court accepted review of the 5% language rule in **May 2026**.)* |
| **0%** (Zero-rated) | Exports outside the EU, qualifying intra-EU supplies of goods, international passenger/freight transport, diplomatic supplies, and specified VAT-warehouse transactions. |
| **Exempt (no input VAT deduction)** | Financial & insurance services, healthcare, education, long-term residential rental, postal services, most real estate sales (except newly built/unused buildings). |

#### Registration Thresholds & EU SME Scheme

| Threshold | Amount | Rule |
| --- | --- | --- |
| **Domestic VAT registration** | **€50,000 / calendar year** | Mandatory when cumulative taxable supplies within Latvia reach €50,000 (1 Jan – 31 Dec). |
| **€5,000 tolerance deferral** | **€50,000 – €55,000** | If exceeded by ≤ €5,000 (total ≤ €55,000), the business may defer mandatory registration until **31 December** of that calendar year. |
| **Non-resident entities** | **€0** | No domestic threshold (must register from first taxable Latvian supply unless covered by OSS/reverse charge). |
| **Intra-EU acquisitions** | **€10,000 / calendar year** | For non-VAT-registered domestic entities acquiring goods from EU Member States. |
| **EU Distance Sales / B2C Digital (OSS)** | **€10,000 / calendar year** | EU-wide threshold before destination-country VAT applies via OSS. |
| **EU SME Cross-Border Scheme (§§139¹–139²)** | **€100,000 EU-wide** | Latvian businesses may claim exemption in other EU states if total EU turnover ≤ €100,000 and target state local threshold is met. VID issues an **`EX`-suffixed** identifier with a separate payment notification route. |

#### Filing, Annexes, Intrastat & FX

- **Tax periods:** Monthly for the first **6 months** after registration, whenever taxable turnover in the prior or current year exceeds **€50,000**, or when conducting qualifying intra-EU supplies/cross-border services. Eligible smaller filers report **quarterly**.
- **Filing deadline:** **20th** of the month following the reporting period (via VID EDS).
- **Payment deadline:** **23rd** of the month following the reporting period (Single Tax Account).
- **PVN return & annexes (Cabinet Regulation No. 40):**
  - `PVN` main declaration
  - `PVN 1-I`: Domestic purchases, imports & specified reverse-charge items (**€150 net per document** itemisation threshold; specified items reported individually even below €150)
  - `PVN 1-II`: Qualifying intra-EU acquisitions & cross-border services received
  - `PVN 1-III`: Domestic reportable supplies (same itemisation/aggregation framework)
  - `PVN 2`: EU Sales List (ECSL) by Member State, customer VAT ID, transaction code & amount
  - `PVN 3`: Corrections to prior `PVN 2` EU Sales Lists
- **Domestic reverse charge:** Applies to specified sectors (construction services, scrap metal, timber, mobile phones/tablets/laptops/game consoles, precious metals, cereals/industrial crops).
- **Intrastat 2026 thresholds (CSP, `e-Pārskats`):**
  - **Arrivals (intra-EU acquisitions):** **€380,000 / year** (up from €350,000 in 2025); detailed form **`1B`** above **€5,500,000**.
  - **Dispatches (intra-EU supplies):** **€220,000 / year** (up from €200,000 in 2025); detailed form **`2B`** above **€7,500,000**.
  - Monthly reporting due from the month the threshold is breached (or full year if breached in 2025).
- **FX conversion rule:** Foreign-currency transactions are recorded in EUR using the **ECB reference exchange rate** valid at the start of the transaction day (or documented statutory alternative if no ECB rate is published), preserving the original currency amount alongside EUR (Accounting Law §7).

---

### 2.3 Withholding Taxes (WHT)

| Payment Type (to Non-Residents) | 2026 WHT Rate | Notes / Treaty Relief |
| --- | --- | --- |
| **Dividends** | **0%** | Taxed at Latvian corporate level via UIN (20/80 standard). Under the **2026 15%+6% alternative regime**, **6% PIT** is withheld on dividends paid to natural persons (creditable under DTTs). |
| **Interest** | **0%** | Ordinary commercial/bank interest to non-blacklisted recipients. |
| **Royalties** | **0%** | Ordinary IP/licensing payments to non-blacklisted recipients. |
| **All payments to blacklisted (low-tax / tax-free) jurisdictions** | **20%** | Covers dividends, interest, royalties, services, and other payments to entities in jurisdictions on Latvia's blacklist (aligned with the EU list of non-cooperative jurisdictions, updated regularly in 2026). |
| **Management & consultancy fees** | **20%** | Exempt (`0%`) if the recipient provides a valid tax residency certificate and relief applies under an applicable Double Taxation Treaty (DTT). |
| **Disposal of Latvian real estate** | **3%** | On **gross proceeds** paid to non-residents (incl. disposal of shares in companies where > 50% of assets consist of Latvian real estate). Non-resident may alternatively elect to file a return and pay tax on actual net capital gain. |
| **Real estate rental income (non-resident legal entities)** | **5%** | Gross rental payments to non-resident companies. |

---

### 2.4 Local, Transaction & Sector-Specific Taxes

| Tax / Levy | 2026 Rate / Rule |
| --- | --- |
| **Real Estate Tax (NĪN — *Nekustamā īpašuma nodoklis*)** | Municipal annual tax on **cadastral value**. Statutory corridor **0.2% – 3%** (municipalities set local rates; 3% for neglected/unmaintained buildings or uncultivated agricultural land). Standard statutory baseline: residential buildings **0.2%** (up to €56,915), **0.4%** (€56,915–€106,715), **0.6%** (> €106,715); land & commercial buildings **1.5%**. |
| **Land Register State Stamp Duty (*Valsts nodeva*)** | Payable on registration of property title transfer (on higher of purchase price or cadastral value): **1.5%** for natural persons, **2.0%** for legal entities. **Capped at €50,000** per registration. Gifts: **0.5%** close relatives / spouses, **3.0%** other gifts; **1.5× late coefficient** if delayed > 6 months. |
| **Bank Solidarity Contribution (2025–2027)** | Temporary 3-year windfall levy on Latvian credit institutions & bank branches (*Solidaritātes iemaksas likums*). **60%** on net interest income exceeding the 2018–2022 5-year historical average by **> 50%** (**capped at 33% of pre-tax profit**). Includes **up to 100% rebates** tied to domestic lending growth targets. |
| **Natural Resources Tax (DRN)** | Packaging, plastics, tyres, electronics, emissions, waste, water extraction (rates indexed periodically; quarterly EDS returns). |
| **Company Car Tax (UVTN)** | Monthly flat levy on business vehicles registered to companies: **€15/mo** pure EV, **€25/mo** PHEV, **€60/mo** other non-kW vehicles; kW bands: **≤110 kW €33**, **111–130 kW €0.30/kW**, **131–150 kW €0.35/kW**, **151–200 kW €0.50/kW**, **>200 kW €0.70/kW**. |

---

### 2.5 Statutory Accounting, Audit Thresholds & Retention

Governed by the *Accounting Law* (*Grāmatvedības likums*, [likumi.lv/ta/en/en/id/324249-accounting-law](https://likumi.lv/ta/en/en/id/324249-accounting-law)) and the *Law on Annual Financial Statements and Consolidated Financial Statements* (*Gada pārskatu un konsolidēto gada pārskatu likums*), updated for **EU Delegated Directive 2023/2775**.

#### Company Size Categories (2 of 3 criteria exceeded for 2 consecutive years)

| Category | Balance Sheet Total | Net Turnover | Avg. Employees |
| --- | --- | --- | --- |
| **Micro-enterprise** | ≤ €450,000 | ≤ €900,000 | ≤ 10 |
| **Small company** | ≤ €5,000,000 | ≤ €10,000,000 | ≤ 50 |
| **Medium company** | ≤ €25,000,000 | ≤ €50,000,000 | ≤ 250 |
| **Large company** | > €25,000,000 | > €50,000,000 | > 250 |

#### Audit & Limited Review Thresholds (Small Companies — 2 of 3 for 2 consecutive years)

| Requirement | Balance Sheet Total | Net Turnover | Avg. Employees |
| --- | --- | --- | --- |
| **Limited review (*ierobežotā pārbaude*)** | > €500,000 | > €1,000,000 | > 25 |
| **Full statutory audit (*revīzija*)** | > €1,000,000 | > €2,000,000 | > 50 |

> **Always subject to full audit regardless of size:** Medium and large companies, group parent companies, listed/regulated-market entities, state/municipal-owned capital companies and their subsidiaries, PPP entities, and entities applying IFRS.

#### Annual Statement Filing Deadlines (VID EDS)

- **Micro & Small companies:** **5 months** after financial year-end (**31 May** for calendar-year companies — extended from the historical 4 months / 30 April). *Note:* must also be filed within **1 month of shareholder approval** if approved earlier.
- **Medium, Large & Consolidated groups:** **7 months** after financial year-end (**31 July** for calendar-year companies).
- **Single-window submission:** Filed electronically via **VID EDS**; VID automatically transmits approved annual statements to the **Enterprise Register (UR)** for public disclosure.

#### Statutory Document Retention (*Grāmatvedības likums* §28 & *Arhīvu likums*)

| Document Category | Minimum Retention |
| --- | --- |
| General source documents (invoices, receipts, bank statements) | **5 years** (sufficient to trace transactions; matches tax audit lookback). |
| Accounting registers, inventories, accounting organisation docs, annual statements | **10 years** |
| **Payroll source documents dated on or after 1 January 1999** | **10 years** (practice: track 10 years post-employment termination for leave/pay settlements). |
| **Payroll source documents dated before 1 January 1999** | **75 years** (archival value under *Arhīvu likums* — must transfer to Latvian National Archives `LNA` upon liquidation). |

---

### 2.6 E-Invoicing & Digital Reporting (CTC / EN 16931 / Peppol)

Source: [VID e-rēķini](https://www.vid.gov.lv/lv/e-rekini) and amendments to the *Accounting Law*.

| Milestone | Scope & Mandate |
| --- | --- |
| **1 January 2025** | **B2G mandatory e-invoicing** — structured e-invoices required for transactions with budget/public-sector institutions. |
| **1 January 2026** | **B2G e-invoice data transmission to VID mandatory** (within **5 working days** of issue for covered invoices). **Voluntary B2B** structured e-invoicing and e-reporting opens. |
| **1 January 2028** *(postponed from 1 Jan 2026)* | **Domestic B2B mandatory structured e-invoicing & automated e-reporting to VID** takes effect for all Latvian-registered entities. |

- **Technical standard:** **EN 16931** (`LVS EN 16931-1:2017`). Primary syntax/network: **Peppol BIS Billing 3.0** (UBL XML).
- **Non-compliant formats:** Plain PDF, scanned images, Word, or emailed attachments do **not** satisfy the statutory e-invoice definition.
- **Delivery channels:** Certified **Peppol Access Point**, national **e-address** (`latvija.gov.lv`), or compliant direct bilateral exchange — mirrored/transmitted to VID EDS.
- **EDS XML reporting dialect:** Monthly `PVN` (+ `PVN 1-I/II/III`, `PVN 2`, `PVN 3`), `UIN`, and `Darba devēja ziņojums` (Employer report) all support structured **VID EDS XML import/API** schemas.

---

## 3. Personal Taxes

### 3.1 Tax Residency

Under Section 14 of the *Law on Taxes and Duties* (*Likums "Par nodokļiem un nodevām"*), an individual is a Latvian tax resident if **any** of the following holds:
1. Their **declared place of residence** (*deklarētā dzīvesvieta*) is in Latvia;
2. They are physically present in Latvia for **183 days or more in any rolling 12-month period** beginning or ending in the taxation year (not strictly calendar-year bounded);
3. They are a Latvian citizen employed abroad by the Latvian government.

Residents are taxed on **worldwide income**; non-residents on **Latvian-source income** only. Double Taxation Treaty (DTT) tie-breaker rules apply to dual-resident individuals.

---

### 3.2 Personal Income Tax (PIT / *Iedzīvotāju ienākuma nodoklis — IIN*) — 2025/2026 Reform

Effective from **1 January 2025** (continuing with higher €550/mo allowance in **2026**), Latvia replaced its old 20%/23%/31% + differentiated non-taxable minimum formula with a **simplified two-bracket schedule plus a > €200,000 additional PIT rate (*papildu likme*)**:

| Annual Income Band (2026) | Rate | Scope & Settlement |
| --- | --- | --- |
| **Up to €105,300 / year** (≈ €8,775/mo) | **25.5%** | Standard rate. Monthly payroll withholding for **socially insured residents stays 25.5%** (higher tiers settled on annual return). Non-socially-insured foreigners withheld **25.5% ≤ €8,775/mo**, **33% above**. |
| **Above €105,300 / year** | **33%** | Higher bracket on the portion exceeding €105,300 (assessed on annual return; distinct from **Solidarity Tax** above €105,300 — see § 3.4). |
| **Additional PIT rate (*papildu likme*, > €200,000 / year)** | **+3%** | Distinct from VSAOI **Solidarity Tax** (*solidaritātes nodoklis*). Levied on **total annual income exceeding €200,000**, explicitly **including** employment income, capital gains, **and dividends** (0%-PIT SIA and 6%-PIT alt-regime dividends). Settled via annual return. |

#### 2026 Personal Allowances & Deductions

| Item | 2026 Amount | Notes |
| --- | --- | --- |
| **Fixed uniform non-taxable minimum (*neapliekamais minimums*)** | **€550 / month (€6,600 / year)** | Raised from €510/mo in 2025 (**2027: €570/mo**). Applies universally (no income phase-out!) with payroll tax booklet (*algas nodokļu grāmatiņa*) in EDS. |
| **Pensioner non-taxable minimum** | **€1,000 / month (€12,000 / year)** | Applied by VSAA to non-working pensioners. Working pensioners may split **€500 pension / €500 salary** by placing the tax booklet with the employer. |
| **Dependant allowance (*apgādājamais*)** | **€250 / month (€3,000 / year)** | Per qualifying registered dependant (requires tax booklet). |
| **Disability / politically repressed allowances** | **€154 / mo** (Gr. I/II disability, repressed) · **€120 / mo** (Gr. III) | Additional monthly non-taxable allowances where registered. |
| **Justified expenses (*attaisnotie izdevumi*)** | **Up to €600 / year** | Combined cap for qualifying education, medical/dental services, and donations (≤ 50% of annual taxable income; €600 per family member for education/medical). |
| **Private pension (3rd pillar) & life insurance** | **Up to €4,000 / year** | Separate combined cap (≤ 10% of gross annual taxable income). |

#### Annual Income Declaration (*Gada ienākumu deklarācija*)

- **Portal opens:** **1 March** of the following year (via VID EDS).
- **Mandatory filing deadline:** **1 June** (self-employed, foreign income, under-withheld tax, 200k surtax check).
- **High-income (> €105,300) annual return:** Opens **1 April – 1 July**; tax due **23 July** (split into **23 Jul / 23 Aug / 23 Sep** if balance **> €640**).
- **Voluntary refund claims** (justified expenses, pension III): may be submitted retrospectively within **3 years**.

---

### 3.3 Self-Employed & Micro-Enterprise Tax (MUN)

| Regime | Tax Rate & Base | Social Security (VSAOI) | Filing & Threshold |
| --- | --- | --- | --- |
| **Standard Self-Employed (*Saimnieciskās darbības veicējs*)** | **25.5%** (≤ €105,300) / **33%** (> €105,300) on **net profit** (expenses deductible, up to 80% of gross income; general losses carried forward 3 years). Domestic non-self-employed royalty WHT stays **25%** through 2027. | Minimum monthly base **€780/mo** (€9,360/yr in 2026). If monthly profit ≥ €780: **31.07%** on at least €780 + **10%** pension above €780. If profit < €780: **10%** pension on positive profit. *(Self-employed year-end minimum VSAOI top-up **repealed from 1 Jan 2026**.)* | Quarterly VSAOI report (17th) + payment (23rd); Annual PIT declaration (1 Mar – 1 Jun / 1 Apr – 1 Jul if >€105.3k). |
| **Micro-Enterprise Tax (*Mikrouzņēmumu nodoklis — MUN*)** | **25% flat** on **gross turnover** (no expense deductions). Internal split: **80%** to VSAOI, **20%** to PIT. | Included within the flat 25% MUN payment. **Employees may exist**, taxed under ordinary payroll (not MUN). | **Turnover cap: €50,000 / year**. Quarterly EDS return due **15th** of following month *(only if turnover > 0)*; payment due **23rd**. |

---

### 3.4 Employment & Social Security (*Valsts sociālās apdrošināšanas obligātās iemaksas — VSAOI*)

Standard domestic private-sector employee (non-pensioner, general regime — [VID contribution categories](https://www.vid.gov.lv/en/mandatory-state-social-insurance-contributions)):

| Parameter | 2026 Value |
| --- | --- |
| **Minimum monthly wage** | **€780.00 / month** gross (raised from €740 in 2025) for standard full-time (8 h/day, 40 h/week). |
| **Employee VSAOI rate** | **10.50%** (deducted from gross; **pensioners: 9.25%**). Deductible from PIT base. |
| **Employer VSAOI rate** | **23.59%** (paid on top of gross; **pensioners: 20.77%**). |
| **Combined general VSAOI rate** | **34.09%** *(pensioners: **30.02%**)* |
| **VSAOI threshold & Solidarity Tax (*solidaritātes nodoklis*)** | **€105,300 / year.** Contributions do **NOT** cease: above €105,300 they continue as **Solidarity Tax at 25%**. Employer withholds full **34.09%** during the year; **VSAA calculates by 1 Jun** and **refunds 9.09 pp by 1 Sep** to the employer. Employee portion still reduces the PIT base. *(Distinct from +3% additional PIT > €200,000.)* |
| **Employee minimum VSAOI base** | **€780 / month** minimum base applies; self-employed year-end top-up repealed from **1 Jan 2026**. |
| **Business risk state duty (*uzņēmējdarbības riska valsts nodeva*)** | **€0.36 / month** per employee (employer-paid, Insolvency Guarantee Fund). |
| **Minimum wage verification (€780 gross, booklet, 0 dependants)** | Employee VSAOI: `€81.90` · Non-taxable min: `€550.00` · PIT base: `€148.10` · PIT (25.5%): `€37.77` · **Net take-home: `€660.33`** · Employer VSAOI (23.59%): `€184.00` · Risk duty: `€0.36` · **Total employer cost: `€964.36`**. |
| **New-hire notification (EDS)** | Report worker to VID **at least 1 hour before start** (separate from monthly report). |
| **Employer monthly report (*Darba devēja ziņojums*)** | Filed in VID EDS by **17th of the following month**. |
| **Monthly payroll tax payment** | Due **23rd of the following month** to the Single Tax Account. |
| **Statutory annual leave & pay cycle** | Min **4 calendar weeks** excluding public holidays; paid at least twice monthly unless monthly payment agreed (Labour Law §§69, 131, 149). Sickness Certificate A = employer-paid days; Certificate B = VSAA state benefit. |

---

### 3.5 Investments, Capital Gains, Dividends & Crypto

| Asset / Income Type | 2026 Rate | Notes |
| --- | --- | --- |
| **Capital Gains (real estate, shares, securities)** | **25.5%** *(20% grandfather 2025–2027)* | Realised net gain. **20% grandfather rate** applies through **2025–2027** for transactions **started by 31 Dec 2024**. Principal residence exemption applies under holding/declaration tests (e.g., 5 yrs & declared 12 months). |
| **Cryptocurrency / Virtual Assets** | **25.5%** *(20% grandfather if started ≤ 2024-12-31)* | Taxed as a capital asset (disposal to fiat/goods; crypto-to-crypto generally deferred). Quarterly reporting if gain > €1,000/qtr (by 15th of month after quarter). |
| **Interest income (deposits, bonds, P2P)** | **25.5%** *(raised from 20% in 2025)* | Withheld at source by Latvian banks/platforms. |
| **Dividends from LV SIA (standard 20/80 UIN)** | **0% PIT** | Already taxed at corporate level (except **+3%** if total annual income > €200,000). |
| **Dividends from LV SIA (2026 optional 15%+6% regime)** | **6% PIT withheld** | Applied to gross declared dividend (plus **+3%** if total annual income > €200,000). |
| **Dividends from blacklisted / pre-2018 / untaxed foreign profits** | **25.5% PIT** | Standard investment rate. |
| **DAC8 (Crypto Reporting — EU Directive 2023/2226)** | **In force from 1 Jan 2026** | Crypto-asset service providers (CASPs) report user identity, transactions, and balances automatically to VID for EU-wide exchange. |
| **Investment Account (*Ieguldījumu konts*)** | Tax-deferred | Gains, dividends & interest inside a registered investment account are taxed at **25.5%** only upon net cash withdrawal exceeding total deposits. |

---

### 3.6 Wealth, Inheritance & Gift Taxes

- **Net Wealth Tax:** **None** (only municipal real estate tax `NĪN` applies to property ownership).
- **Inheritance Tax:** **None** (nominal Land Register/notary registration fees apply on inherited real estate).
- **Gift Tax:**
  - From **spouses, registered civil partners, and relatives up to 3rd degree** (parents, children, siblings, grandparents, grandchildren, aunts/uncles, nieces/nephews): **0% — unlimited exemption**.
  - From **non-relatives** (outside 3rd degree, non-business context): **€1,425 per non-relative donor per calendar year exempt** *(not one combined annual pot; *Likums "Par iedzīvotāju ienākuma nodokli"* §9(1)(35))*. Excess per donor is subject to progressive PIT (25.5% / 33%).

---

### 3.7 Expatriate & Remote Worker Rules

- **No special flat-tax expat/nomad regime:** Latvia does **not** offer a beckham/impatriate/digital-nomad tax exemption or flat rate. Once an expat triggers tax residency (declared address or ≥ 183 days in any rolling 12-month period), **standard worldwide PIT (25.5% / 33% + 3% > €200k)** applies.
- **Digital Nomad Visa (Long-Stay Visa for Remote Work):** Immigration path via `PMLP` ([pmlp.gov.lv](https://www.pmlp.gov.lv)) for OECD-country remote employees/freelancers; does **not** exempt the holder from Latvian tax residency if the 183-day or declared-address test is met.
- **EU/EEA postings:** Valid **A1 certificate** exempts seconded workers from Latvian VSAOI for the certified posting period.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Table — `LvCountryFinanceHandler`

| Key | Value (2026) | Type / Notes |
| --- | --- | --- |
| `countryCode` | `"LV"` | ISO 3166-1 alpha-2 |
| `currency` | `"EUR"` | Eurozone |
| `fiscalYearDefault` | `"01-01..12-31"` | Configurable per entity Articles |
| `vatIdRegex` | `^LV\d{11}$` | Accept lowercase input normalized to uppercase; support `EX` suffix flag for §139² SME scheme |
| `companyRegRegex` | `^\d{11}$` (commercial: `^[45]\d{10}$`) | UR 11-digit registration number |
| `personalIdRegex` | `^(?:[0-3]\d[01]\d{3}\|32\d{4})-?\d{5}$` | Modern `32`-only: `^32\d{4}-?\d{5}$` |
| `vatRates.standard` | `0.21` | Default domestic rate |
| `vatRates.reduced` | `0.12` | Meds, hotels, heating, LV fresh fruit/veg; **+ temp pilot 2026-07-01..2027-06-30:** bread, milk, fresh poultry, eggs |
| `vatRates.superReduced` | `0.05` | Books & press in LV/Latgalian/Livonian/EU/EEA/CH/OECD languages only |
| `vatRates.zero` | `0.00` | Exports, intra-EU supplies |
| `vatThresholdDomestic` | `50000` | EUR / calendar year (tolerance deferral up to `55000` until year-end) |
| `vatThresholdEuSme` | `100000` | EUR EU-wide (§§139¹–139²) |
| `intrastatArrivals2026` | `380000` *(detailed `1B`: `5500000`)* | EUR / year (CSP) |
| `intrastatDispatches2026` | `220000` *(detailed `2B`: `7500000`)* | EUR / year (CSP) |
| `citMode` | `"distributed_profit"` | Default `standard_20_80`; optional `alternative_15_6` (100% natural-person shareholders only) |
| `citRateRetained` | `0.00` | 0% on retained earnings |
| `citStandardGrossUpDivisor` | `0.80` | `UIN = (netDiv / 0.80) * 0.20` (= `netDiv * 0.25`) |
| `citAltGrossUpDivisor` | `0.85` | `UIN = (grossDiv / 0.85) * 0.15` (effective 2026-01-01) |
| `pitAltDividendRate` | `0.06` | Withheld on declared gross dividend under `alternative_15_6` |
| `citMonthlyReturnDueDay` | `20` | Next month (EDS) |
| `singleTaxAccountPayDueDay` | `23` | Next month (shifted if weekend/holiday) |
| `pitBracket1Rate` | `0.255` | Annual income ≤ `105300` |
| `pitBracket2Rate` | `0.33` | Annual income > `105300` |
| `pitAdditionalRateOver200k` | `0.03` | Additional PIT (*papildu likme*) on total annual income incl. dividends/CGT > `200000` |
| `pitNonTaxableMinMonthly` | `550.00` *(2027: `570.00`)* | EUR / month (requires payroll tax booklet) |
| `pitPensionerNonTaxableMonthly` | `1000.00` | EUR / month (`500`/`500` split option for working pensioners) |
| `pitDependantMonthly` | `250.00` | EUR / month per dependant |
| `pitCgtAndCryptoRate` | `0.255` | Effective 2025/2026 |
| `munFlatRate` | `0.25` | Gross turnover ≤ `50000`/yr; return **15th** (if >0), pay **23rd** |
| `minWageMonthly2026` | `780.00` | EUR / month gross |
| `vsaoiEmployeeRate` | `0.1050` | General (`0.0925` pensioners) |
| `vsaoiEmployerRate` | `0.2359` | General (`0.2077` pensioners) |
| `vsaoiSelfEmployedRate` | `0.3107` | On ≥ €780/mo (+ `0.10` pension above €780 or on profit < €780); top-up repealed 2026-01-01 |
| `vsaoiSolidarityThreshold` | `105300.00` | Above: **25% Solidarity Tax** (withhold 34.09%, VSAA refunds 9.09 pp by 1 Sep) |
| `businessRiskFeeMonthly` | `0.36` | EUR / employee / month |
| `payrollReportDueDay` | `17` | Next month (`Darba devēja ziņojums`, EDS) |
| `annualStatementDeadlineMonths` | `{ microSmall: 5, mediumLarge: 7 }` | Plus max 1 month post-approval |
| `eInvoicingB2GMandate` | `"2025-01-01"` | Data transmission to VID mandatory `"2026-01-01"` (5 working days) |
| `eInvoicingB2BMandate` | `"2028-01-01"` | Postponed from `2026-01-01`; standard `EN 16931` / `Peppol BIS Billing 3.0` |
| `exportDialect` | `"lv_vid_eds_xml"` | `PVN` (+ `PVN 1-I/II/III`, `PVN 2`, `PVN 3`), `UIN`, `DDZ` (Employer report) XML exports + `EN 16931` UBL for Peppol/B2G |
| `retentionYears` | `{ sourceDocs: 5, registersAndPayrollPost1999: 10, payrollPre1999: 75 }` | Accounting Law §28 |
| `fxRateSource` | `"ecb"` | ECB reference rate at start of transaction day |

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity Profile:**
- **Latvian `SIA`** (ordinary VAT payer, calendar FY2026, 100% owned by one resident natural person — therefore **eligible** for both standard `20/80` and new 2026 `15% + 6%` dividend regimes).
- **1 full-time employee** (non-pensioner, 0 dependants, electronic payroll tax booklet registered with the SIA): gross salary **`€3,000.00 / month`** (`€36,000.00 / year`).
- **Annual P&L (ex-VAT):**
  - Domestic B2B taxable revenue (21% PVN): **`€180,000.00`** (`€15,000.00 / mo`)
  - Less total employee payroll cost (`€3,708.06 × 12`): **`−€44,496.72`**
  - Less deductible domestic B2B operating expenses (21% PVN): **`−€30,000.00`** (`€2,500.00 / mo`)
  - Less non-VAT expenses (insurance, bank fees, depreciation): **`−€5,503.28`**
  - **= Pre-UIN Accounting Profit:** **`€100,000.00`**
- **Profit Allocation Decision:** **`€50,000.00` retained** + **`€50,000.00` profit pool allocated to distribution**.

#### Step 1 — Payroll, VSAOI & IIN (Monthly & Annual)

| Line Item | Formula | Monthly (EUR) | Annual × 12 (EUR) |
| --- | --- | ---: | ---: |
| Gross salary | Contract | `3,000.00` | `36,000.00` |
| Employee VSAOI (10.50%) | `3,000.00 × 0.1050` | `−315.00` | `−3,780.00` |
| Fixed non-taxable minimum (2026) | Statutory (booklet filed) | `−550.00` | `−6,600.00` |
| **PIT taxable base** | `3,000.00 − 315.00 − 550.00` | **`2,135.00`** | **`25,620.00`** |
| Employee PIT / IIN (25.5%) | `2,135.00 × 0.255 = 544.425` | `−544.43` | `−6,533.16`* |
| **Employee net take-home (*uz rokas*)** | `3,000.00 − 315.00 − 544.43` | **`2,140.57`** | **`25,686.84`** |
| Employer VSAOI (23.59%) | `3,000.00 × 0.2359` | `+707.70` | `+8,492.40` |
| Business risk state duty | Flat per employee | `+0.36` | `+4.32` |
| **Total employer payroll cost** | `3,000.00 + 707.70 + 0.36` | **`3,708.06`** | **`44,496.72`** |
| **Total remitted to VID Single Tax Account** | `315.00 + 707.70 + 0.36 + 544.43` | **`1,567.49`** | **`18,809.88`** |

*\*Exact unrounded annual PIT: `25,620.00 × 0.255 = €6,533.10` (`€0.06` rounding delta vs. 12 × `€544.43`). Reconciled on the Employer Report (due 17th) and paid 23rd. Since `€36,000.00 < €105,300.00`, neither the Solidarity Tax threshold nor the 33% PIT bracket applies.*

#### Step 2 — PVN / VAT (21% Standard, Monthly Filing)

| Line Item | Formula | Monthly (EUR) | Annual × 12 (EUR) |
| --- | --- | ---: | ---: |
| Net taxable domestic B2B supplies | — | `15,000.00` | `180,000.00` |
| **Output VAT (21%)** | `15,000.00 × 0.21` | **`3,150.00`** | **`37,800.00`** |
| Net deductible domestic purchases | — | `2,500.00` | `30,000.00` |
| **Input VAT (21%, deductible)** | `2,500.00 × 0.21` | **`−525.00`** | **`−6,300.00`** |
| **Net PVN payable to VID** | `3,150.00 − 525.00` | **`2,625.00`** | **`31,500.00`** |

*PVN declaration + `PVN 1-I` & `PVN 1-III` annexes filed in EDS by **20th**; `€2,625.00` paid by **23rd**.*

#### Step 3 — Profit Split & UIN / IIN Comparison (`€50,000` Retained + `€50,000` Distribution Pool)

| Line Item | **(A) Standard 20/80 Regime** | **(B) 2026 Alternative 15% + 6% Regime** |
| --- | ---: | ---: |
| Retained profit (`€50,000.00`) → **UIN** | **`€0.00`** | **`€0.00`** |
| Distribution pool allocated (company cash outflow) | `€50,000.00` | `€50,000.00` |
| Declared dividend (before shareholder PIT) | `€40,000.00` (`50,000 × 0.80`) | `€42,500.00` (`50,000 × 0.85`) |
| **Company UIN (CIT)** | **`€10,000.00`** (`40,000 / 0.80 × 0.20`) | **`€7,500.00`** (`42,500 / 0.85 × 0.15`) |
| **Shareholder IIN (PIT) withheld** | **`€0.00`** | **`€2,550.00`** (`42,500 × 0.06`) |
| **Net dividend received by shareholder** | **`€40,000.00`** | **`€39,950.00`** |
| **Total combined dividend tax** | **`€10,000.00` (`20.00%`)** | **`€10,050.00` (`20.10%`)** |
| Additional 3% PIT rate (> €200,000/yr check) | `€0.00` (`€76,000` total < `€200k`) | `€0.00` (`€78,500` total < `€200k`) |

> **Convention note (if declaring `€50,000.00` *net* cash dividend under Standard 20/80 instead):** `Grossed-up base = 50,000 / 0.80 = €62,500.00`; **`UIN = €12,500.00`** (`25%` of net); remaining retained profit in the SIA = `€100,000 − €62,500 = €37,500.00`.

---

## 5. Official Sources & Verification Date

**Verified on:** `2026-12-20`

| Authority / Document | Official URL |
| --- | --- |
| **VID — State Revenue Service (main portal)** | [vid.gov.lv](https://www.vid.gov.lv) |
| **VID — Electronic Declaration System (EDS)** | [eds.vid.gov.lv](https://eds.vid.gov.lv) |
| **VID — VAT Rates (PVN likmes)** | [vid.gov.lv/lv/pievienotas-vertibas-nodokla-likmes](https://www.vid.gov.lv/lv/pievienotas-vertibas-nodokla-likmes) |
| **VID — Special Small-Business VAT Registration (§139²)** | [vid.gov.lv/lv/ipasa-pvn-registracijas-kartiba-mazajiem-uznemumiem](https://www.vid.gov.lv/lv/ipasa-pvn-registracijas-kartiba-mazajiem-uznemumiem) |
| **VID — E-Invoices & Implementation Timeline (2025/2026/2028)** | [vid.gov.lv/lv/e-rekini](https://www.vid.gov.lv/lv/e-rekini) |
| **VID — Personal Income Tax (IIN)** | [vid.gov.lv/en/personal-income-tax](https://www.vid.gov.lv/en/personal-income-tax) |
| **VID — Mandatory State Social Insurance Contributions (VSAOI)** | [vid.gov.lv/en/mandatory-state-social-insurance-contributions](https://www.vid.gov.lv/en/mandatory-state-social-insurance-contributions) |
| **VID — Worker Registration** | [vid.gov.lv/lv/darba-nemeju-un-darba-deveju-registracija](https://www.vid.gov.lv/lv/darba-nemeju-un-darba-deveju-registracija) |
| **Likumi.lv — Accounting Law (*Grāmatvedības likums*)** | [likumi.lv/ta/en/en/id/324249-accounting-law](https://likumi.lv/ta/en/en/id/324249-accounting-law) |
| **Likumi.lv — VAT Law (*Pievienotās vērtības nodokļa likums*)** | [likumi.lv/ta/en/id/253451-value-added-tax-law](https://likumi.lv/ta/en/id/253451-value-added-tax-law) |
| **Likumi.lv — Cabinet Regulation No. 40 (PVN returns & annexes)** | [likumi.lv/ta/id/254279](https://likumi.lv/ta/id/254279-noteikumi-par-pievienotas-vertibas-nodokla-deklaracijam) |
| **Likumi.lv — Pillar Two Deferral Law** | [likumi.lv/ta/id/352937](https://likumi.lv/ta/id/352937) |
| **Likumi.lv — Labour Law (*Darba likums*)** | [likumi.lv/ta/en/en/id/26019](https://likumi.lv/ta/en/en/id/26019) |
| **Ministry of Welfare — Minimum Monthly Wage (€780 in 2026)** | [lm.gov.lv/en/minimum-monthly-wage](https://www.lm.gov.lv/en/minimum-monthly-wage) |
| **VSAA — Sickness Benefit & Pensions** | [vsaa.gov.lv](https://www.vsaa.gov.lv) |
| **Register of Enterprises (UR)** | [ur.gov.lv](https://www.ur.gov.lv) |
| **Central Statistical Bureau (CSP — Intrastat 2026)** | [stat.gov.lv](https://stat.gov.lv) |
| **PMLP — Immigration & Remote Work Visa** | [pmlp.gov.lv](https://www.pmlp.gov.lv) |
| **Existing Nessie LV Skill** | [SKILL.md](../../platform-skills/finance-accounting-lv/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-lv/employment.md) |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All independent review corrections and additions applied and Python-verified:
- **VSAOI Solidarity Tax vs +3% PIT:** Above `€105,300`, VSAOI does **not** cease — it continues as **25% Solidarity Tax** (*solidaritātes nodoklis*); employer withholds 34.09% and VSAA calculates by 1 Jun / refunds **9.09 pp** by 1 Sep to employer (employee portion still reduces PIT base). Distinct from **+3% additional PIT (*papildu likme*)** above `€200,000`.
- **Payroll, UVTN & MUN:** Monthly withholding stays **25.5%** for socially insured residents (non-socially-insured foreigners: 25.5% ≤`€8,775/mo`, 33% above); **UVTN** corrected (`€15/mo` pure EV, `€25/mo` PHEV, `€60/mo` non-kW, kW bands `€33` / `€0.30` / `€0.35` / `€0.50` / `€0.70`); **MUN** quarterly return due **15th** (only if turnover > 0), payment **23rd** (employees taxed under ordinary payroll).
- **Dividends, gifts, CGT & deadlines:** **15/85 UIN** applies **only to dividends** (non-business/other deemed distributions stay 20/80); fixed §2.1.B `€1,000` unrounded arithmetic (`€176.47` UIN, 20.10% combined) and noted VID whole-euro discrepancy (`€1,176 × 0.15 = €176.40 ≠ €176`); gift exemption **`€1,425` per non-relative donor per calendar year**; **20% CGT grandfather** through 2025–2027 (incl. crypto) for deals started ≤ 31 Dec 2024; high-income (`>€105,300`) return **1 Apr – 1 Jul**, tax due **23 Jul** (split 23 Jul/Aug/Sep if `>€640`).
- **Regexes & additions:** Personal-code regexes fixed to `^32\d{4}-?\d{5}$` and `^(?:[0-3]\d[01]\d{3}|32\d{4})-?\d{5}$`. Added disability/repressed allowances (`€154/€120`), pensioner VSAOI (`20.77%/9.25%`), employee min VSAOI `€780` & self-employed top-up repeal (1 Jan 2026), domestic non-self-employed royalty WHT 25% through 2027, food-pilot exclusions, Intrastat `1B` (`€5.5M`) / `2B` (`€7.5M`), bank solidarity 33% pre-tax cap & up-to-100% lending rebate, land-register 0.5%/3%/1.5× late coeff, 2027 non-taxable min `€570/mo`, and May 2026 Constitutional Court note on 5% language rule.
