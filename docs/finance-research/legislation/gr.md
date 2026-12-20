# Greece (GR) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Verification date:** 20 December 2026  
> **Scope:** Enacted 2026 statutory rules — incorporating the **VAT Code (Law 5144/2024)**, **Digital Transaction Duty (Law 5135/2024)**, **Accounting/CSRD Thresholds (Law 5164/2024)**, **Growth & Tax Reform (Law 5162/2024)**, **Pillar Two (Law 5100/2024)**, **Personal Income Tax Reform (Law 5246/2025, effective 1 January 2026)**, and **2026 AADE / e-EFKA / ERGANI II decisions** — cross-checked against existing Nessie country skills (`docs/platform-skills/finance-accounting-gr/SKILL.md` and `employment.md`, reviewed 7 December 2026). **Enacted 2027 provisions** passed in November 2026 (**Law 5354/2026** and **Law 5355/2026**) and **1 Jan / 1 Feb 2027 digital mandates** are explicitly separated so 2026 compliance calculations never prematurely apply 2027 rules.  
> **Audience:** Nessie CFO & Finance engineering, product, and compliance teams (`GrCountryFinanceHandler`).  
> **Disclaimer:** Technical engineering and legislative reference — not formal tax or legal advice. Always confirm entity-specific elections, collective labour agreements (CLA), e-EFKA insurance packages (KPK), and binding AADE rulings with a licensed Greek accountant (*Λογιστής-Φοροτεχνικός Α' Τάξης*).

---

## Table of Contents

1. [Jurisdiction Identity & Statutory Identifiers](#1-jurisdiction-identity--statutory-identifiers)
2. [Commercial & Corporate Taxes](#2-commercial--corporate-taxes)
   - [2.1 Corporate Income Tax (CIT)](#21-corporate-income-tax-cit)
   - [2.2 Value Added Tax (VAT)](#22-value-added-tax-vat)
   - [2.3 Withholding Taxes (WHT)](#23-withholding-taxes-wht)
   - [2.4 Local, Property & Transaction Taxes](#24-local-property--transaction-taxes)
   - [2.5 Statutory Accounting, Financial Reporting & Audit](#25-statutory-accounting-financial-reporting--audit)
   - [2.6 E-Invoicing, CTC & Fiscalization (myDATA, B2B/B2G, POS, Digital Delivery Note)](#26-e-invoicing-ctc--fiscalization-mydata-b2bb2g-pos-digital-delivery-note)
3. [Personal Taxes](#3-personal-taxes)
   - [3.1 Tax Residency](#31-tax-residency)
   - [3.2 Personal Income Tax (PIT — 2026 Law 5246/2025 Reform)](#32-personal-income-tax-pit--2026-law-52462025-reform)
   - [3.3 Self-Employed / Sole Traders (Presumptive Income & e-EFKA Classes)](#33-self-employed--sole-traders-presumptive-income--e-efka-classes)
   - [3.4 Employment, Payroll & Social Security (2026)](#34-employment-payroll--social-security-2026)
   - [3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto](#35-investments-capital-gains-dividends-interest-rental--crypto)
   - [3.6 Wealth, Property, Inheritance & Gift Taxes](#36-wealth-property-inheritance--gift-taxes)
   - [3.7 Inbound / Expat Regimes (Articles 5A, 5B & 5C)](#37-inbound--expat-regimes-articles-5a-5b--5c)
   - [3.8 Enacted 2027 Legislative Changes (Laws 5354/2026 & 5355/2026 + Digital Mandates)](#38-enacted-2027-legislative-changes-laws-53542026--53552026--digital-mandates)
4. [Actionable Nessie Finance Implementation Spec](#4-actionable-nessie-finance-implementation-spec)
   - [4.1 Structured Parameter Table for `GrCountryFinanceHandler`](#41-structured-parameter-table-for-grcountryfinancehandler)
   - [4.2 Complete 2026 Worked Demo Scenario (`AegeanCloud IKE`)](#42-complete-2026-worked-demo-scenario-aegeancloud-ike)
5. [Official Sources & Verification Log](#5-official-sources--verification-log)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `GR` / `GRC` / `300` |
| **EU VAT Country Prefix** | **`EL`** *(NOT `GR` — critical distinction from ISO code)* |
| **EU Member State / Eurozone / SEPA** | Yes / Yes / Yes |
| **Currency** | Euro (`EUR`, `€`, 2 decimal places) |
| **Standard Tax / Calendar Year** | 1 January – 31 December for individuals; corporate accounting year ends 31 December or 30 June (or matches parent's year-end for foreign-owned subsidiaries; max 12 months, up to 24 months for first/last year under Law 4308/2014) |
| **Primary Tax Authority** | **AADE / IAPR** (*Ανεξάρτητη Αρχή Δημοσίων Εσόδων* — Independent Authority for Public Revenue) — [aade.gr](https://www.aade.gr/en) |
| **Ministry of Economy & Finance** | **YPETHO** — [minfin.gov.gr](https://minfin.gov.gr/en/) |
| **Social Security Agency** | **e-EFKA** (*Ηλεκτρονικός Εθνικός Φορέας Κοινωνικής Ασφάλισης*) — [e-efka.gov.gr](https://www.e-efka.gov.gr) |
| **Employment & Labour Register** | **ERGANI II** (*Πληροφοριακό Σύστημα ΕΡΓΑΝΗ ΙΙ*, Ministry of Labour & Social Security) — [ypergasias.gov.gr](https://ypergasias.gov.gr) *(fully operational 16 February 2026)* |
| **General Commercial Registry** | **GEMI** (*Γενικό Εμπορικό Μητρώο*) — [businessportal.gr](https://www.businessportal.gr) |
| **Statistical Authority (Intrastat)** | **ELSTAT** (*Ελληνική Στατιστική Αρχή*) — [statistics.gr](https://www.statistics.gr/en/) |
| **Territorial VAT Exclusion** | **Mount Athos (*Άγιον Όρος*)** — excluded from the EU VAT territory under EU VAT Directive Art. 6 and **VAT Code Law 5144/2024**. Supplies to/from Mount Athos are treated outside domestic VAT territory (customs/VAT import-export rules apply for goods). |
| **30% Reduced Island VAT Territory** | Qualifying Aegean islands enjoy a 30% VAT discount (**17% / 9% / 4%** vs mainland 24% / 13% / 6%). **2026 expansion (AADE Circular E.2113/2025, effective 1 January 2026):** continues for **Lesvos, Kos, Samos, Chios** (migrant reception center criterion), transitions **Leros** to the population criterion, and expands to **all islands of the North Aegean Region, Samothraki (Evros), and qualifying Dodecanese islands with population ≤ 20,000** (see §2.2). |

### Statutory Tax, Social & Corporate Identifiers

| Identifier | Format / Structure | Validation Regex (Canonical) | Notes & Checksum Algorithm |
| --- | --- | --- | --- |
| **EU VAT ID (`EL` + AFM)** | `EL` prefix + 9 digits (e.g., `EL090000045`) | `^EL\d{9}$` *(or `^(EL)?\d{9}$` when accepting domestic AFM input)* | Must validate with **Greek `EL` prefix** for VIES, intra-EU invoices, and Peppol/myDATA cross-border tags. Same 9-digit number and checksum as AFM. |
| **AFM (*ΑΦΜ* — Tax ID)** | 9 numeric digits | `^\d{9}$` | **Modified Mod-11 checksum:** Multiply first 8 digits $d_0 \dots d_7$ by descending powers of 2 ($2^8=256, 128, 64, 32, 16, 8, 4, 2$). Sum $= \sum d_i \cdot 2^{8-i}$. Check digit $d_8 = (\text{Sum} \bmod 11) \bmod 10$. (Note: all-zero `000000000` must be rejected.) |
| **AMKA (*ΑΜΚΑ* — Social Security ID)** | 11 numeric digits (`DDMMYYXXXXX`) | `^\d{11}$` | First 6 digits encode date of birth (`DDMMYY`), next 4 digits sequential/gender, 11th digit is a **Luhn (mod-10)** check digit. Mandatory for payroll/APD and healthcare. |
| **GEMI (*ΓΕΜΗ* — Commercial Reg. No.)** | 12 numeric digits (e.g., `123456789000`) | `^\d{12}$` | Separate from AFM. Identifies commercial entities, branches, and registered sole traders on statutory stationery, invoices, and financial statement filings. |
| **KAD (*ΚΑΔ* — Activity Code)** | 2-to-8 numeric digits (NACE Rev. 2 aligned, dot-formatted e.g. `62.01.11.01`) | `^\d{2}(\.\d{2}){0,3}$` | Drives eligibility for e-EFKA funds, presumptive minimum taxable income sector average (Law 5073/2023), POS/Digital Work Card rollout cohorts, and reduced VAT exemptions. |
| **myDATA `MARK` Identifier** | Numeric registration ID assigned by AADE upon clearance | `^\d+$` | Unique electronic books registration number returned by AADE for each transmitted invoice, credit note, or delivery note; cancellations reference `cancelledByMark`. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (CIT)

Governing statute: **Greek Income Tax Code (ITC), Law 4172/2013**, as amended by Laws 5100/2024, 5162/2024, 5246/2025, and 5355/2026.

| Parameter | 2026 Statutory Rule | Legal Basis / Notes |
| --- | --- | --- |
| **Standard CIT Rate** | **22.0%** flat | Applies to Greek-resident legal entities (`AE`, `IKE`, `EPE`, general/limited partnerships `OE`/`EE`, cooperatives, etc.) on worldwide net taxable income, and Greek permanent establishments (PEs) of non-residents. |
| **Credit Institutions (DTA regime)** | **29.0%** | Banks participating in the Art. 27A deferred tax asset (DTA) regime. |
| **Shipping Companies** | **Tonnage tax regime** | Constitutionally protected special regime based on vessel tonnage rather than net profit (Law 27/1975). |
| **Corporate Advance Tax Prepayment (*Προκαταβολή Φόρου*)** | **80%** of current year CIT *(**50%** for first 3 years of newly established entities)* | Art. 71 ITC. Prior year's advance payment is credited against current year's CIT liability. |
| **R&D Super-Deduction (Enhanced)** | **200%** baseline SME / **150%–250%** collaborative / up to **315%** high-intensity ceiling | **Art. 22A ITC as modernized by Law 5162/2024.** 150% for outsourced/collaborative R&D with startups (*Elevate Greece*), universities, or research centers; **200%** for SMEs whose R&D spend exceeds 20% of total expenses; additional **+15%** accelerator when beating prior-year average R&D spend; stacked qualifying schemes reach up to **315%** *(verify GSRT/GSRI certification)*. |
| **Tax Loss Carryforward** | **5 consecutive tax years** *(chronological FIFO)* | **Art. 27 ITC.** No carryback. Stand-alone entity basis (no general fiscal unity/group consolidation). Anti-abuse forfeiture on substantial change in ownership/voting rights **plus** change in activity. Foreign PE losses generally non-offsettable against domestic profits (narrow EU/EEA exception). |
| **Participation Exemption — Dividends** | **100% exempt** | **Art. 48 ITC** (EU Parent-Subsidiary Directive; extended by Law 5162/2024 to qualifying **non-EU** subsidiaries not in non-cooperative jurisdictions). Requires **≥10%** holding (capital or voting rights) for **≥24 uninterrupted months** + subsidiary subject to CIT. |
| **Participation Exemption — Capital Gains** | **100% exempt** | **Art. 48A ITC** (extended by Law 5162/2024). Same **≥10% / 24 months** conditions; directly linked expenses/losses are non-deductible. |
| **Interest Limitation (ATAD)** | **30% of tax-EBITDA** *(€3,000,000 safe harbor)* | Art. 49 ITC. Excess net borrowing costs carry forward indefinitely. |
| **Legal Reserve (*Τακτικό Αποθεματικό*)** | **5% of annual net profit** | **AE (Law 4548/2018):** until reserve = **1/3** of share capital. **IKE (Law 4072/2012, Art. 100(2)):** mandatory **1/20 (5%) of annual net profit every year with NO 1/3 capital cap** (even for €1-capital IKEs). |
| **Pillar Two (Global Minimum Tax)** | **15% minimum ETR** (MNE/large domestic groups ≥ **€750M** consolidated revenue in 2 of 4 prior years) | **Law 5100/2024** transposing EU Directive 2022/2523. Includes **IIR**, **UTPR**, and **QDMTT** (*εγχώριος συμπληρωματικός φόρος*). Local self-assessment and notification formats governed by AADE Decisions A.1236 & A.1237. |

#### Corporate Tax Filing & Payment Calendar (2026, Calendar-Year Entities)

Under the unified statutory filing schedule (Law 5162/2024 / Art. 68 ITC), electronic **Form N** opens mid-March and closes **15 July**:

| Obligation | 2026 Statutory Rule / Date | Form / Channel | Payment Terms & Early Discounts |
| --- | --- | --- | --- |
| **Form N Window Opens** | **Mon 16 March 2026** *(statutory baseline 15 March; Sunday shifts to 16 March)* | `myAADE` (electronic) | — |
| **Form N Filing Deadline** | **Wed 15 July 2026** | **Form N** (*Δήλωση Φορολογίας Εισοδήματος Νομικών Προσώπων*) via `myAADE` | Up to **8 equal monthly instalments**, 1st instalment due **Fri 31 July 2026**, last due **28 February 2027**. |
| **Lump-Sum Payment Discount** | Paid in full by **Fri 31 July 2026** | `myAADE` / bank payment (RF code) | **4%** (filed 15 Mar – 30 Apr) · **3%** (1 May – 15 Jun) · **2%** (16 Jun – 15 Jul). |
| **Withholding Tax Returns (Dividends/Interest/Royalties/FMY)** | End of 2nd month following payment *(e.g., Jan payroll FMY due 31 Mar)* | `myAADE` electronic withholding portal | Single payment on statutory due date. |

*(Note: Some legacy AADE English guides still reference "last working day of the 6th month" / 30 June for double-entry entities; verify active yearly Form N calendar overrides on `aade.gr` before fixing automated reminders.)*

---

### 2.2 Value Added Tax (VAT)

Governing statute: **Codified VAT Code — Law 5144/2024** (ΦΕΚ Α' 162/11-10-2024, replacing Law 2859/2000).

#### VAT Rate Schedule (2026)

| Category | Mainland Rate | Qualifying Aegean Islands (−30% Rate) | Representative Supplies |
| --- | :---: | :---: | :--- |
| **Standard Rate** | **24%** | **17%** | Default rate: IT/SaaS, consulting, general goods, electronics, telecoms, professional services, alcohol, non-exempt real estate. |
| **Reduced Rate** | **13%** | **9%** | Basic foodstuffs, restaurants/catering & non-alcoholic beverages (dine-in rules vary for takeaway coffee/soft drinks), hotel accommodation, passenger transport, water supply, agricultural inputs, residential renovation works (specific rules). *(Note: verify **electricity/natural gas** classification — check **6% / 4%** vs 13% / 9% depending on supply category & active decrees.)* |
| **Super-Reduced Rate** | **6%** | **4%** | Medicines & vaccines, printed books, newspapers, periodicals, **e-books**, theatre/concert tickets, medical equipment for persons with disabilities *(verify electricity/natural gas **6% / 4%** schedule)*. |
| **4th Ultra-Reduced Rate** | **4%** | **3%** | Qualifying **disability barrier-removal** goods/services & accessibility adaptations (check specific Tariff/Annex entries). |
| **0% / Exempt / Out of Scope** | **0% / Exempt** | **0% / Exempt** | Exports, intra-EU supplies, international transport (zero-rated with credit); healthcare, education, financial/insurance, residential leases (exempt without credit); **Mount Athos** territorial exclusion. |

> **2026 Reduced Island VAT Expansion (AADE Circular E.2113/2025, effective 1 January 2026):**  
> - **Lesvos, Kos, Samos, Chios:** Retain 30% discount (**17% / 9% / 4%**) conditional on operating migrant reception and identification centers.  
> - **Leros:** Transitioned to the **population criterion (≤ 20,000 inhabitants)**.  
> - **Expanded scope:** All islands in the **North Aegean Region**, **Samothraki** (Evros), and qualifying **Dodecanese islands with ≤ 20,000 inhabitants** (last official census). Excluded: Rhodes, Mykonos, Santorini, Crete, etc.  
> - **Excluded goods:** **Tobacco products and means of transport** remain at mainland rates.  
> - **Place-of-supply condition:** Goods must be physically located on the qualifying island at tax point *and* supplier established there; services must be physically performed there by an island-established provider.

#### Special Schemes, Filing Periods & Cross-Border Rules (2026)

- **Domestic Small Enterprise VAT Exemption (Art. 39 VAT Code):** Annual gross turnover **≤ €10,000** (in both prior and current year) exempts eligible Greek-established businesses from charging VAT (no input VAT deduction).
- **EU Cross-Border SME VAT Scheme (EU Directive 2020/285, effective 1 January 2025):** Dual cap — **€100,000** total EU-wide annual turnover **and** **€10,000** Greek domestic threshold (or target Member State's limit). Participating Greek SMEs receive an **`-EX` suffix** and file quarterly cross-border turnover reports.
- **Periodic VAT Return (`Form 050` — *Περιοδική Δήλωση ΦΠΑ*) Deadlines:** Due the **last working day of the month following the tax period** via `myAADE`, including **nil returns**.
  - **Double-entry books (Category C):** **Monthly**.
  - **Single-entry books (Category B):** Historically **quarterly** — **HOWEVER**, under **Law 5144/2024 and AADE Decision A.1049/2025**:
    - Covered single-entry businesses **starting on or after 1 April 2025** MUST file **monthly**.
    - Covered single-entry businesses **starting between 1 January 2024 and 31 March 2025** switched to **monthly from 1 July 2025**.
    - Eligible entities may elect to revert to quarterly after **24 months** (or older businesses may opt into monthly). **Never infer VAT period solely from book type — always check the actual election on AADE.**
- **Pre-filled VAT Locking:** `myDATA` pre-populates Form 050 sales/purchases with strict **locking tolerance rules** (differences require documented reconciliation and/or amending return tracking).
- **VIES Recapitulative Statements (`Form F4` Intra-EU Supplies / `Form F5` Intra-EU Acquisitions):** Mandatory **monthly** when intra-EU B2B goods/services occur; due on the **26th of the following month**.
- **Intrastat (ELSTAT — 2026 Thresholds):**
  - **Arrivals (intra-EU imports):** **€250,000** *(raised from €200,000 in 2025)*.
  - **Dispatches (intra-EU exports, incl. B2C distance sales):** **€90,000** *(unchanged)*.
  - Required when cumulative annual trade crosses the threshold in 2025 or during 2026 (starting from the month crossed).
- **FX Conversion:** Foreign currency invoices converted to EUR using the **European Central Bank (ECB)** reference exchange rate (Law 4308/2014 & VAT Code).

---

### 2.3 Withholding Taxes (WHT)

Under Articles 62 & 64 of Law 4172/2013 (subject to Double Tax Treaties — DTT — and EU Directives):

| Payment Type | Domestic / Non-Treaty WHT Rate | EU Directive Relief | Conditions & Notes |
| --- | :---: | :---: | :--- |
| **Dividends** | **5%** | **0%** (Parent-Subsidiary Directive) | **≥10%** shareholding for **≥24 months** (EU/EEA parent, Art. 63 ITC). Final tax for Greek resident individuals. *(Note: Law 5355/2026 changes WHT on **profit-based remuneration** to board/managers/employees from 1 Jan 2027 — see §3.8.)* |
| **Interest** | **15%** | **0%** (Interest & Royalties Directive) | **≥25%** direct shareholding for **≥24 months** (EU associated company). **0%** on Greek government bonds and certain listed corporate bonds paid to non-residents. |
| **Royalties** | **20%** | **0%** (Interest & Royalties Directive) | **≥25%** direct shareholding for **≥24 months** (EU associated company). |
| **Technical, Management & Consulting Services** | **20%** *(non-EU/EEA or Greek individuals in scope)* | **0%** for EU/EEA legal entities (general rule) | Narrowly applies to Greek-resident individuals / sole proprietors and non-EU entities lacking treaty exemption (Art. 62(1)(d) & 64). |
| **Domestic Business Construction Works** | **3%** | — | Applies to contractors on public/private technical works exceeding threshold. |
| **Filing & Payment Deadline** | **End of 2nd month following payment** | — | Electronic via `myAADE`. |

---

### 2.4 Local, Property & Transaction Taxes

| Tax / Duty | 2026 Rate / Rule | Legal Basis & Key Details |
| --- | --- | --- |
| **ENFIA (Unified Property Ownership Tax)** | Progressive by **objective zone value (*αντικειμενική αξία*)**, age, floor, surface area + supplementary tax on high-value holdings | Annual tax on Greek real estate held on **1 January**. Paid in **up to 12 monthly instalments** (Mar/Apr 2026 – Feb 2027). **Up to 20% discount** for residential properties insured against earthquake, fire, and flood. Exemptions for small rural settlements (< 2,000 pop.) and qualifying low-income/disabled owners. |
| **Real Estate Transfer Tax (RETT — *ΦΜΑ*)** | **3.09%** *(3.00% state + 3% municipal surcharge = 3.09%)* | Applies to resale/non-VAT properties (paid by buyer). *(**Enacted 2027 change — Law 5355/2026:** Non-EU/EEA tax residents face **15% / 15.45% effective RETT** on residential deeds signed **from 1 July 2027** — see §3.8.)* New-build residential VAT (24%) suspension extended through **31 December 2027**. |
| **Digital Transaction Duty (*Ψηφιακό Τέλος Συναλλαγών* — DTD)** | Enumerated transaction rates (e.g., **2.4%** corporate loans / cash facilities with statutory caps; **3.6%** non-commercial/selected leases; **0%** for VAT-subject, equity, and crypto transactions) | **Law 5135/2024**, effective **1 December 2024** (codified via Law 5177/2025; AADE Circular E.2094/2025). **Replaced 1931 Stamp Duty.** Restrictive enumeration list; **no territoriality rule** — applies if ≥1 party is Greek tax resident or has a Greek PE, regardless of signing location. **Crypto DTD exemption applies retroactively to 1 December 2024** (Law 5354/2026). Declared via `myAADE` by end of the month following the transaction. |
| **Business Duty (*Τέλος Επιτηδεύματος*)** | **Individuals / Sole Traders: €0 (ABOLISHED)**<br>**Legal Entities in mainland Attica (2026): €800–€1,000** *(+€600/branch)*<br>**Outside Attica & Islands of Attica (2026): €0 (ABOLISHED)** | Abolished for **individuals/self-employed from tax year 2024** (**Law 5162/2024**). For **legal entities**, **Law 5355/2026** abolished it **from tax year 2026 outside Attica** (incl. Thessaloniki, islands outside Attica, **and the Regional Unit of Islands of Attica**); remaining **Attica legal entities** pay in 2026 (€1,000 Athens AE/IKE head office; €800 smaller towns), drop **50% in 2027**, and are **abolished from 2028**. Non-deductible for CIT. |
| **Capital Concentration Tax (CCT)** | **0.2%** *(reduced from 0.5% / 1%)* | Levied on capital increases of companies (paid-in incorporation capital exempt). |

---

### 2.5 Statutory Accounting, Financial Reporting & Audit

Governing framework: **Greek Accounting Standards (ELP — *Ελληνικά Λογιστικά Πρότυπα*), Law 4308/2014**, amended by **Law 5164/2024** (transposing **EU Delegated Directive 2023/2775** and **CSRD**).

#### Entity Size Classification & Audit Thresholds (Law 5164/2024 — ~25% Inflation Update)

Classification changes when an entity crosses **≥2 of the 3 criteria** for **2 consecutive financial years**:

| Entity Size | Balance Sheet Total (Assets) | Net Turnover | Average Employees | Accounting & Audit Impact |
| --- | :---: | :---: | :---: | :--- |
| **Micro (*Πολύ Μικρές*)** | ≤ **€450,000** | ≤ **€900,000** | ≤ **10** | Eligible for simplified balance sheet / P&L (sole proprietorships/partnerships up to €1.5M turnover may use single-entry *απλογραφικά* books). No statutory audit (unless public interest / special AE rules). |
| **Small (*Μικρές*)** | ≤ **€5,000,000** | ≤ **€10,000,000** | ≤ **50** | Double-entry books (*διπλογραφικά*). Generally exempt from statutory audit (note specific AE/Law 4548/2018 & group rules). |
| **Medium (*Μεσαίες*)** | ≤ **€25,000,000** | ≤ **€50,000,000** | ≤ **250** | **Mandatory statutory audit** by certified public accountant (*Ορκωτός Ελεγκτής Λογιστής*). Full financial statements & management report. |
| **Large (*Μεγάλες*)** | > €25,000,000 | > €50,000,000 | > 250 | **Mandatory statutory audit** + phased **CSRD sustainability reporting & assurance**. |

- **IFRS:** Mandatory for listed companies on the Athens Stock Exchange (ATHEX), banks, and insurers; optional for other entities (if audited).
- **GEMI Filing Deadline:** Ordinary General Meeting (AGM) approves annual financial statements (by 10 September for calendar-year entities per Law 4548/2018). Approved financial statements & management/audit reports must be uploaded to **GEMI** within **20 calendar days of AGM approval**.
  - **JMD 46982/2025 Penalties:** Graduated administrative fines from **€1,000 to €100,000** for late or omitted GEMI publicity filings (scaling by entity size/form).
- **Record Retention:** **Minimum 5 years** from the end of the tax period under Law 4308/2014 (Art. 7) — **extended to 10+ years** where tax audit statute of limitations, pending disputes, fraud/unfiled returns, or EU/special rules apply (keep original readable PDFs/XMLs, MARK links, and audit trails).

---

### 2.6 E-Invoicing, CTC & Fiscalization (myDATA, B2B/B2G, POS, Digital Delivery Note)

Greece operates one of Europe's strictest Continuous Transaction Control (CTC) ecosystems under AADE:

| Pillar | 2026 Operational Rule & Timeline | Technical / API Details |
| --- | --- | --- |
| **myDATA e-Books (Real-Time Clearance/Reporting)** | **Mandatory for ALL businesses** keeping books under Law 4308/2014. Sales invoices, credit notes, retail summaries, expenses, payroll classifications, and accounting adjustments transmitted electronically. | Distinct REST APIs: **v1.0.12** for **invoices / e-Books** and **v2.0.2** (`XSD v2.0.2`) for **digital delivery notes** (supports `isDelivery`, Digital Goods Movement doc types e.g. `1.4`, `3.1`, `3.2`, `11.5`, self-pricing `10.1`/`10.2`). Every valid doc receives a **MARK** ID + QR code + `uid`; cancellations reference `cancelledByMark`. Strict **pre-filled VAT (Form 050) & income tax (E3) locking**. |
| **Mandatory B2B E-Invoicing Rollout (2026)** | Authorized under **EU Council Implementing Decision (derogation)**. Issued strictly via **AADE-certified e-invoicing providers (*ΥΠΑΗΕΣ*)** or free AADE tools (*Timologio* / *myDATAapp*).<br>• **Phase 1 — 2023 gross revenue > €1,000,000:** Mandatory go-live **Mon 2 March 2026** *(Decision A.1044/2026; soft-launch grace ended 3 May 2026)*.<br>• **Phase 2 — All remaining in-scope businesses:** Mandatory go-live **Mon 2 November 2026** *(Decision A.1197/2026)*. Parallel issuance transition window **2 Nov 2026 – 31 Jan 2027** (requires timely electronic issuance commencement declaration). **Hard cut-off: 1 February 2027** (direct ERP-to-myDATA issuance ceases to satisfy the mandate). | Check the **2023 Form E3/N gross revenue** and **commencement declaration** before applying the Phase 2 grace window through 31 Jan 2027. Note: direct provider/Timologio issuance grants statutory incentives (shorter audit statute / expedited refunds under Law 5162/2024). |
| **B2G E-Invoicing (Peppol)** | **Mandatory** for central administration and expanding public-sector contracting authorities. | **EN 16931 / Peppol BIS 3.0 GR CIUS** routed via certified Peppol Access Points / `ΥΠΑΗΕΣ` to the **National Interoperability Center (*ΚΕΔ*)**. |
| **POS – Cash Register Linkage (`Decision A.1155`)** | **Mandatory** for retail/card-accepting businesses. *"Charge first, issue on approval"* protocol: billing software/ERP pushes exact amount directly to POS terminal (no manual keypad entry); on card approval, receipt is signed, assigned `MARK` + QR code, and pushed real-time to myDATA. | Certified `ΥΠΑΗΕΣ` retail providers may operate **without a physical fiscal cash register (*ΦΗΜ*)** under A.1155 synchronization & orphan-receipt safety rules. |
| **Digital Delivery Note (*Ψηφιακό Δελτίο Αποστολής*)** | **Phase A (Active in 2026):** Digital issuance of transport/dispatch documents to myDATA **prior to vehicle departure**, carrying QR code.<br>**Phase B1 (Effective 1 January 2027):** Mandatory digital tracking of loading, reloading, transit, delivery, receipt, and quantitative/qualitative checks.<br>**Phase B2 (Effective 1 January 2028):** Item-level Combined Nomenclature (CN) classification codes. | Integrated directly into myDATA API v2.0+ (`isDelivery` flags, doc types `9.3`, `1.4`, etc.). Reconcile physical movements with source invoices and credit notes. |

---

## 3. Personal Taxes

### 3.1 Tax Residency

Under **Article 4 of Law 4172/2013 (ITC)**, an individual is a **Greek tax resident** if they meet any of:
1. **Permanent or principal residence** or **habitual abode** in Greece;
2. **Center of vital interests** (personal, economic, or social ties) in Greece;
3. **Physical presence > 183 days** in Greece during any 12-month period (intermittent or continuous, excluding purely touristic/medical/therapeutic stays < 365 days).

Residents are taxed on **worldwide income**; non-residents are taxed only on **Greek-sourced income**. Special outbound/inbound transfers are administered by the **Tax Office for Foreign Residents (*ΔΟΥ Κατοίκων Εξωτερικού*)** in Athens.

---

### 3.2 Personal Income Tax (PIT — 2026 Law 5246/2025 Reform)

> **Major 2026 Reform:** Enacted via **Law 5246/2025** (*"Tax Reform for Demographics and the Middle Class"*, following the September 2025 Thessaloniki International Fair announcements), effective **1 January 2026**. Modifies employment, pension, and sole-trader business income brackets with **−2 pp rate cuts**, a **new €40k–€60k intermediate bracket (39%)**, **youth exemptions (≤25 and 26–30)**, and **dependent-child bracket cuts**.  
> **Special Solidarity Contribution (*Ειδική Εισφορά Αλληλεγγύης*):** **0%** (permanently abolished since 2023).

#### 2026 Progressive PIT Scale by Dependent Children (Ages > 30)

| Taxable Income Bracket (€) | Pre-2026 | **2026 — 0 Children** | **2026 — 1 Child** | **2026 — 2 Children** | **2026 — 3 Children** | **2026 — 4 Children** | **2026 — 5 / 6 Children** |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **€0 – €10,000** | 9% | **9%** | **9%** | **9%** | **9%** | **0%** | **0% / 0%** |
| **€10,001 – €20,000** | 22% | **20%** | **18%** | **16%** | **9%** | **0%** | **0% / 0%** |
| **€20,001 – €30,000** | 28% | **26%** | **24%** | **22%** | **20%** | **18%** | **16% / 14%** |
| **€30,001 – €40,000** | 36% | **34%** | **34%** | **34%** | **34%** | **34%** | **34% / 34%** |
| **€40,001 – €60,000** | 44% | **39%** | **39%** | **39%** | **39%** | **39%** | **39% / 39%** |
| **Over €60,000** | 44% | **44%** | **44%** | **44%** | **44%** | **44%** | **44% / 44%** |

*(Further children follow −2 pp per child on the €20k–€30k band. **Combining age & child reductions:** take the **lower rate in each individual bracket** — e.g., age 26–30 with 4 children gets **0% / 0% / 18%** across the first three €10k bands. Special groups: **professional farmers** receive **0% on first €20,000** plus **Art. 16 credit** under Law 5355/2026; **new sole traders** first 3 years get **4.5%** on income `≤ €10,000`; **2027 change:** 3-child **0% on first €20,000** — see §3.8.)*

#### 2026 Youth Tax Incentives (Law 5246/2025, Applies to First €20,000)

| Age Group | **€0 – €10,000** | **€10,001 – €20,000** | Above €20,000 |
| --- | :---: | :---: | :--- |
| **Age ≤ 25** | **0%** | **0%** | Standard 2026 brackets apply (26% / 34% / 39% / 44%, adjusted for children if applicable) |
| **Age 26 – 30** | **9%** | **9%** | Standard 2026 brackets apply (26% / 34% / 39% / 44%, adjusted for children if applicable) |

#### Article 16 Employment & Pension Tax Credit (2026 — Subtracted from Calculated Tax)

Applies to **salaried employees and pensioners** (NOT standalone business/self-employed income):

| Dependent Children | Base Tax Credit (up to €12,000 taxable income) | Phase-Out / Taper Rule above €12,000 |
| :---: | :---: | :--- |
| **0 children** | **€777** | Reduced by **€20 per €1,000** of taxable income above €12,000: $\max(0,\; \text{Base} - \frac{\text{Income} - 12{,}000}{1{,}000} \times 20)$ *(capped at actual tax liability)* |
| **1 child** | **€900** | Same taper (€20 per €1,000 above €12,000) |
| **2 children** | **€1,120** | Same taper (€20 per €1,000 above €12,000) |
| **3 children** | **€1,340** | Same taper (€20 per €1,000 above €12,000) |
| **4 children** | **€1,580** | Same taper (€20 per €1,000 above €12,000) |
| **5 children** | **€1,780** *(+€220 per additional child)* | **Exempt from taper** (full credit retained regardless of income) |

#### Personal Tax Return (`Form E1`) Filing & Payment Calendar (2026 Cycle — for FY 2025 Income)

- **Opening date:** **Mon 16 March 2026** via `myAADE` *(pre-filled returns auto-finalized mid-April for pure employees/pensioners if unamended)*.
- **Filing deadline:** **Wed 15 July 2026** *(single-entry business owners in legal entities typically end of July)*.
- **Payment:** Up to **8 equal monthly instalments** (1st due **Fri 31 July 2026**, final **28 February 2027**).
- **Lump-sum payment discounts** (paid in full by **31 July 2026**): **4%** (early window, through 30 April), **3%** (through **15 June 2026**), **2%** (**16 June – 15 July 2026**).
- **Electronic receipt requirement:** Must spend **30%** of declared income via electronic payments (cards/bank transfers; max €20,000 cap) or pay a **22%** penalty on the shortfall (exceptions for ages ≥70, disabilities, EU/EEA expats, etc.). Separate **Art. 15(7) 30% e-payment deduction** (cap **€5,000**, active through **2027**) applies to eligible specified-profession service receipts.

---

### 3.3 Self-Employed / Sole Traders (Presumptive Income & e-EFKA Classes)

- **Business Duty (*Τέλος Επιτηδεύματος*):** **€0 — ABOLISHED** for individuals/sole proprietors from tax year 2024 onward (**Law 5162/2024**).
- **Tax Scale:** Same **2026 progressive PIT scale** (9% / 20% / 26% / 34% / 39% / 44%, incl. youth/child cuts), **without** the Article 16 employment tax credit.
- **Presumptive Minimum Taxable Income (Law 5073/2023, Arts. 28A–28Γ ITC):** Sole traders are taxed on `max(actual net profit, presumed minimum income)`. Rebuttable upon objective constraints (illness, military, disaster) or full tax audit request. *(Under **Law 5355/2026 arts. 8–9**, payroll, KAD, and highest-employee add-ons are **switched off** for compliant **art. 28A(2A)** taxpayers.)*
  - **Component A (Base Annual Minimum = 14 × €920 minimum wage from 1 Apr 2026 = €12,880):**
    - Years 1–3: **Exempt** (`€0`)
    - Year 4: **`1/3`** = **`€4,293.33`**
    - Year 5: **`2/3`** = **`€8,586.67`**
    - Year 6: **`€12,880.00`**
    - Years 7–9: **`€14,168.00`** (`+10%`)
    - Years 10–12: **`€15,584.80`** *(compounded `+10%`)*
    - Year 13+: **`€17,143.28`** *(compounded `+10%`)*
  - **Component B (Labour Cost Surcharge):** **+10%** of annual gross employee payroll (max **€15,000**) *(switched off for compliant art. 28A(2A) taxpayers)*.
  - **Component C (Sector Turnover Surcharge):** **+5%** × (individual turnover − average KAD sector turnover) *(switched off for compliant art. 28A(2A) taxpayers)*.
  - **Overall Ceiling:** Total presumed income capped at **€50,000**.
- **2026 e-EFKA Self-Employed Monthly Contributions** *(Ministerial Decision Δ.15/Δ'/1865/2026, ΦΕΚ Β' 318/29.01.2026; e-EFKA Circular 6/2026 — **+2.5% CPI indexation**)*:

| Insurance Class | Main Pension + Health (Monthly €) | Mandatory DYPA Unemployment (€) | **Total Monthly Baseline (€)** | Notes |
| --- | :---: | :---: | :---: | :--- |
| **Special Category** *(new pros, first 5 yrs)* | **€150.46** | €10.00 | **€160.46** | Optional for newly registered freelancers in years 1–5 |
| **Class 1** *(default if no choice)* | **€250.77** | €10.00 | **€260.77** | €185.09 pension + €59.71 health in-kind + €5.97 health in-cash |
| **Class 2** | **€300.93** | €10.00 | **€310.93** | €222.12 pension + €71.65 in-kind + €7.16 in-cash |
| **Class 3** | **€360.63** | €10.00 | **€370.63** | — |
| **Class 4** | **€433.47** | €10.00 | **€443.47** | — |
| **Class 5** | **€519.45** | €10.00 | **€529.45** | — |
| **Class 6** *(highest standard)* | **€675.87** | €10.00 | **€685.87** | — |

*(Profession-specific add-ons: mandatory supplementary pension/lump-sum branches for engineers, lawyers, doctors — e.g. Class 1 supplementary ~€46.57, Class 2 ~€56.13, Class 3 ~€66.88 — plus €2/mo Housing of Health Professionals where applicable.)*

---

### 3.4 Employment, Payroll & Social Security (2026)

Cross-checked against `docs/platform-skills/finance-accounting-gr/employment.md`.

| Parameter | 2026 Statutory Rule | Details / Effective Date |
| --- | --- | --- |
| **Statutory Minimum Monthly Salary** | **€920.00 / month** (14 salaries = **€12,880/yr**) | Effective **1 April 2026** (Ministerial Decision 8934/2026; up from €880 prior). Manual workers' **statutory daily wage = `€41.09`**. Plus mandatory 3-year service increments (*τριετίες*). |
| **14 Mandatory Salaries (Private Sector)** | **12 monthly + 3 bonuses = 14 pays/yr** | Christmas bonus = **1 full month** (paid by 21 Dec); Easter bonus = **0.5 month** (paid before Holy Week); Vacation allowance = **0.5 month** (paid on leave / summer). |
| **Working Time & Overtime** | **40 hrs/week** (5-day or 6-day schedules) | Distinguish regular 40 hrs, *υπερεργασία* (overwork: hrs 41–45 on 5-day / 41–48 on 6-day, +20%), and *υπερωρία* (overtime, +40% legal / +120% unlawful). |
| **e-EFKA Standard Rates (`KPK 101`)** | **Employee: 13.37%**<br>**Employer: 21.79%**<br>**Combined: 35.16%** | Reflects the **1.0 pp reduction** enacted from Jan 2025 (maintained throughout 2026). Health component: 2.05% EE / 4.05% ER. Check worker's actual KPK code for supplementary/hazardous occupations. |
| **Monthly Insurable Earnings Cap (Ceiling)** | **€7,761.94 / month** *(applies separately to each of the 14 payments)* | Max monthly **EE = €1,037.77** (`7,761.94 × 13.37%`). Max monthly **ER = €1,691.33** (`7,761.94 × 21.79%`). Earnings above €7,761.94/pay are exempt from e-EFKA. |
| **Payroll Withholding Tax (`ΦΜΥ`, Art. 60 ITC)** | Annualized across 14 pays using **2026 Law 5246/2025 PIT scale** + **Art. 16 tax credit** | **No 1.5% withholding discount** (abolished from 2018). Due to AADE by the **end of the 2nd month after payment**. |
| **APD (Analytical Periodic Declaration)** | **Monthly** submission to e-EFKA | Covers all insurable earnings & KPK contributions. Note: e-EFKA occasionally issues dated extensions (e.g., July 2026 private-sector APD press release 416) — retain dated overrides. Supplementary APDs are distinct from corrections to accepted entries. |
| **ERGANI II & Digital Work Card** | **ERGANI II fully operational 16 Feb 2026** | Event-based reporting for hiring, schedule changes, leave, overtime, and termination. **Digital Work Card (*Ψηφιακή Κάρτα Εργασίας*)** mandatory across covered sectors (retail, banking, supermarkets, industry, tourism, catering, etc.) with real-time clock-in/clock-out. |
| **Sickness Benefit Workflow** | Employer confirmation on e-EFKA portal | Employer must confirm or reject employee-declared sickness absence period separately from APD/wage submissions. |

---

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

| Income Type | 2026 Tax Rate | Notes & Statutory Status |
| --- | :---: | :--- |
| **Dividends** | **5%** final WHT | Greek & foreign dividends received by resident individuals (creditable foreign WHT under DTTs). |
| **Interest** | **15%** final WHT | Bank deposits, corporate bonds (0% on Greek Treasury bills / government bonds for individuals). |
| **Listed Shares — Capital Gains** | **0%** *(if holding < 0.5%)* | Holdings **≥ 0.5%** (acquired after 1 Jan 2009) taxed at **15%** CGT. Non-listed shares: **15%** CGT. |
| **Listed Shares — Sales Transaction Duty** | **0.1%** *(1‰)* on gross sale value | Applies to sales on ATHEX / regulated markets & qualified MTFs regardless of gain/loss (shipping holding exemptions exist). |
| **Real Estate — Capital Gains Tax (Art. 41 ITC)** | **SUSPENDED (0%) through end of 2026** *(extended to **31 Dec 2027** by Law 5355/2026)* | Repeated/speculative flipping (≥3 transactions in 2 years) can be reclassified as **business income** (progressive PIT up to 44%). |
| **Rental Income (2026 — Law 5246/2025 art. 8, ITC art. 40(4))** | **€0 – €12,000:** **15%**<br>**€12,001 – €24,000:** **25%** *(NEW 2026 bracket!)*<br>**€24,001 – €36,000:** **35%**<br>**Over €36,000:** **45%** | Standard **5%** expense deduction automatically applies (maintenance/repairs) for individuals. **3-year tax exemption** for qualifying vacant / short-term-rental properties converted to long-term residential leases (Law 5246/2025). *(Short-term rentals ≥3 properties by individuals taxed as business activity + VAT.)* |
| **Crypto-Assets (2026 vs Enacted 2027)** | **2026 transition / DAC8 reporting active**;<br>**Law 5354/2026 (FEK A' 184/09.11.2026):** **10% flat CGT** (**€500 cliff**: ≤€500 exempt; **>€500 taxes the entire gain at 10%**; swaps exempt) & **15% staking/lending/DeFi interest** **from 1 Jan 2027**! | **Losses > €500 carry forward 5 years.** **Voluntary disclosure window:** **9 Nov 2026 – 9 Nov 2027** (already open; **60-day payment**; **10% gains / 15% staking**). Crypto deemed **situated abroad** for IHT/gift from **1 Jan 2027**. **DTD exemption retroactive to 1 Dec 2024.** **EU DAC8** active for 2026 CASP reporting. |

---

### 3.6 Wealth, Property, Inheritance & Gift Taxes

- **Annual Net Wealth Tax:** **None** *(replaced for real estate by **ENFIA**, see §2.4)*.
- **Parental Provisions & Lifetime Gifts (*Γονικές Παροχές & Δωρεές* — `myPROPERTY`):**
  - **Category A** (spouse/civil partner, children, grandchildren, parents): **€800,000 tax-free allowance PER DONOR, PER BENEFICIARY** (so both parents combined can gift **€1,600,000** tax-free to one child!). Excess taxed at **10% flat**.
  - **Cash gift rule:** Must be transferred **bank-to-bank** (hand-delivered cash loses the €800k exemption and pays **10% from €0**).
  - **Electronic filing:** Mandatory via AADE **`myPROPERTY`** (even when tax = €0) prior to notarial deed.
- **Inheritance Tax (*Φόρος Κληρονομιάς*):** Separate scale from lifetime gifts (gifts under the €800k regime are **NOT** aggregated back into inheritance).
  - **Category A:** **€150,000 tax-free** per heir; excess taxed progressively **1% – 10%** (1% on €150k–€300k, 5% on €300k–€600k, 10% over €600k).
  - **Category B** (siblings, grandparents, uncles/aunts, nieces/nephews, in-laws): €30,000 tax-free, progressive **5% – 20%**.
  - **Category C** (unrelated / others): €6,000 tax-free, progressive **20% – 40%**.

---

### 3.7 Inbound / Expat Regimes (Articles 5A, 5B & 5C)

| Regime | Target Audience | Tax Benefit | Duration | Key Eligibility Criteria |
| --- | --- | :--- | :---: | :--- |
| **Art. 5A (HNWI / Non-Dom Investors)** | Wealthy foreign investors shifting tax residence | **€100,000/yr flat lump-sum tax** covering **ALL foreign-sourced income** *(+€20,000/yr per added family member)*. Exempts foreign assets from Greek inheritance/gift tax. | **Up to 15 years** | Non-resident for **7 of prior 8 years**; invest **≥ €500,000** within 3 years. **New timetable (Law 5313/2026):** apply **30 Sep**, docs **31 Oct**, pay **last working day Dec**. *(Separate **5% AIFM carried interest** regime available.)* |
| **Art. 5B (Foreign Pensioners)** | Foreign retirees | **7% flat tax** on **ALL foreign-sourced income** (pensions, dividends, rental, interest abroad). | **Up to 15 years** | Non-resident for **5 of prior 6 years**; move from country with tax administrative cooperation agreement with Greece. No investment required. |
| **Art. 5C ("Brain Gain" / Expat Workers)** | Incoming employees, founders & sole proprietors | **50% exemption from income tax** on Greek-sourced employment or sole-proprietorship business income *(remaining 50% taxed at standard progressive PIT scale)*. | **7 consecutive years** *(non-extendable)* | Non-resident for **5 of prior 6 years**; relocate from EU/EEA or treaty-partner country; commit to staying ≥ **2 years**. **New-job requirement (para. 6) repealed 28 Jul 2025 (`A.1138/2026`).** No investment required. |

---

### 3.8 Enacted 2027 Legislative Changes (Laws 5354/2026 & 5355/2026 + Digital Mandates)

Do **not** apply these to 2026 tax returns; configure effective-date switches in `GrCountryFinanceHandler`:

| Effective Date | Statute / Decision | Enacted Rule |
| --- | --- | :--- |
| **9 Nov 2026 – 9 Nov 2027** | **Law 5354/2026 (FEK A' 184/09.11.2026 — Crypto Disclosure)** | **Already open** voluntary disclosure window (**60-day payment**; **10%** gains / **15%** staking; crypto DTD exemption retroactive to **1 Dec 2024**). |
| **1 Jan 2027** | **Digital Delivery Note — Phase B1** | Mandatory real-time digital tracking of loading, reloading, transit, delivery, receipt & checks in myDATA (Phase B2 CN codes: 1 Jan 2028). |
| **1 Jan 2027** | **Law 5354/2026 (Art. 42B ITC — Crypto)** | **10% flat CGT** on crypto-to-fiat/goods/capital transfers (**€500 cliff**: ≤€500 exempt, **>€500 taxes entire gain**; swaps exempt; losses >€500 carry forward **5 yrs**); **15%** staking/lending/DeFi interest; crypto deemed **situated abroad** for IHT/gift; crypto spend counts as *tekmiria*. |
| **1 Jan 2027** | **Law 5355/2026 (3-Child 0% Band & New-Build VAT)** | **3-child families:** **0% PIT on first €20,000**. New-build residential VAT (24%) suspension extended through **31 Dec 2027**. |
| **1 Jan 2027** | **Law 5355/2026 (Attica Business Duty)** | **50% reduction** in corporate Business Duty for Attica legal entities (**full abolition 1 Jan 2028**). |
| **1 Jan 2027** | **Law 5355/2026 (Accelerated Depreciation)** | Front-loaded tax depreciation for newly acquired machinery/equipment (10% yrs 1–2, 15% yrs 3–4, 25% yrs 5–6). |
| **1 Jan 2027** | **Law 5355/2026 (Profit-Based Remuneration)** | Distribution of company profits to board/managers/employees: **5% WHT up to €60,000**, **15% WHT above €60,000**. |
| **1 Jan 2027** | **Law 5355/2026 (Real Estate CGT)** | **15% real estate CGT (Art. 41)** suspension extended through **31 December 2027**. |
| **1 Feb 2027** | **AADE Decision A.1197/2026 (B2B E-Invoicing)** | **Hard cut-off** for Phase 2 businesses (parallel issuance window closes 31 Jan 2027); exclusive issuance via `ΥΠΑΗΕΣ` or *Timologio* / *myDATAapp*. |
| **1 Jul 2027** | **Law 5355/2026 (Non-EU/EEA RETT)** | Residential property RETT for **non-EU/EEA tax residents** rises from **3% (3.09% eff.)** to **15% (15.45% eff.)** for final deeds signed on/after 1 July 2027 *(EU/EEA residents stay at 3.09%)*. |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `GrCountryFinanceHandler`

| Handler Field / Config Key | Type / Structure | 2026 Value | Notes / Effective-Date Rule |
| --- | --- | --- | --- |
| `countryCode` | `string` (ISO-2) | `'GR'` | Currency `'EUR'`, decimals `2`, EU/Eurozone/SEPA `true`. |
| `vatPrefix` | `string` | `'EL'` | **Must NOT use `'GR'`.** |
| `vatIdRegex` | `RegExp` | `/^EL\d{9}$/` | Strips whitespace; normalizes uppercase; validates mod-11 check digit. |
| `afmRegex` | `RegExp` | `/^\d{9}$/` | Reject `'000000000'`. Checksum: `d[8] === (sum_{i=0..7}(d[i] * 2^(8-i)) % 11) % 10`. |
| `amkaRegex` | `RegExp` | `/^\d{11}$/` | Validate `DDMMYY` calendar date prefix + Luhn mod-10 check digit. |
| `gemiRegex` | `RegExp` | `/^\d{12}$/` | Mandatory on company legal records & published accounts. |
| `vatRates.mainland` | `{ standard, reduced, superReduced, disability }` | `{ 0.24, 0.13, 0.06, 0.04 }` | Codified VAT Code **Law 5144/2024**; verify electricity/natural gas **6% / 4%** schedule. |
| `vatRates.aegeanIsland30pct` | `{ standard, reduced, superReduced, disability }` | `{ 0.17, 0.09, 0.04, 0.03 }` | Applies to Lesvos, Kos, Samos, Chios, Leros, North Aegean, Samothraki, Dodecanese ≤20k pop. (excl. tobacco & vehicles; AADE E.2113/2025). |
| `vatExcludedTerritories` | `string[]` | `['MOUNT_ATHOS']` | Out of EU/GR VAT territory (EU VAT Dir. Art. 6). |
| `vatSmallEnterpriseThresholdEur` | `number` | `10000` | Domestic Art. 39 cap; EU cross-border SME cap `100000` (`-EX` suffix). |
| `vatReturnDueRule` | `object` | `{ form: '050', due: 'last_working_day_next_month', doubleEntry: 'monthly', singleEntryPost2025_04_01: 'monthly', singleEntry2024_01_01_to_2025_03_31: 'monthly_from_2025_07_01', singleEntryPre2024: 'quarterly' }` | Always allow explicit AADE election override (revert to quarterly after 24 mo or voluntary monthly). |
| `viesIntrastat` | `object` | `{ viesForms: ['F4', 'F5'], viesDueDay: 26, intrastatArrivalsEur: 250000, intrastatDispatchesEur: 90000 }` | Monthly filing when active/threshold crossed. |
| `citRateStandard` | `number` | `0.22` | Banks under DTA Art. 27A: `0.29`. |
| `citAdvanceRate` | `{ standard, first3Years }` | `{ standard: 0.80, first3Years: 0.50 }` | Art. 71 ITC. |
| `citLossCarryforwardYears` | `number` | `5` | No carryback; FIFO; no fiscal consolidation. |
| `citParticipationExemption` | `{ minStake, minMonths }` | `{ minStake: 0.10, minMonths: 24 }` | Arts. 48 (dividends) & 48A (capital gains); Law 5162/2024 extends to qualifying non-EU. |
| `citRdSuperDeduction` | `object` | `{ collaborative: 1.50, sme20pctIntensity: 2.00, acceleratorBonus: 0.15, maxCombined: 3.15 }` | Art. 22A ITC (Law 5162/2024). |
| `citFiling` | `object` | `{ form: 'N', opens: '03-15', due: '07-15', instalments: 8, firstInstalmentDue: '07-31', lumpSumDiscounts: { tillApr30: 0.04, tillJun15: 0.03, tillJul15: 0.02 } }` | 2026 opened Mon 16 Mar 2026. |
| `pillarTwo` | `object` | `{ revenueThresholdEur: 750_000_000, minEtr: 0.15, statute: 'Law 5100/2024' }` | IIR, UTPR, QDMTT. |
| `whtRates` | `object` | `{ dividends: 0.05, interest: 0.15, royalties: 0.20, technicalNonEu: 0.20, construction: 0.03 }` | EU Directives override to `0.00` (10%/24mo dividends; 25%/24mo interest & royalties). |
| `businessDuty2026` | `object` | `{ individuals: 0, legalEntitiesOutsideAttica: 0, islandsOfAttica: 0, legalEntitiesAtticaStd: 1000, legalEntitiesAtticaBranch: 600, attica2027Multiplier: 0.5, attica2028Abolished: true }` | Non-deductible for CIT; Law 5162/2024 + Law 5355/2026 (Regional Unit of Islands of Attica also exempt). |
| `rettRate` | `object` | `{ standard2026: 0.0309, nonEuFrom2027_07_01: 0.1545 }` | Law 5355/2026 (base 15% + 3% municipal = 15.45% eff. for residential deeds ≥ 1 Jul 2027). |
| `pitBrackets2026` | `array` (Law 5246/2025) | `[{upTo:10000, r:0.09}, {upTo:20000, r:0.20}, {upTo:30000, r:0.26}, {upTo:40000, r:0.34}, {upTo:60000, r:0.39}, {upTo:null, r:0.44}]` | Child overrides: 1ch `(18%/24%)`, 2ch `(16%/22%)`, 3ch `(9%/20%)`, 4ch `(0%/0%/18%)`, 5ch `(0%/0%/16%)`, 6ch `(0%/0%/14%)`. Youth ≤25: `0%` ≤€20k; 26–30: `9%` ≤€20k; combine w/ child by taking lower rate per band. |
| `pitArt16TaxCredit` | `object` | `{ base: [777, 900, 1120, 1340, 1580, 1780], extraChildAbove5: 220, taperThreshold: 12000, taperPer1000: 20, exemptTaperMinChildren: 5 }` | Employees, pensioners & prof. farmers (Law 5355/2026); capped at calculated tax. |
| `rentalBrackets2026` | `array` | `[{upTo:12000, r:0.15}, {upTo:24000, r:0.25}, {upTo:36000, r:0.35}, {upTo:null, r:0.45}]` | Law 5246/2025 art. 8 / ITC art. 40(4); auto 5% expense deduction. |
| `payroll2026` | `object` | `{ paymentsPerYear: 14, minMonthlySalaryFrom2026_04_01: 920.00, minDailyWageManual: 41.09, efkaKpk101Employee: 0.1337, efkaKpk101Employer: 0.2179, monthlyCapEur: 7761.94, fmy1_5pctDiscount: false, apdFrequency: 'monthly', fmyDueOffsetMonths: 2 }` | ERGANI II active 16 Feb 2026; check KPK code per employee. |
| `efkaSelfEmployed2026` | `object` | `{ special: 150.46, classes: [250.77, 300.93, 360.63, 433.47, 519.45, 675.87], dypaMonthly: 10.00 }` | Ministerial Decision Δ.15/Δ'/1865/2026 (+2.5%). |
| `cryptoTax` | `object` | `{ effective2027_01_01: true, cgtRate: 0.10, cliffExemptionEur: 500, lossCarryforwardYears: 5, cryptoToCryptoExempt: true, stakingInterestRate: 0.15, disclosureWindow: ['2026-11-09', '2027-11-09'], dtdExemptSince: '2024-12-01', situatedAbroadIhtFrom: '2027-01-01', dac8Active2026: true }` | Enacted **Law 5354/2026** (FEK A' 184/09.11.2026, Art. 42B ITC). |
| `digitalReportingDialect` | **`myDATA XML`** | `invoiceApi: 'v1.0.12'`, `deliveryNoteApi: 'v2.0.2'`, `b2gFormat: 'PEPPOL_BIS_3_GR_EN16931'`, `b2bProviderRequired: true` | Invoice/e-Books REST API **v1.0.12**; Digital Delivery Note API **v2.0.2** (`isDelivery`, `MARK` & `cancelledByMark`). Reuses `gr-mydata-invoice-reconciliation.json` & `gr-mydata-credit-links.csv`. Phase 2 B2B hard cut-off: `2027-02-01`. |

#### Required `myDATA XML` Export Dialect Mapping (Core Fields)

| Nessie Ledger Field | `myDATA` XML Element (`v2.0.2`) | Notes / Validation |
| --- | --- | --- |
| Issuer AFM | `<issuer><vatNumber>` | 9-digit AFM (`^\d{9}$`), `<country>GR</country>`, `<branch>0</branch>` (head office) |
| Counterparty VAT / AFM | `<counterpart><vatNumber>` | 9 digits for GR; strip `EL` prefix for domestic, retain ISO country code for EU/3rd countries |
| Document Type | `<invoiceHeader><invoiceType>` | e.g., `1.1` (B2B sales), `2.1` (services), `5.1` (credit note), `11.1` (retail), `9.3` (delivery note), `1.4`/`3.1`/`3.2` (movement flags) |
| Series & Sequential No. | `<invoiceHeader><series>`, `<aa>` | Mandatory sequential integrity per series |
| Net & VAT Line Amounts | `<invoiceDetails><netValue>`, `<vatCategory>`, `<vatAmount>` | `vatCategory`: `1` (24%), `2` (13%), `3` (6%), `4` (17% island), `5` (9% island), `6` (4% island), `7` (0% exempt w/ Art. ref), `8` (out of scope) |
| AADE Clearance Token | `<mark>`, `<uid>`, `<qrUrl>` | Persisted post-submission; credit/cancellation links `<correlatedInvoices>` / `cancelledByMark` |
| Delivery / Logistics | `<invoiceHeader><movePurpose>`, `<isDelivery>` | Mandatory for Phase A/B1 Digital Delivery Note |

---

### 4.2 Complete 2026 Worked Demo Scenario (`AegeanCloud IKE`)

> **Scenario assumptions (FY 2026, calendar year):**  
> - **Entity:** `AegeanCloud IKE` — Greek Private Capital Company (*ΙΚΕ*), registered in **Athens (Attica)**, double-entry **ELP** books (Law 4308/2014), **monthly** `Form 050` VAT, **myDATA API (invoices `v1.0.12` / delivery notes `v2.0.2`)** & Phase 2 **B2B e-invoicing** (FY 2023 turnover ≤ €1M, commenced via `ΥΠΑΗΕΣ` Nov 2026).  
> - **Capital:** €15,000 share capital *(note: under **Law 4072/2012 art. 100(2)**, an IKE must allocate **1/20 = 5%** of annual net profit to its legal reserve every year with **NO 1/3 capital cap**)*. Multi-member IKE; sole non-shareholder employee below; administrator's separate e-EFKA Class 1 omitted for clarity.  
> - **Employee:** 1 full-time private-sector employee, **age 35, 0 dependent children**, standard **`KPK 101`** insurance package, **gross annual salary €35,000.00 paid in 14 salaries** (**€2,500.00/pay** × 14 — well below the €7,761.94 monthly cap).  
> - **Operations:** Domestic B2B SaaS revenue **€200,000.00 net** (+ 24% VAT); VAT-bearing vendor purchases **€40,000.00 net** (+ 24% VAT); other deductible non-VAT operating expenses **€17,373.50**.

#### Step A — VAT Return Summary (`Form 050` Aggregated Annualized, 24% Mainland)

| Line Item | Net Base (€) | Rate | VAT Amount (€) |
| --- | :---: | :---: | :---: |
| Output VAT (domestic B2B SaaS sales) | €200,000.00 | 24% | **€48,000.00** |
| Less: Deductible Input VAT (vendor purchases) | €40,000.00 | 24% | **(€9,600.00)** |
| **Net VAT Payable to AADE (12 monthly returns)** | — | — | **€38,400.00** |

#### Step B — Payroll, e-EFKA & Employee PIT (2026 Law 5246/2025, 14 Salaries)

| Item | Formula / Rule | Per Payment (÷14) (€) | Annual Total (€) |
| --- | --- | :---: | :---: |
| **Gross Salary** | €35,000.00 ÷ 14 *(≤ €7,761.94 cap)* | €2,500.00 | **€35,000.00** |
| **Less: Employee e-EFKA (`KPK 101`)** | 13.37% | (€334.25) | **(€4,679.50)** |
| **Taxable Employment Income** | Gross − EE e-EFKA | €2,165.75 | **€30,320.50** |
| **Gross PIT (2026 Scale, 0 children):** | | | |
| • €0 – €10,000 @ 9% | €10,000.00 × 9% | — | €900.00 |
| • €10,001 – €20,000 @ 20% | €10,000.00 × 20% | — | €2,000.00 |
| • €20,001 – €30,000 @ 26% | €10,000.00 × 26% | — | €2,600.00 |
| • €30,001 – €30,320.50 @ 34% | €320.50 × 34% | — | €108.97 |
| **Total Gross PIT before Credit** | | — | **€5,608.97** |
| **Less: Art. 16 Tax Credit (0 children)** | $777 - \frac{30{,}320.50 - 12{,}000}{1{,}000} \times 20 = 777 - 366.41$ | — | **(€410.59)** |
| **Net Annual PIT / `ΦΜΥ` Withholding** | *(no 1.5% discount)* | **(€371.31)** | **(€5,198.38)** |
| **Employee Net Take-Home Pay** | €35,000.00 − €4,679.50 − €5,198.38 | **€1,794.44** | **€25,122.12** |
| **Employer e-EFKA (`KPK 101`)** | 21.79% | €544.75 | **€7,626.50** |
| **Total Employer Payroll Cost** | €35,000.00 + €7,626.50 | **€3,044.75** | **€42,626.50** |

*(Effective employee tax + social security wedge on gross: `€9,877.88 / €35,000 = 28.22%`. Total APD remitted to e-EFKA: `€4,679.50 + €7,626.50 = €12,306.00/yr` = `€879.00/pay`.)*

#### Step C — Corporate Income Tax (`Form N`), Advance Tax & Dividend Distribution

| Line Item | Formula / Legal Basis | Amount (€) |
| --- | --- | :---: |
| Net Revenue | Domestic SaaS | €200,000.00 |
| Less: Total Employer Payroll Cost | €35,000.00 + €7,626.50 | (€42,626.50) |
| Less: VAT-Bearing Operating Expenses | Net of input VAT | (€40,000.00) |
| Less: Other Deductible Expenses | Non-VAT opex | (€17,373.50) |
| **Taxable Corporate Profit (before CIT)** | | **€100,000.00** |
| **Corporate Income Tax (CIT)** | €100,000.00 × **22%** | **(€22,000.00)** |
| **Net Profit After Tax** | €100,000.00 − €22,000.00 | **€78,000.00** |
| *(Memo: 80% Advance Tax Prepayment)* | €22,000.00 × **80%** *(credits prior year's advance; if first full-rate year w/ €0 prior adv, Form N cash = €39,600)* | *€17,600.00* |
| *(Memo: 2026 Attica Corporate Business Duty)* | Non-deductible for CIT *(drops 50% in 2027, €0 in 2028)* | *€1,000.00* |
| **Mandatory Legal Reserve Distribution (Law 4072/2012 art. 100(2) — 5% every year, NO 1/3 cap):** | | |
| • Transfer to Legal Reserve (`1/20 = 5%` of net profit) | €78,000.00 × 5% | (€3,900.00) |
| • Gross Distributable Dividend | €78,000.00 − €3,900.00 | €74,100.00 |
| • Less: Dividend WHT (**5%**, final tax) | €74,100.00 × 5% | (€3,705.00) |
| • **Net Cash Dividend to Shareholder** | €74,100.00 − €3,705.00 | **€70,395.00** |
| • **Combined Corporate + Dividend Tax** | €22,000.00 + €3,705.00 (**25.71% of PBT**) | **€25,705.00** |

*(Total lawful statutory cash remitted to Greek state in FY 2026, excl. prior-year advance credit: **€38,400.00** net VAT + **€12,306.00** e-EFKA APD + **€5,198.38** payroll `ΦΜΥ` + **€22,000.00** CIT + **€3,705.00** dividend WHT + **€1,000.00** Attica Business Duty = **`€82,609.38`**.)*

---

## 5. Official Sources & Verification Log

**Verification date:** **20 December 2026**  
All figures cross-checked against existing Nessie skills (`docs/platform-skills/finance-accounting-gr/SKILL.md` and `employment.md`, reviewed 7 December 2026) and official Greek/EU/Big-4 publications:

- **AADE / IAPR (Main Portal & Guides):** [aade.gr/en](https://www.aade.gr/en)
- **AADE Accounting Books & Retention (Law 4308/2014):** [aade.gr/en/.../keeping-accounting-books](https://www.aade.gr/en/services-information/useful-guides/commencement-business-activity/keeping-accounting-books)
- **AADE VAT & VIES Returns (`Form 050`, `F4/F5`):** [aade.gr/en/vat-vies-returns](https://www.aade.gr/en/vat-vies-returns)
- **AADE Decision A.1049/2025 (Monthly VAT for New Single-Entry Businesses):** [aade.gr/.../a1049_2025fek.pdf](https://aade.gr/sites/default/files/2025-04/a1049_2025fek.pdf)
- **AADE Mandatory E-Invoicing & Digital Goods Movement FAQ:** [aade.gr/en/mandatory-electronic-invoicing-digital-goods-movement-documents-frequently-asked-questions-answers](https://www.aade.gr/en/mandatory-electronic-invoicing-digital-goods-movement-documents-frequently-asked-questions-answers)
- **AADE myDATA API Documentation (Invoices `v1.0.12` / Delivery Notes `v2.0.2`):** [aade.gr/.../ENG_myDATA API Documentation](https://aade.gr/sites/default/files/2024-10/ENG_myDATA%20API%20Documentation%20v1.0.9_official_erp.pdf) *(check `aade.gr/mydata` developer hub for invoice API `v1.0.12` and delivery-note XSD `v2.0.2`)*
- **AADE Withholding Tax Returns (`ΦΜΥ`, WHT):** [aade.gr/en/.../submission-withholding-tax-returns](https://aade.gr/en/services-information/useful-guides/commencement-business-activity/submission-withholding-tax-returns)
- **Ministry of Economy & Finance — Income Tax Guide (2026 Brackets & Law 5246/2025):** [minfin.gov.gr/en/tax-policy/tax-guide/income-taxation](https://minfin.gov.gr/en/tax-policy/tax-guide/income-taxation/)
- **Ministry of Labour — ERGANI II Full Launch (16 Feb 2026):** [ypergasias.gov.gr — ERGANI II](https://ypergasias.gov.gr/se-pliri-leitourgia-to-neo-ps-ergani-ii-i-agora-ergasias-pernaei-sti-nea-psifiaki-epochi/)
- **Ministry of Labour — €920 Minimum Wage (1 Apr 2026):** [ypergasias.gov.gr — Minimum Wage](https://ypergasias.gov.gr/se-ischy-apo-simera-o-neos-katotatos-misthos-ofelei-15-ekatommyrio-polites/)
- **e-EFKA APD Calendar, Corrections & 2026 Extensions:** [e-efka.gov.gr — APD](https://www.e-efka.gov.gr/el/sychnes-eroteseis/asphalisi-eisphores/ergodotes/apd/koinon-epicheireseon-oikodomotechnikon-ergon) · [July 2026 Press Release 416](https://www.e-efka.gov.gr/el/deltia-typoy/deltio-typoy-416) *(plus Ministerial Decision Δ.15/Δ'/1865/2026, ΦΕΚ Β' 318/29.01.2026 & Circular 6/2026 for 2026 self-employed classes)*
- **ELSTAT — 2026 Intrastat Thresholds (€250k Arrivals / €90k Dispatches):** [statistics.gr](https://www.statistics.gr/en/)
- **GEMI (General Commercial Registry):** [businessportal.gr](https://www.businessportal.gr)
- **Key Enacted Statutes Cited:** Law 4172/2013 (ITC) · Law 4308/2014 (ELP Accounting Standards) · Law 4072/2012 (IKE) · Law 4548/2018 (AE) · Law 5045/2023 (Art. 16 Tax Credit) · Law 5073/2023 (Presumptive Income) · Law 5100/2024 (Pillar Two) · Law 5135/2024 (Digital Transaction Duty) · Law 5144/2024 (Codified VAT Code, ΦΕΚ Α' 162/11-10-2024) · Law 5162/2024 (R&D, Participation Exemption, Individual Business Duty Abolition, Form N Unified Window) · Law 5164/2024 (EU 2023/2775 Size Thresholds & CSRD) · Law 5246/2025 (2026 PIT, Youth, Family & Rental Reform) · Law 5354/2026 (Nov 2026 — Crypto Tax Framework, Art. 42B ITC, eff. 1 Jan 2027) · Law 5355/2026 (Nov 2026 — Attica Business Duty Phase-Out, Real Estate CGT Suspension to 31 Dec 2027, Non-EU RETT 15% from 1 Jul 2027, Accelerated Depreciation & Profit-Based Remuneration).
- **Secondary Cross-Checks:** PwC Worldwide Tax Summaries (Greece — Corporate & Individual), KPMG / EY / Deloitte Tax@Hand alerts (Law 5246/2025, Law 5313/2026, E.2113/2025, A.1044/2026, A.1138/2026, A.1197/2026, Laws 5354 & 5355/2026), EURES Greece, Labour Inspectorate (`hli.gov.gr`).

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied independent Grok 4.7 review corrections and additions (all changed arithmetic verified in Python):
- **Rental brackets (Law 5246/2025 art. 8, ITC art. 40(4)):** Top bracket split corrected to **`35% €24k–€36k` / `45% > €36k`** (not €35k).
- **Crypto (Law 5354/2026, FEK A' 184/09.11.2026):** Staking/lending/DeFi = **15%** interest (not 10%); **€500 is a cliff** (>€500 taxes entire gain at 10%); losses >€500 carry forward **5 years**; voluntary disclosure window **9 Nov 2026 – 9 Nov 2027** (already open, 60-day payment, 10% gains / 15% staking); crypto situated abroad for IHT/gift from **1 Jan 2027**; DTD exemption retroactive to **1 Dec 2024**.
- **PIT & IKE reserve:** Added **5 children (16%) / 6 children (14%)** on €20k–€30k and lower-rate-per-band combination rule (e.g. age 26–30 + 4ch = 0%/0%/18%). Fixed **IKE legal reserve** (`Law 4072/2012 art. 100(2)`): mandatory **5%/yr with NO 1/3 cap**; removed unlawful Scenario 1 skip so demo WHT = **€3,705.00**, combined tax = **€25,705.00 (25.71%)**, and state-cash total = **€82,609.38**.
- **Presumptive income & Art. 5C:** Corrected arts. 28A–28Γ ramp (yrs 1–3 exempt, yr 4 `€4,293.33`, yr 5 `€8,586.67`, yr 6 `€12,880`, yrs 7–9 `€14,168`, yrs 10–12 `€15,584.80`, yr 13+ `€17,143.28`, €50k cap; Law 5355/2026 arts. 8–9 switch off add-ons for compliant art. 28A(2A) taxpayers). Noted Art. 5C new-job requirement repealed **28 Jul 2025** (`A.1138/2026`).
- **Additions:** 4th VAT rate **4% mainland / 3% island** (disability barrier removal) & electricity/natural gas **6%/4%** check; professional farmers **0% first €20k + Art. 16** (Law 5355/2026); 2027 **3-child 0% first €20k** & new-build VAT suspension through **31 Dec 2027**; new sole traders first 3 yrs ≤€10k at **4.5%**; Art. 15(7) **30% e-payment deduction** (cap €5k, through 2027); Art. 5A new timetable (Law 5313/2026: apply **30 Sep**, docs **31 Oct**, pay last working day **Dec**) & **5% AIFM carried interest**; **Regional Unit of Islands of Attica** business-duty exemption; myDATA **v1.0.12** invoice API vs **v2.0.2** delivery-note API; manual daily wage **€41.09**.
