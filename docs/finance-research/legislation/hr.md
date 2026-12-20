# Croatia (HR) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification date:** 2026-12-20  
> **Scope:** Authoritative 2026 tax, accounting, payroll, reporting, and e-invoicing legislation for Croatia (`HR`), plus key **enacted 2027** transitions taking effect on 2027-01-01.  
> **Cross-checked against:** [`docs/platform-skills/finance-accounting-hr/SKILL.md`](../../platform-skills/finance-accounting-hr/SKILL.md) and [`docs/platform-skills/finance-accounting-hr/employment.md`](../../platform-skills/finance-accounting-hr/employment.md).

---

## 0. Key 2025–2026 Legislative Updates & Enacted 2027 Transitions

Several major statutes enacted in 2024–2025 fundamentally reshaped Croatia's 2026 tax and compliance baseline (particularly **Fiskalizacija 2.0** and the **NN 151/2025** VAT overhaul). Implementers must reflect these exact rules — several older guides still quote pre-2025/2026 figures (`€40,000` VAT threshold, `20th`-of-month PDV filing, `€560` personal allowance, `€970` minimum wage, or employer under-30 health exemption):

| Statute (`Narodne novine`) | Effective | Material Impact |
| --- | --- | --- |
| **Global Minimum Corporate Income Tax Act** (`NN 155/2023`) | 2024-01-01 | Implements EU Pillar Two Directive (`2022/2523`): **15%** effective minimum tax (QDMTT + IIR) for MNE/domestic groups with **>= €750M** consolidated revenue in 2 of the preceding 4 fiscal years. |
| **Accounting Act** (`NN 85/2024`, amended `NN 145/2024`, `NN 151/2025`, `NN 59/2026`) | 2024-07-31 / 2026-01-01 | Transposes EU Delegated Directive `2023/2775` (inflation-adjusted size thresholds) and CSRD sustainability reporting. The 2025 amendment aligns retention rules with the 6-year **fiscalised eRačun** exception under the Fiscalisation Act. |
| **VAT Act Amendment** (`NN 152/2024`) | 2025-01-01 | Raises small-business **PDV registration threshold** from `€40,000` to **`€60,000`**; transposes EU SME VAT Scheme (`2020/285`, `€100,000` EU-wide cap); clarifies place-of-supply rules for virtual events. |
| **PIT Act Amendment** (`NN 152/2024`) | 2025-01-01 | Raises basic personal allowance (`osobni odbitak`) from `€560` to **`€600/mo` (`€7,200/yr`)**; raises higher-bracket threshold from `€50,400` to **`€60,000/yr` (`€5,000/mo`)**; lowers municipal PIT rate caps (e.g. Zagreb max `23% / 33%`, down from `23.6% / 35.4%`); introduces **5-year 100% PIT exemption on employment income for Croatian diaspora returnees**; introduces Tourism Index Categories I–IV per-bed rental tax bands (`€20–€300/bed`). |
| **Local Taxes Act Amendment** (`NN 152/2024`) | 2025-01-01 | Replaces the optional holiday-home tax with mandatory nationwide **Property Tax (`porez na nekretnine`)** of **`€0.60–€8.00/m²`** annually on vacant, occasional-use, or short-term-rental residential units. |
| **Contributions Act Amendment** (`NN 152/2024`) | 2025-01-01 | **Abolishes** the 5-year **16.5%** employer health contribution exemption for hiring workers under 30 and the legacy 1-year "first employment" exemption for *new* contracts signed on/after 2025-01-01 (transitional protection only for pre-2025 contracts). |
| **Fiscalisation Act — Fiskalizacija 2.0** (`NN 89/2025`) | **2026-01-01** *(Phase 1)* / **2027-01-01** *(Phase 2)* | Launches mandatory **B2B structured e-invoicing (`eRačun`, EN 16931 / UBL 2.1 / HR-CIUS + KPD 2025 codes)** and real-time fiscalisation/reporting via authorised information intermediaries (`informacijski posrednici`). Phase 1 (2026-01-01): **VAT-registered entities** issue & receive; non-VAT taxpayers receive only. Phase 2 (**2027-01-01**): non-VAT income/profit taxpayers and public bodies must also **issue** and fiscalise eRačuni. |
| **VAT Act Amendment** (`NN 151/2025`) & **VAT Reg.** (`NN 11/2026`) | **2026-01-01** | Moves **PDV, PDV-S, and ZP filing deadline** from the **20th** to the **last calendar day of the following month** (aligning filing with payment); **abolishes** statutory `I-RA`, `U-RA`, and `PPO` books/attachments (replaced by Fiskalizacija 2.0 / `eIzvještavanje`); removes written recipient consent requirement for B2B e-invoicing. *(Final return under old 20th deadline was December 2025, due 2026-01-20.)* |
| **Minimum Wage Decree 2026** (`NN 132/2025`) | **2026-01-01** | Sets 2026 statutory gross minimum wage (`minimalna plaća`) at **`€1,050.00/month`** (up from `€970.00` in 2025) for full-time 40 hr/week work. |
| **City of Zagreb PIT Decision** (`NN 28/2025`) | 2025 / **2026** | Sets Zagreb PIT rates at the statutory ceiling for the capital: **`23%`** (lower) and **`33%`** (higher). |
| **2026 Social Contribution Bases** (`NN` Ministry Order) | **2026-01-01** | Prescribed 2026 average gross monthly wage benchmark: **`€1,993.00`** → general monthly floor `0.38×` = **`€757.34`** · management-board floor `0.65×` = **`€1,295.45`** · *paušalni obrt* base `0.4×` = **`€797.20/mo`** (`€290.98/mo` contributions) · pension ceiling `6×` = **`€11,958.00/mo`** (`€143,496.00/yr`). |
| **EU DAC8 Directive** | **2026-01-01** | Expands automatic exchange of tax information to crypto-asset service providers (CASPs). |
| **Excess-Margin CIT & 2027 Tax Package** (`NN 142/2026`, pub. 9 Dec 2026) | **2026-12-17** *(CIT)* / **2027-01-01** | Enacts **50% Excess-Margin CIT** for FY starting in 2026 (medium/large, >50% domestic supplies); Art. 31(13) EU/EEA voluntary pension/life insurer dividend WHT exemption; **2027 rules**: pensioner relief 50%→100%, *paušal* Bands 6–7 expense cuts, VAT small-gift cap €22→€100. |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `HR` / `HRV` |
| **Official Name** | Republic of Croatia (*Republika Hrvatska*) |
| **Primary Currency** | `EUR` (Euro, `€`, ISO 4217 numeric `978`, 2 decimals — adopted **2023-01-01**, replacing HRK at fixed conversion `1 EUR = 7.53450 HRK`) |
| **Fiscal / Calendar Year** | Calendar year (`01-01` to `12-31`) by default. Companies may adopt a different 12-month accounting/tax period with prior Porezna uprava approval (cannot change more than once every 3 years). Personal taxation is strictly calendar year. |
| **Tax Authority** | **Porezna uprava** (*Tax Administration*, Ministry of Finance) — <https://www.porezna-uprava.hr> · Fiskalizacija portal: <https://porezna.gov.hr/fiskalizacija> · e-Filing: **ePorezna** (<https://e-porezna.porezna-uprava.hr>) |
| **Financial Agency & Registry** | **FINA** (*Financijska agencija*) — <https://www.fina.hr> (operates Register of Annual Financial Statements `RGFI`, B2G eRačun hub, payment clearing, and digital certificates) |
| **Pension Insurance Institute** | **HZMO** (*Hrvatski zavod za mirovinsko osiguranje*) — <https://www.mirovinsko.hr> (compulsory Pillar I & registration/de-registration deadlines) · Second pillar registry: **REGOS** (<https://www.regos.hr>) |
| **Health Insurance Fund** | **HZZO** (*Hrvatski zavod za zdravstveno osiguranje*) — <https://hzzo.hr> (compulsory health insurance & sick-leave wage replacement) |
| **Court / Business Register** | **Sudski registar** (*Ministry of Justice, Public Administration and Digital Transformation*) — <https://sudreg.pravosudje.hr> · Open Data API: <https://sudreg-data.gov.hr> · Crafts Register (*Obrtni registar*): <https://pretrazivac-obrta.gov.hr> |
| **Statistics / Intrastat / KPD** | **Državni zavod za statistiku** (`DZS`, *Croatian Bureau of Statistics*) — <https://dzs.gov.hr> (publishes KPD 2025 & Intrastat thresholds) · Customs (*Carinska uprava*): <https://carina.gov.hr> |
| **FX Authority** | **Hrvatska narodna banka** (`HNB`) — <https://www.hnb.hr> (publishes **ECB** reference exchange rates since Eurozone entry) |

### Statutory Identifiers & Validation Regexes

| Identifier | Croatian Name | Format / Checksum | Validation Regex |
| --- | --- | --- | --- |
| **Personal / Tax ID** | `OIB` (*Osobni identifikacijski broj*) | Exactly **11 digits**. Universal tax/identity key for both natural persons and legal entities. 11th digit is an **ISO 7064, Mod 11, 10** check digit over the first 10 digits. Never encodes birth date, gender, or entity type. | `^\d{11}$` (+ ISO 7064 Mod 11,10) |
| **EU VAT ID** | `PDV ID` (*PDV identifikacijski broj*) | Prefix `HR` + exact 11-digit `OIB`. Used for intra-EU transactions and VIES verification (may differ from domestic PDV registration status if entity holds a VIES-only ID for cross-border services below `€60,000`). | `^HR\d{11}$` (+ OIB ISO 7064 Mod 11,10) |
| **Court Register No.** | `MBS` (*Matični broj subjekta*) | **9 digits** assigned by the competent Commercial Court (*Trgovački sud*): digits 1–2 = court code (`01`–`11`, e.g., `08` = Zagreb), digits 3–8 = sequential entry (`000001`+), digit 9 = **ISO 7064, Mod 11, 10** check digit. *(Historical 8-digit displays omit the leading `0`.)* | `^\d{9}$` (+ ISO 7064 Mod 11,10) |
| **Craft Reg. No.** | `MBO` (*Matični broj obrta*) | **9 digits** uniquely identifying sole-proprietor crafts (*obrt*) in *Obrtni registar*. | `^\d{9}$` |
| **Statistical Entity No.** | `MB` (*Matični broj poslovnog subjekta*, DZS) | **7–8 digits** (legacy DZS statistical code, often shown in legacy forms alongside OIB). | `^\d{7,8}$` |
| **Bank Account** | `IBAN` | 21 characters: `HR` + 2 check digits (ISO 7064 Mod 97-10) + 7-digit bank code + 10-digit account number. | `^HR\d{19}$` |
| **Product Code (Fisk. 2.0)** | `KPD 2025` (*Klasifikacija proizvoda po djelatnostima*) | 6-digit CPA 2.2-aligned classification formatted `XX.XX.XX` — **mandatory on every B2B `eRačun` line item** under Fiskalizacija 2.0. | `^\d{2}\.\d{2}\.\d{2}$` |
| **Municipal Code** | `Šifra grada/općine` | 5-digit JLS locality code (e.g., `01333` for City of Zagreb) used in `JOPPD` XML (`oznakaOpcineRada` / residence code). | `^\d{5}$` |

#### OIB & MBS Checksum Algorithm — ISO 7064, Mod 11, 10

The identical algorithm validates both **OIB** (10 payload digits → 11th check digit) and **MBS** (8 payload digits → 9th check digit):

```ts
export function isValidIso7064Mod1110(digits: string, expectedLength: number): boolean {
  if (!new RegExp(`^\\d{${expectedLength}}$`).test(digits)) return false;
  let acc = 10;
  for (let i = 0; i < expectedLength - 1; i++) {
    acc = (acc + Number(digits[i])) % 10;
    if (acc === 0) acc = 10;
    acc = (acc * 2) % 11;
  }
  const check = (11 - acc) === 10 ? 0 : (11 - acc);
  return check === Number(digits[expectedLength - 1]);
}
// Examples (synthetic check-digit-valid test vectors):
// isValidIso7064Mod1110("12345678903", 11) === true   (OIB)
// isValidIso7064Mod1110("080123453", 9)    === true   (MBS, court 08 = Zagreb)
```

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (`Porez na dobit` — CIT)

Governed by the Profit Tax Act (*Zakon o porezu na dobit*):

| Parameter | 2026 Rule / Rate |
| --- | --- |
| **Small-Entity Rate (`10%`)** | Annual **revenue `<= €1,000,000.00`** (total revenue earned during the tax period; note: some English summaries write `< €1,000,000`, statutory phrasing is `do 1.000.000,00 eura`). |
| **Standard Rate (`18%`)** | Annual **revenue `> €1,000,000.00`**. |
| **Tax Base** | Accounting profit/loss adjusted per statutory add-backs and deductions (e.g., 50% non-deductible representation/entertainment, 50% non-deductible personal car expenses unless grossed-up as benefit-in-kind, non-deductible fines, provisions, excessive write-offs). |
| **Cash-Basis Option** | Eligible small taxpayers with prior-year revenue **`<= €1,000,000`** may elect cash-basis CIT determination (`Form PD-NN`) instead of accrual basis. |
| **Tax Loss Carryforward** | **5 consecutive tax years**, FIFO (oldest losses first). **No carryback.** May be forfeited upon significant ownership change combined with major change in business activity or prior inactivity. |
| **Participation Exemption (Dividends Received)** | **Inbound:** Dividends and profit shares received by a Croatian corporate taxpayer from resident or qualifying non-resident subsidiaries are **exempt** from CIT (domestic dividend exclusion, no minimum holding period). **Outbound WHT exemption:** EU Parent-Subsidiary Directive (`>= 10%` holding, **24 uninterrupted months** — see § 2.3). |
| **ATAD Interest Limitation** | Exceeding borrowing costs deductible up to the **higher of `30%` of tax EBITDA or `€3,000,000`**. Excess carries forward for **3 years**. Runs concurrently with **4:1 debt-to-equity thin capitalisation** rules on loans from foreign shareholders holding `>= 25%`. |
| **R&D Super-Deduction** (`Zakon o državnoj potpori za IR projekte`) | Additional deduction above 100% actual eligible cost (requires prior state-aid approval/tracking): **Fundamental research `+400%`**, **Industrial research `+300%`**, **Feasibility studies `+300%`**, **Experimental development `+250%`**. |
| **Investment Promotion Act** (`Zakon o poticanju ulaganja`) | Up to 10-year CIT rate reduction (**50% / 75% / 100%**) for pre-approved initial investments (must apply **before** starting project): e.g., **micro-enterprises** from `€50,000` + 3 new jobs (50% for up to 5 yrs); **standard projects** from `€150,000` + 5 new jobs (50%) up to **`> €3,000,000` + 15 new jobs (100%)**; **manufacturing modernisation/automation** from `€500,000` without mandatory new jobs. |
| **Global Minimum Tax (Pillar Two)** | `NN 155/2023` — **15%** effective minimum tax (**QDMTT + IIR**) for MNE/large domestic groups with consolidated revenues **`>= €750M`** in at least 2 of the preceding 4 fiscal years. |
| **50% Excess-Margin CIT** (`NN 142/2026`, eff. **2026-12-17**) | Applies for **FY starting in 2026** to **medium & large taxpayers** with **`> 50%` domestic supplies** whose 2026 margin exceeds their **2023–2025 average margin by `> 15%`**. Taxed at **50%**; excess base is **deducted from the ordinary CIT base** (Art. 28(8)) to prevent double taxation. |
| **Annual Return & Deadline** | **`Form PD`** (accrual) or **`Form PD-NN`** (cash basis) filed electronically via **ePorezna** by **30 April** of the following year (or last day of the 4th month after a non-calendar FYE). Final balance payment due by the same deadline; monthly CIT **advance payments** based on prior-year tax liability. |
| **Supporting Annexes** | `PD-IPO` (related-party loans/transactions), `TP` / transfer pricing documentation (contemporaneous Master/Local File for qualifying controlled transactions), `PD-KID` (controlled foreign company / CFC if applicable), `IR` / `IN` (R&D/investment schedules). |

### 2.2 Value Added Tax (`PDV` — *Porez na dodanu vrijednost*)

Governed by the VAT Act (*Zakon o porezu na dodanu vrijednost*, amended `NN 152/2024` and **`NN 151/2025`**) and VAT Regulation (`NN 11/2026`):

| Rate | Scope |
| --- | --- |
| **25% (Standard)** | General supply of goods and services, software/SaaS, consulting, alcoholic/sweetened drinks, commercial real estate (where VAT option applies), first supply of new buildings. |
| **13% (Reduced)** | Hotel/tourist accommodation; food preparation & catering services (restaurant meals; excludes alcohol and most soft drinks); electricity supply; public water supply (excl. bottled); newspapers/magazines under media statute; child car seats; select cultural event tickets; municipal waste collection. |
| **5% (Super-Reduced)** | Basic foodstuffs (bread, milk, fresh meat, fish, fruits, vegetables, eggs); books, textbooks & scientific journals; prescription and approved medicines; cinema tickets & certain public cultural/sporting events; medical implants/aids; **temporarily extended energy rate** on natural gas, district heating, firewood, wood pellets & briquettes *(extended through 2027-03-31)*. |
| **0% (Exempt with Credit)** | Intra-EU supplies of goods, exports outside the EU, international transport, and supply/installation of **solar panels on residential/public buildings** (0% rate). |
| **Exempt (No Credit)** | Financial/insurance services, healthcare, education, residential long-term rental, resale of real estate (subject to 3% RETT unless VAT option exercised). |

#### Registration, Thresholds, Reporting & 2026 Deadlines

| Rule | 2026 Specification |
| --- | --- |
| **Domestic Registration Threshold** | **`€60,000`** annual domestic taxable turnover (`NN 152/2024`). At exactly `€60,000.00`, taxpayer stays **exempt**; registers from the **day after exceeding** `€60,000` (file **`P-PDV`** within **8 days**). Voluntary registration binds for **3 calendar years**. *(Small-gift VAT threshold rises **`€22 → €100`** on **2027-01-01**, `NN 142/2026`.)* |
| **EU SME Cross-Border Scheme** | Live since **2025-01-01** (`NN 152/2024`, transposing Directive `2020/285`): EU-established small businesses may apply exemption in Croatia (and Croatian SMEs in other EU states) if **EU-wide annual turnover `<= €100,000`** and local member-state threshold is not exceeded. |
| **Filing Period** | **Monthly** by default. **Quarterly** available if prior-year supplies (incl. VAT) were **`< €110,000`** (statutory threshold in `NN 114/2023`, check exact prior-year flag) and taxpayer does **not** perform disqualifying intra-EU transactions (e.g. intra-EU supply of goods/services triggers monthly filing). |
| **Filing & Payment Deadline (CHANGED 2026!)** | From **2026-01-01** (`NN 151/2025`), **`PDV` return, `PDV-S` (intra-EU acquisitions/received services), and `ZP` (EC Sales List / intra-EU supplies)** are ALL due by the **last calendar day of the following month** — aligned with the **VAT payment deadline**. *(Previous 20th-of-month filing rule ended with Dec 2025 return due 2026-01-20! Contrast with Fiskalizacija 2.0 `eIzvještavanje`, which IS due by the **20th** — see § 2.6.)* |
| **Abolished Books/Forms (2026)** | **`NN 151/2025` abolished** prescribed `I-RA` (sales book), `U-RA` (purchase book / separate U-RA submission), and `PPO` (domestic reverse-charge report), as transaction data now flows directly via Fiskalizacija 2.0. Preserve invoice-level records internally to substantiate PDV lines! |
| **Cash Accounting Scheme (`PDV po naplaćenim naknadama`)** | Available to taxpayers whose prior-year taxable supplies did **not exceed `€2,000,000`** (excl. VAT). Output and input VAT triggered on linked cash payment dates. |
| **Intrastat 2026 Thresholds** | Set by DZS: **Arrivals `€450,000`** · **Dispatches `€300,000`** (calendar-year cumulative per flow direction; monthly Intrastat declaration due 15th of following month once crossed). |
| **FX Conversion Rule** | Official **ECB reference exchange rate** (published by **HNB**) on the tax-point date (or prior published business day). Keep foreign amount, currency, and dated rate evidence. |

### 2.3 Withholding Tax (`Porez po odbitku` — WHT)

Applies to payments by Croatian resident entities to **non-resident legal entities** (subject to DTT relief and EU Directives):

| Income Type | Domestic Rate | EU Directive / Key Relief |
| --- | --- | --- |
| **Dividends & Profit Shares** | **10%** | **0%** under EU Parent-Subsidiary Directive (`>= 10%` holding, **24 months** uninterrupted, incl. EEA/Switzerland equivalents), and **0%** for **EU/EEA voluntary pension funds & life insurers** (`NN 142/2026`, Art. 31(13)). |
| **Interest** | **15%** | **0%** under EU Interest & Royalties Directive (`>= 25%` holding, **24 months** uninterrupted); exemptions for commercial/commodity loans and certain government/public bonds. |
| **Royalties / IP Rights** | **15%** | **0%** under EU Interest & Royalties Directive (same `25% / 24 mo` conditions). |
| **Market Research, Tax & Business Consulting, Audit Services** | **15%** | Often reduced to **0%** under active DTTs (business profits article) with valid residence certificate (Form *Zahtjev*). |
| **EU List of Non-Cooperative Jurisdictions** | **25%** | Penalty rate across ALL WHT categories (dividends, interest, royalties, listed consulting/audit/market-research services, plus certain other services) unless overridden by an active DTT. |

*Reporting:* WHT is withheld upon payment/crediting and reported electronically via **`PD-IPO` / WHT notification (`Obrazac o isplaćenim...` / `JOPPD` only for natural persons; legal-entity WHT is reported directly in ePorezna payment codes + annual PD reconciliation)**. Note: dividends paid to **Croatian resident individuals** fall under PIT final withholding (**12%** — see § 3.5), not corporate WHT.

### 2.4 Local, Property & Transaction Taxes

| Tax | 2026 Rate / Rule | Notes |
| --- | --- | --- |
| **Real Estate Transfer Tax (`Porez na promet nekretnina` — RETT)** | **3%** of market value (paid by **buyer**) | Applies to resale/non-VAT real estate transfers. First-time supply of **new buildings** by VAT-registered developers attracts **25% PDV** instead of 3% RETT. Exemptions for certain family/corporate reorganisations. |
| **Property Tax (`Porez na nekretnine`)** *(NEW 2025/2026)* | **`€0.60 – €8.00 / m²` usable area per year** *(default **`€0.60/m²`** if municipality sets no decision)* | Enacted by **`NN 152/2024`** (effective 2025-01-01), replacing the former holiday-home tax (*porez na kuće za odmor*). Mandatory nationwide tax set locally by each city/municipality. **Applies to** vacant residential units, occasional-use/holiday homes, and **short-term tourist rentals**. **Exempt:** primary permanent residences and properties rented **long-term for `>= 10 months/year`** under registered lease. |
| **Municipal Utility Fee (`Komunalna naknada`)** | Local coefficient per m² | Separate municipal charge applicable to residential and commercial premises. |
| **Chamber / Tourist Fees** | Varies by entity tier | Small HGK (Chamber of Economy) / HOK (Chamber of Trades) / tourist board (`članarina TZ`) contributions depending on entity type/revenue. |

### 2.5 Statutory Accounting, Size Thresholds, Audit & Retention

Governed by the **Accounting Act (`Zakon o računovodstvu`, `NN 85/2024`, amended `NN 145/2024`, `NN 151/2025`, `NN 59/2026`)** and FINA Register rules (`NN 70/2026`). Standards: **HSFI** (Croatian Financial Reporting Standards, for micro/small/medium entities) or **IFRS** (mandatory for large entities and Public Interest Entities / PIEs; optional for others).

#### Entity Size Categories (EU Delegated Directive `2023/2775` — exceed `>= 2 of 3` for 2 consecutive FYs)

| Category | Balance Sheet Total (Assets) | Net Turnover | Avg. Employees | Accounting Standard |
| --- | --- | --- | --- | --- |
| **Micro (`Mikro`)** | `<= €450,000` | `<= €900,000` | `<= 10` | HSFI (simplified) |
| **Small (`Mali`)** | `<= €5,000,000` | `<= €10,000,000` | `<= 50` | HSFI |
| **Medium (`Srednji`)** | `<= €25,000,000` | `<= €50,000,000` | `<= 250` | HSFI |
| **Large (`Veliki`)** | `> €25,000,000` | `> €50,000,000` | `> 250` | **IFRS** (+ CSRD where in scope) |

#### Mandatory Statutory Audit Thresholds (Article 20)

- **Always audited:** Large entities, Medium entities, and Public Interest Entities (banks, insurers, EU-listed issuers).
- **Small entities / `d.d.` / `d.o.o.` audited** if exceeding **`>= 2 of 3`** criteria in the **preceding** business year:
  - Total Assets **`> €2,500,000`**
  - Net Turnover **`> €5,000,000`**
  - Average Employees **`> 25`**
- **Governance:** Initial statutory audit appointment must span a **minimum of 2 years**. Auditors also provide assurance on CSRD sustainability reports where applicable.

#### FINA `GFI-POD` Filing Deadlines & Statutory Retention

| Deliverable / Record Class | Deadline / Minimum Retention |
| --- | --- |
| **`GFI-POD` Statistical Filing (FINA)** | **30 April** of the following year (4 months after FYE). |
| **`GFI-POD` Public Disclosure (FINA RGFI)** | **30 June** of the following year (**6 months** after FYE) — includes Balance Sheet, P&L, Notes, Management Report, Audit Report (if audited), Sustainability Report (if CSRD), and Decision on Profit Allocation. Consolidated statements: **9 months** after FYE (30 September). |
| **Annual Financial Statements & Payroll Lists (`isplatne liste`)** | **Permanent** (financial statements, audit reports, payroll ledgers/calculation sheets used for pension records). |
| **General Ledger (`glavna knjiga`), Journal (`dnevnik`) & Ordinary Vouchers** | **11 years** from the end of the business year to which they relate (Accounting Act Art. 7–14). |
| **Fiscalised `eRačuni` (Fiskalizacija 2.0 Exception!)** | **6 years** from the end of the year of issue in **original structured XML format** (`NN 89/2025` Art. 35, recognised by `NN 151/2025` Accounting Act amendment). *Keep separate retention classes where ledgers/tax rules require 11 years.* |
| **Employee Working-Time Records (`evidencija radnog vremena`)** | **6 years** from the end of the year they arose (`NN 55/2024`), longer if subject to known dispute. |

### 2.6 E-Invoicing & Fiscalisation (`Fiskalizacija 1.0` & `Fiskalizacija 2.0`)

Governed by the **Fiscalisation Act (`NN 89/2025`)** — live **1 January 2026**. Croatia operates a **hybrid CTC model** combining decentralised invoice exchange with real-time reporting to Porezna uprava:

| Stream | Scope & Rollout | Technical Protocol & Deadlines |
| --- | --- | --- |
| **Fiskalizacija 1.0 (B2C / Cash & Card)** | All retail/consumer transactions (cash, card, PayPal, and non-eRačun B2C). | Real-time XML message to Porezna uprava returning **`JIR`** (*Jedinstveni identifikator računa*); issuer signs **`ZKI`** (*Zaštitni kod izdavatelja*) hash; receipt MUST print a **QR code** linking to Porezna verification app. |
| **Fiskalizacija 2.0 — Phase 1 (2026-01-01)** | **All Croatian VAT-registered businesses** for domestic B2B transactions (plus existing B2G mandate live since 2019-07-01). Non-VAT taxpayers must **receive** and fiscalise incoming eRačuni during 2026. | **Structured `eRačun` XML**: **EN 16931 / UBL 2.1 / `HR-CIUS`** (NO PDF-only invoices!). Every line item requires a **6-digit `KPD 2025` code** (`XX.XX.XX`). Exchanged via authorised information intermediaries (**`informacijski posrednici`**, `MPS`) discovered through **`AMS`** (*Adresni sustav* directory / Peppol-compatible endpoints). Written buyer consent **abolished** (`NN 151/2025`). |
| **Fiskalizacija 2.0 — Phase 2 (2027-01-01)** | **Non-VAT businesses** (e.g., *paušalni obrt*, small CIT/PIT taxpayers) and public bodies outside VAT must **also issue** and fiscalise domestic B2B eRačuni. | Same UBL 2.1 / HR-CIUS + KPD 2025 stack; refreshed certificate standards (e.g., ECC algorithm transition) apply. |
| **`eIzvještavanje` (Post-Invoice e-Reporting)** | Both **recipients** and **issuers** of in-scope domestic eRačuni. | Separate from real-time fiscalisation! Recipients report **rejections** (original ID, OIBs, date, reason) and issuers report **collections / payments** (invoice ID, amount, date, payment method — partial payments tracked individually) by the **20th of the following month**. |

> **Important evidence rule:** Under Fiskalizacija 2.0, a PDF rendition or file hash **cannot** establish fiscalisation. Both the **native structured UBL XML** AND the **separate issuer/recipient fiscalisation acknowledgements** from Porezna uprava / intermediary must be retained. Cross-border EU/non-EU invoices remain outside domestic eRačun exchange (pending EU ViDA 2030).

---

## 3. Personal Taxes

### 3.1 Tax Residency

Under the General Tax Act (`OPZ`) and PIT Act:
- An individual is a **Croatian tax resident** if they have a **permanent residence (`prebivalište`)** or **habitual abode (`uobičajeno boravište`)** in Croatia — defined as continuous or intermittent stay of **`>= 183 days`** in one or two calendar years — or if a domestic taxpayer owns/leases a dwelling continuously for `>= 183 days` (centre of vital interests tie-breaker applies under DTTs).
- **Residents:** Taxed on **worldwide income**. **Non-residents:** Taxed on **Croatian-source income** only.

### 3.2 Personal Income Tax (`Porez na dohodak` — PIT)

Governed by the PIT Act (`Zakon o porezu na dohodak`, amended `NN 152/2024`). Municipal **surtax (`prirez`) was abolished** in 2024; instead, every city/municipality (*JLS*) sets its own **lower** and **higher** PIT rate within statutory caps:

| JLS Municipality Tier | Statutory Lower Rate Cap (`<= €60,000/yr`) | Statutory Higher Rate Cap (`> €60,000/yr`) |
| --- | --- | --- |
| **Municipalities (`Općine`)** | `15% – 20%` | `25% – 30%` |
| **Small Cities (`< 30,000` pop.)** | `15% – 21%` | `25% – 31%` |
| **Large Cities / County Seats** *(county seats use `22/32` cap even if `< 30,000` pop., e.g. Gospić)* | `15% – 22%` | `25% – 32%` |
| **City of Zagreb (Capital, `NN 28/2025`)** | **`23%`** *(max)* | **`33%`** *(max)* |
| **Statutory Default Fallback** *(if JLS passes no decision)* | **`20%`** | **`30%`** |

#### Key 2026 PIT Parameters & Reliefs

| Parameter | 2026 Value / Rule |
| --- | --- |
| **Bracket Split Threshold** | **`€60,000.00 / year`** (`€5,000.00 / month` taxable base, up from `€50,400/yr` prior to 2025). |
| **Basic Personal Allowance (`Osobni odbitak`)** | **`€600.00 / month` (`€7,200.00 / year`)** (coefficient `1.0`). |
| **Dependent Child Coefficients** *(× `€600/mo`)* | **1st child:** `0.5` (`+€300`) · **2nd:** `0.7` (`+€420`) · **3rd:** `1.0` (`+€600`) · **4th:** `1.4` (`+€840`) · **5th:** `1.9` (`+€1,140`), progressive thereafter. Registered on tax card (`PK`). |
| **Young Employee PIT Refund** *(on annual base `<= €60,000`)* | **Up to age 25:** **`100%` PIT reduction/refund** · **Ages 26–30:** **`50%` PIT reduction/refund**. Processed automatically in annual assessment (~May); payroll still withholds monthly. |
| **Pensioner Relief** | **`50%`** reduction of lower-bracket PIT in **2026**; rises to **`100%`** (base `<= €60,000`) from **2027-01-01** (`NN 142/2026`). |
| **Annual Returns & Deadlines** | **Regular employees:** Automatic special annual assessment by Porezna uprava (no return needed). **`Form ZPP-DOH`** (claiming extra allowances, dependent redistribution, diaspora returnee proof) and **`Form DOH`** (self-employed *obrt na dohodak* / mandatory filers): due **end of February** (**28 Feb 2027** is Sunday → effective due date **`1 March 2027`**). |

### 3.3 Self-Employed & Sole Proprietors (`Obrt`)

#### A. Flat-Tax Sole Proprietorship (`Paušalni obrt`) — 2026

Annual receipts ceiling: **`€60,000.00`** (exceeding forces transition to regular *obrt na dohodak* or company + PDV registration). Flat tax formula: **12% PIT on 15% deemed income** (85% flat expenses = **1.8%** of bracket ceiling), **no prirez**:

| Band | Annual Receipts Range (`EUR`) | Quarterly Flat Tax | Monthly Equivalent | **Annual Flat Tax** |
| --- | --- | --- | --- | --- |
| **1** | `€0.00 – €11,300.00` | `€50.85` | `€16.95` | **`€203.40`** |
| **2** | `€11,300.01 – €15,300.00` | `€68.85` | `€22.95` | **`€275.40`** |
| **3** | `€15,300.01 – €19,900.00` | `€89.55` | `€29.85` | **`€358.20`** |
| **4** | `€19,900.01 – €30,600.00` | `€137.70` | `€45.90` | **`€550.80`** |
| **5** | `€30,600.01 – €40,000.00` | `€180.00` | `€60.00` | **`€720.00`** |
| **6** | `€40,000.01 – €50,000.00` | `€225.00` | `€75.00` | **`€900.00`** |
| **7** | `€50,000.01 – €60,000.00` | `€270.00` | `€90.00` | **`€1,080.00`** |

- **Primary Activity Mandatory Monthly Contributions (2026):** Prescribed base `€797.20/mo` (`0.4 × €1,993`):
  - **MIO Pillar I (`15%`):** `€119.58`
  - **MIO Pillar II (`5%`):** `€39.86`
  - **HZZO Health (`16.5%`):** `€131.54`
  - **Total Monthly:** **`€290.98/month`** (**`€3,491.76/year`**), due by **15th of the following month**.
- **Secondary Activity** *(if employed elsewhere)*: Annual lump-sum contributions (`PO-SD` return due **15 January** in 2026; from **2027**, `PO-SD` due **end of January** — **31 Jan 2027** is Sunday → **`1 Feb 2027`**).
- **Enacted 2027 *Paušal* Changes (`NN 142/2026`, eff. 2027-01-01):** **Band 6** (`€40k–€50k`): deemed expenses **85% → 70%**, annual tax **`€1,800`**, contribution base coeff **`0.45`** (`€896.85` at €1,993 ref.). **Band 7** (`€50k–€60k`): deemed expenses **85% → 55%**, annual tax **`€3,240`**, contribution base coeff **`0.50`** (`€996.50` at €1,993 ref.). *Fiskalizacija 2.0 Phase 2 also requires `paušalni obrt` to issue domestic B2B eRačuni from 2027-01-01.*

#### B. Standard Craft / Freelance (`Obrt na dohodak`)

- **Cash-basis bookkeeping** (`KPI` receipts/payments ledger); profit = cash receipts minus cash deductible expenses, taxed at municipal **PIT rates (`15%–23%` / `25%–33%`)** after personal allowance. Reported on **`Form DOH`** due end of February. Can elect CIT (*dobitaš*) voluntarily or mandatorily if receipts exceed statutory thresholds.

### 3.4 Employment, Wages & Social Security (`Doprinosi` & `JOPPD`)

| Component | 2026 Rate / Rule | Notes |
| --- | --- | --- |
| **Minimum Gross Wage** | **`€1,050.00 / month`** (`NN 132/2025`) | Full-time 40 hr/wk. Paid in arrears by **15th of the following month**. |
| **Average Wage & Monthly Floors (2026)** | Benchmark **`€1,993.00 / mo`** · General floor **`€757.34/mo`** (`0.38 × €1,993`) · Management-board floor **`€1,295.45/mo`** (`0.65 × €1,993`) | Used by Ministry of Finance to derive statutory contribution caps & minimum bases. |
| **Employee Pension (`MIO I` — Pillar I)** | **`15%`** deducted from gross *(or `20%` if Pillar I only)* | **Low-earner base reduction (`umanjenje osnovice`):** Gross `<= €700.00` → **`-€300.00`** reduction; Gross `€700.01–€1,300.00` → **`0.5 × (€1,300.00 - gross)`** reduction; Gross `> €1,300.00` → no reduction. Does **not** reduce future pension rights. |
| **Employee Pension (`MIO II` — Pillar II)** | **`5%`** deducted from gross | Funded individual account (`REGOS`). **No** low-earner reduction. |
| **Pension Contribution Cap (2026)** | **Monthly base cap `€11,958.00`** (`6 × €1,993`) · **Annual Pillar I cap `€143,496.00`** | Above ceiling, MIO I (and monthly MIO II) contributions cap out. |
| **Employer Health (`HZZO`)** | **`16.5%`** paid on top of gross (**uncapped**) | **Under-30 5-year exemption ABOLISHED** from 2025-01-01 (`NN 152/2024`); legacy 1-year first-employment exemption also abolished for new hires. |
| **HZMO Hiring / Exit Deadlines** | Earliest **8 days before start** and **before actual work begins** (`mirovinsko.hr`) | Separate from tax reporting; cessation must be reported promptly on termination. |
| **Annual Leave** | Min. **4 weeks** (5 weeks for minors / hazardous work) | Overtime, Sunday, and night premiums tracked separately. |
| **Reporting (`JOPPD` XML)** | **Payday** (same day as payment; or next business day) / **15th** for unpaid salary rules | Unified electronic report submitted via ePorezna linking payment, recipient OIB, municipality code, period, tax, and contributions. Corrections/omitted recipients require distinct correction report types while retaining the original report ID. |

### 3.5 Investments, Capital Gains, Crypto & Short-Term Rentals

| Income Class | 2026 Rate & Rules |
| --- | --- |
| **Dividends & Profit Distributions** | **`12%`** final withholding tax (no municipal surtax). Paid to resident individuals → withheld by company and reported via `JOPPD`. |
| **Bank / Bond Interest** | **`12%`** final tax (exemptions for certain government/treasury retail bonds held to maturity). |
| **Capital Gains — Shares, Funds & Crypto** | **`12%`** flat final tax on disposals held **`<= 2 years`**. **`0%` EXEMPT if held `> 2 years`!** Crypto-to-crypto swaps are non-taxable under **administrative practice** (deferral until fiat/goods disposal). Same-year loss offsetting only. Reported annually by individual via **`JOPPD`** (report type `11`, correction `12`, receipt code `1006`, mark `26365`) by **end of February** (28 Feb 2027 is Sunday → **`1 March 2027`**). |
| **EU DAC8 (Crypto Reporting)** | Live **2026-01-01**: CASPs must collect and automatically report user crypto transaction data to Porezna uprava for cross-border exchange. |
| **Real Estate Capital Gains** | **Flat `24%`** (outside municipal 20–23% / Zagreb 23–33% PIT rates) if sold within **2 years** of purchase; exempt after 2 years or if used as primary residence (except >3 properties sold in 5 yrs). |
| **Short-Term Tourist Rentals (`Paušalni porez po krevetu`)** | Fixed annual tax **per main bed** (auxiliary beds exempt from PIT) set by municipality within **`NN 152/2024` Tourism Development Index (ITR) categories**: **Cat. I:** `€100–€300` (default `€200`) · **Cat. II:** `€70–€200` (default `€135`) · **Cat. III:** `€30–€150` (default `€90`) · **Cat. IV & 0:** `€20–€100` (default `€60`). Plus tourist tax (`turistička pristojba`), TZ fee (`~€5.97` main / `€2.99` aux bed), and **Property Tax (`€0.60–€8.00/m²`)**. |

### 3.6 Wealth, Inheritance & Gift Tax

- **No annual net wealth tax** (apart from the 2025/2026 Property Tax on non-primary/vacant/STR residential real estate — § 2.4).
- **Inheritance & Gift Tax (`Porez na nasljedstva i darove`):** **`4%`** flat rate on market value of cash, movables, and securities inherited/gifted *(real estate transfers follow RETT `3%` rules)*.
- **Exemptions:** **Spouses, direct descendants/ancestors** (children, grandchildren, parents, grandparents), and adopted children/parents are **`100%` exempt**.

### 3.7 Expat, Diaspora Returnee & Digital Nomad Reliefs

| Regime | Eligibility & Tax Treatment (2026) |
| --- | --- |
| **Croatian Diaspora Returnee Relief (`Povratnici`, `NN 152/2024`)** | **`100%` PIT exemption on Croatian employment income (salary) for 5 consecutive years!** Applies to: (a) Croatian citizens returning from **`>= 2 continuous years`** living abroad who register residence on/after 2025-01-01 (excludes posted workers); (b) diaspora/descendants without Croatian citizenship granted temporary/permanent stay for immigration/return. Processed *ex officio* via MUP registry link in annual assessment (or claimed via `ZPP-DOH`). Social security (`MIO` + `HZZO`) remains payable. |
| **Digital Nomad Residence Permit (`Boravak digitalnih nomada`)** | Non-EU/EEA remote workers employed by/contracting exclusively with **foreign** entities. Valid up to **18 months** (updated from earlier 12-month cap), followed by a **mandatory 6-month cooling-off gap** before re-applying. Does **not** count toward 5-year permanent residence. Foreign remote-work income is **`100%` exempt from Croatian PIT**. |

---

## 4. Actionable Nessie Finance Implementation Specification

### 4.1 Structured Parameter Table — `HrCountryFinanceHandler`

| Config Key | Value / Expression (2026) | Notes / Source |
| --- | --- | --- |
| `countryCode` | `"HR"` | ISO 3166-1 alpha-2 |
| `currency` | `"EUR"` | Fixed since 2023-01-01 |
| `fiscalYearStart` | `"01-01"` | Default calendar year; non-calendar CIT allowed |
| `fxSource` | `"ECB_VIA_HNB"` | HNB publishes ECB reference rates |
| `idValidators.oib` | `/^\d{11}$/` + `isValidIso7064Mod1110(v, 11)` | Tax & national ID (persons + entities) |
| `idValidators.vat` | `/^HR\d{11}$/` + `isValidIso7064Mod1110(v.slice(2), 11)` | EU VAT ID (`PDV ID`) |
| `idValidators.mbs` | `/^\d{9}$/` + `isValidIso7064Mod1110(v, 9)` | Court Register ID (*Sudski registar*) |
| `idValidators.kpd` | `/^\d{2}\.\d{2}\.\d{2}$/` | Mandatory on Fiskalizacija 2.0 eRačun lines |
| `idValidators.iban` | `/^HR\d{19}$/` + ISO 7064 Mod 97-10 | 21-char Croatian IBAN |
| `vat.standardRate` | `0.25` | 25% standard PDV |
| `vat.reducedRates` | `[0.13, 0.05, 0.00]` | 13% hospitality/utilities, 5% staples/energy, 0% residential solar |
| `vat.registrationThreshold` | `60000` | EUR domestic turnover (`NN 152/2024`) |
| `vat.euSmeThreshold` | `100000` | EUR EU-wide turnover (Directive `2020/285`) |
| `vat.quarterlyThreshold` | `110000` | EUR prior-year incl. VAT, no disqualifying EU tx |
| `vat.cashAccountingCap` | `2000000` | EUR prior-year excl. VAT |
| `vat.returnDueRule` | `"LAST_DAY_OF_FOLLOWING_MONTH"` | **Changed 2026-01-01** (`NN 151/2025`); covers `PDV`, `PDV-S`, `ZP` |
| `vat.legacyBooksDeprecated` | `["I-RA", "U-RA", "PPO"]` | Abolished 2026-01-01 (`NN 151/2025`) |
| `cit.smallRate` | `0.10` | Revenue `<= €1,000,000` |
| `cit.standardRate` | `0.18` | Revenue `> €1,000,000` |
| `cit.smallRevenueCap` | `1000000` | EUR threshold (also cash-basis PD-NN eligibility) |
| `cit.lossCarryforwardYears` | `5` | FIFO, no carryback |
| `cit.annualFormDue` | `"04-30"` | `Form PD` / `PD-NN` (+ FINA `GFI-POD` statistical; public `06-30`) |
| `cit.pillarTwoMinRate` | `0.15` | Groups `>= €750M` (`NN 155/2023`) |
| `wht.dividendsCorp` | `0.10` | Non-resident legal entities (0% EU PSD) |
| `wht.interestRoyaltiesServices` | `0.15` | Non-resident legal entities (0% EU IRD / DTT) |
| `wht.nonCooperative` | `0.25` | EU blacklist jurisdictions |
| `pit.defaultRates` | `{ lower: 0.20, higher: 0.30 }` | Fallback if municipality passes no decision |
| `pit.zagrebRates` | `{ jlsCode: "01333", lower: 0.23, higher: 0.33 }` | `NN 28/2025` (statutory max) |
| `pit.higherBracketThreshold` | `60000` | EUR/year (`€5,000/month` taxable base) |
| `pit.basicAllowanceMonthly` | `600` | EUR/month (`€7,200/year`, coeff `1.0`) |
| `pit.childCoefficients` | `[0.5, 0.7, 1.0, 1.4, 1.9]` | 1st–5th dependent child |
| `pit.dividendsCgtCryptoRate` | `0.12` | Final tax; `> 2yr` holding exemption for shares/crypto |
| `pit.youngRefund` | `{ under25: 1.00, age26to30: 0.50, capBase: 60000 }` | Annual refund |
| `payroll.minGrossMonthly` | `1050` | EUR (`NN 132/2025`) |
| `cit.excessMargin2026` | `{ rate: 0.50, domesticSupplyShareGt: 0.50, marginIncreaseGt: 0.15, law: "NN 142/2026" }` | FY starting 2026; medium/large; deducted from ordinary CIT base (Art. 28(8)) |
| `vat.smallGiftThreshold` | `22` *(2027: `100`)* | EUR (`NN 142/2026`, eff. `2027-01-01`) |
| `payroll.generalFloorMonthly` | `757.34` | `0.38 × €1,993` |
| `payroll.managementBoardFloorMonthly` | `1295.45` | `0.65 × €1,993` |
| `payroll.avgWageBenchmark` | `1993` | EUR (drives caps/bases) |
| `payroll.employeeMio1` | `0.15` | Pillar I (`0.20` if Pillar I only) |
| `payroll.employeeMio2` | `0.05` | Pillar II (`REGOS`) |
| `payroll.mio1Reduction` | `{ lowCap: 700, fixed: 300, highCap: 1300, slope: 0.5 }` | Low-earner MIO I base reduction |
| `payroll.pensionMonthlyBaseCap` | `11958` | `6 × €1,993` (annual Pillar I cap `€143,496`) |
| `payroll.employerHzzo` | `0.165` | Uncapped; under-30 exemption abolished 2025-01-01 |
| `payroll.joppdDueRule` | `"PAYDAY"` | Unpaid salary rules separately handled |
| `eInvoicing.regime` | `"FISKALIZACIJA_2_0"` | Live 2026-01-01 (VAT) / 2027-01-01 (non-VAT) |
| `eInvoicing.format` | `"UBL_2_1_EN16931_HR_CIUS"` | Requires `KPD 2025` per line + `AMS`/`MPS` routing |
| `eInvoicing.eIzvjestavanjeDueDay` | `20` | Rejections (buyer) & collections (seller) due 20th of next month |
| `retention.generalYears` | `11` | Ledgers & ordinary vouchers (Accounting Act) |
| `retention.fiscalisedEInvoiceYears` | `6` | Original XML format (`NN 89/2025` Art. 35) |
| `retention.payrollLedgers` | `"PERMANENT"` | Financial statements & payroll lists |

### 4.2 Export Dialects — `Fiskalizacija 2.0` UBL XML & `JOPPD` XML

1. **Fiskalizacija 2.0 (`eRačun`) UBL 2.1 / `HR-CIUS` Invoice Dialect:**
   - Root element: `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ...>` with `cbc:CustomizationID` set to Croatia's `HR-CIUS` EN 16931 profile URI (published at `porezna.gov.hr/fiskalizacija/bezgotovinski-racuni/eracun`).
   - Required Croatian-specific elements: issuer & recipient `OIB` (scheme `9934` / `HR`), exact issue **time** (`cbc:IssueTime`), operator OIB/label, payment method code, sequential business-space invoice number (`broj-prostor-uređaj`), VAT breakdown by `25%`/`13%`/`5%`/`0%`/exempt reason codes, and **per-line 6-digit `KPD 2025` code** inside `cac:CommodityClassification/cbc:ItemClassificationCode` (`listID="CG"` / KPD).
   - Separate **Fiscalisation & `eIzvještavanje` XML packets** transmitted over Porezna uprava WSDL/SOAP endpoints via certified `informacijski posrednik` (`MPS`). Store raw UBL XML + signed intermediary/Porezna receipt tokens for **6 years** minimum (11 years if tied to general ledger backup).
2. **`JOPPD` Payroll & Capital Income XML Dialect (`ePorezna`):**
   - Root: `<ObrazacJOPPD xmlns="http://e-porezna.porezna-uprava.hr/sheme/zahtjevi/ObrazacJOPPD/v1-1">` *(verify latest active schema version on `e-porezna.porezna-uprava.hr` before live export)*.
   - **Page A (`StranaA`):** Summary header — report identifier (`oznakaIzvjesca`, format `GGDDD` = 2-digit year + 3-digit day-of-year), report type (`vrstaIzvjesca`: `1` = original, `2` = correction, `3` = supplement), submitter OIB, aggregate totals for MIO I, MIO II, HZZO, PIT, and non-taxable items.
   - **Page B (`StranaB`):** One `<Primatelj>` row per recipient/income line — employee `OIB`, **field 2 = residence municipality code** (`prebivalište`/`boravište`, e.g. `01333` Zagreb — drives PIT rate), **field 3 = municipality of work** (`oznakaOpcineRada`), period start/end, receipt code (`oznakaPrimitka`, e.g. `0001` salary; **capital gains:** report type **`11`**, correction **`12`**, receipt code **`1006`**, mark **`26365`**), gross, MIO I/II, `dohodak`, personal allowance, PIT base, withheld PIT, net payable, and payment method.
   - Validate two test employees with identical gross pay in **different municipalities** (e.g., Zagreb `23%` vs fallback `20%`) before shipping.

---

### 4.3 Complete 2026 Worked Demo Scenario — Zagreb `d.o.o.`

**Entity profile:** `Nessie Demo d.o.o.`, single-owner LLC registered in **Zagreb** (JLS `01333`, PIT `23% / 33%`), VAT-registered (`PDV` monthly, `25%` standard), synthetic valid OIB `12345678903` / VAT ID `HR12345678903` / MBS `080123453`, calendar FY 2026.  
**Employee profile:** 1 full-time adult employee (age > 30, Zagreb resident, Pillar I + II, no dependents, basic allowance `€600/mo`), gross salary **`€3,000.00/month`** (`€36,000.00/year`).  
**Annual commercial figures (excl. PDV):** Net sales revenue **`€400,000.00`** (all domestic B2B at `25%` PDV via Fiskalizacija 2.0 `eRačun`); vatable external purchases **`€120,000.00`** net (`25%` PDV); total deductible operating expenses **`€300,000.00`** (comprising `€41,940.00` total employer payroll cost + `€258,060.00` other deductible costs) → **Accounting Profit / CIT Base = `€100,000.00`**.

#### Step 1 — Monthly & Annual Payroll (`Gross €3,000.00/mo`, Zagreb `23%`)

| Line Item | Formula | Monthly (`EUR`) | Annual (`EUR`) |
| --- | --- | ---: | ---: |
| **Gross Salary (`Bruto I`)** | Contracted salary *(> `€1,300` → no MIO I reduction)* | `3,000.00` | `36,000.00` |
| Less: Employee `MIO I` (Pillar I) | `15% × 3,000.00` | `(450.00)` | `(5,400.00)` |
| Less: Employee `MIO II` (Pillar II) | `5% × 3,000.00` | `(150.00)` | `(1,800.00)` |
| **Income (`Dohodak`)** | `3,000.00 - 600.00` *(total MIO I + II = €600.00)* | `2,400.00` | `28,800.00` |
| Less: Basic Personal Allowance (`Osobni odbitak`) | `1.0 × 600.00` | `(600.00)` | `(7,200.00)` |
| **PIT Taxable Base (`Porezna osnovica`)** | `2,400.00 - 600.00` *(`<= €5,000/mo`)* | `1,800.00` | `21,600.00` |
| Less: Zagreb `PIT` (`23%`) | `23% × 1,800.00` *(cf. `20%` default = `€360.00/mo`, net `€2,040.00/mo`)* | `(414.00)` | `(4,968.00)` |
| **Employee Net Salary (`Neto plaća`)** | `2,400.00 - 414.00` | **`1,986.00`** | **`23,832.00`** |
| Add: Employer `HZZO` Health (`16.5%`) | `16.5% × 3,000.00` *(paid on top of Bruto I)* | `495.00` | `5,940.00` |
| **Total Employer Cost (`Bruto II`)** | `3,000.00 + 495.00` | **`3,495.00`** | **`41,940.00`** |

*(Minimum-wage contrast check — 2026 **`€1,050.00` gross** in Zagreb, single, no dependents, >30: MIO I reduction `= 0.5 × (1,300 - 1,050) = €125.00` → MIO I base `€925.00 × 15% = €138.75`; MIO II `€1,050 × 5% = €52.50`; `Dohodak = €858.75`; Allowance `€600.00`; Tax base `€258.75`; Zagreb PIT `23% = €59.51`; **Net = `€799.24/mo`**; Employer HZZO `€173.25`; **Total cost = `€1,223.25/mo`**.)*

#### Step 2 — Annual `PDV` (`VAT 25%`) Summary *(Filed Monthly by Last Day of Following Month)*

| Line Item | Formula | Annual (`EUR`) |
| --- | --- | ---: |
| Output VAT (`PDV` on B2B `eRačuni`) | `25% × 400,000.00` | `100,000.00` |
| Less: Input VAT (`Pretporez` on purchases) | `25% × 120,000.00` | `(30,000.00)` |
| **Net `PDV` Payable to State Budget** | `100,000.00 - 30,000.00` | **`70,000.00`** |

#### Step 3 — Corporate Income Tax (`Form PD`) & Dividend Payout to Resident Individual Owner

| Line Item | Formula | Amount (`EUR`) | Deadline |
| --- | --- | ---: | --- |
| Net Sales Revenue (excl. PDV) | — | `400,000.00` | — |
| Less: Deductible Expenses (incl. `€41,940` payroll) | `41,940.00 + 258,060.00` | `(300,000.00)` | — |
| **Profit Before Tax (`CIT Base`)** | `400,000.00 - 300,000.00` | **`100,000.00`** | — |
| Less: **`CIT` (`10%` small-business rate)** | `10% × 100,000.00` *(revenue `€400k <= €1,000,000`)* | **`(10,000.00)`** | **2027-04-30** (`Form PD`) |
| **Distributable After-Tax Profit** | `100,000.00 - 10,000.00` | **`90,000.00`** | FINA `GFI-POD`: 04-30 / 06-30 |
| Less: **Dividend WHT (`12%` final PIT)** | `12% × 90,000.00` *(no prirez)* | **`(10,800.00)`** | Payday (`JOPPD`) |
| **Net Cash Received by Owner** | `90,000.00 - 10,800.00` | **`79,200.00`** | — |
| **Combined CIT + Dividend Effective Tax Rate** | `(10,000.00 + 10,800.00) / 100,000.00` | **`20.80%`** | — |

---

## 5. Official Sources & Verification Date

**Verification Date:** **2026-12-20**

### Primary Legislation (*Narodne novine*)
- **Fiscalisation Act (`Fiskalizacija 2.0`, `NN 89/2025`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_06_89_1233.html>
- **VAT Act Amendments effective 2026-01-01 (`NN 151/2025`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_12_151_2262.html>
- **VAT Regulation (`NN 11/2026`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2026_01_11_90.html>
- **Accounting Act (`NN 85/2024`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2024_07_85_1474.html>
- **Accounting Act 2025 Amendment (`NN 151/2025`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2025_12_151_2254.html>
- **Local Taxes Act Amendment — Property Tax (`NN 152/2024`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2024_12_152_2504.html>
- **Personal Income Tax Act Amendment (`NN 152/2024`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2024_12_152_2505.html>
- **Global Minimum Corporate Income Tax Act — Pillar Two (`NN 155/2023`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2023_12_155_2276.html>
- **VAT Period Threshold (`NN 114/2023`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2023_10_114_1614.html>
- **Employment Records Regulation (`NN 55/2024`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2024_05_55_969.html>
- **General Tax Act (`OPZ`, `NN 115/2016`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/2016_12_115_2519.html>
- **Income Tax Ordinance / JOPPD (`NN 1/2017`):** <https://narodne-novine.nn.hr/clanci/sluzbeni/full/2017_01_1_3.html>
- **Additional 2024–2025 statutes verified via search:** VAT Act Amendment `NN 152/2024` (60k threshold + EU SME scheme); Contributions Act Amendment `NN 152/2024` (abolished under-30/first-job health exemption); Minimum Wage Decree 2026 `NN 132/2025` (`€1,050/mo`); City of Zagreb PIT Decision `NN 28/2025` (`23%/33%`); FINA Register Rulebook `NN 70/2026`; Accounting Act amendment `NN 59/2026`.

### Tax Administration, Agencies & Technical Guides
- **Porezna uprava — Fiskalizacija 2.0 Portal & Specs:** <https://porezna.gov.hr/fiskalizacija>
- **Porezna uprava — Fiskalizacija 2.0 Guide (PDF):** <https://porezna-uprava.gov.hr/UserDocsImages/Regulativa/Vodici/Vodic_Fiskalizacija%202.0.pdf>
- **Porezna uprava — eFiskalizacija & `eIzvještavanje` XML Schemas:** <https://porezna.gov.hr/fiskalizacija/bezgotovinski-racuni/fiskalizacija-bezgotovinskih-racuna>
- **Porezna uprava — `eRačun` / `HR-CIUS` / UBL 2.1 Specs:** <https://porezna.gov.hr/fiskalizacija/bezgotovinski-racuni/eracun>
- **ePorezna Portal:** <https://e-porezna.porezna-uprava.hr> · **JOPPD User Guide (PDF):** <https://e-porezna.porezna-uprava.hr/Upute/G2B/Korisni%C4%8Dke%20upute%20-%20JOPPD%20obrazac.pdf#page=61>
- **HZMO Registration & Cessation Deadlines:** <https://www.mirovinsko.hr/hr/rokovi-za-podnosenje-prijava/250>
- **HZZO Employer Sick-Leave Guidance:** <https://hzzo.hr/poslovni-subjekti/pitanja-i-odgovori/11>
- **InvestCroatia — Official Tax & Salary Guides:** <https://investcroatia.gov.hr/en/tax-system/> · <https://investcroatia.gov.hr/en/employment/salaries/>
- **FINA / Court Register / HNB / DZS:** <https://www.fina.hr> · <https://sudreg-data.gov.hr> · <https://www.hnb.hr> · <https://dzs.gov.hr>
- **PwC Worldwide Tax Summaries — Croatia (2026 rates/caps cross-check):** <https://taxsummaries.pwc.com/croatia>

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All independent review corrections and additions applied and Python-verified:
- **`NN 142/2026` (pub. 9 Dec 2026, eff. 17 Dec 2026 / 1 Jan 2027):** Added **50% Excess-Margin CIT** for FY starting in 2026 (medium/large, >50% domestic supplies, >15% above 2023–2025 avg margin; deducted from ordinary CIT base, Art. 28(8)); EU/EEA voluntary pension/life insurer dividend WHT exemption (Art. 31(13)); pensioner relief **50% in 2026 → 100% (base ≤€60k) in 2027**; 2027 *paušal* **Band 6** (70% expenses, tax `€1,800`, coeff `0.45`) & **Band 7** (55% expenses, tax `€3,240`, coeff `0.50`); VAT small-gift threshold **`€22 → €100`**.
- **Rates, thresholds & deadlines:** Real-estate gains corrected to **flat 24%**; PDV €60k registration starts **day after exceeding** (`P-PDV` within 8 days; exact €60k stays exempt); young-worker typo fixed (**up to age 25: 100% / ages 26–30: 50%**); county seats use `22/32` cap even if pop. `< 30,000` (e.g. Gospić); Sunday shifts applied (**31 Jan 2027 → `1 Feb 2027`** for `PO-SD`, **28 Feb 2027 → `1 March 2027`** for `DOH` / `ZPP-DOH` / CGT `JOPPD`).
- **`JOPPD` & clarifications:** Corrected Page B **field 2** (residence, drives PIT rate) vs **field 3** (municipality of work); capital-gains `JOPPD` uses report type `11` (correction `12`), receipt code `1006`, mark `26365` (removed unsafe dividend code `1001`); added general floor **`€757.34`** (`0.38 × €1,993`) and management-board floor **`€1,295.45`** (`0.65 × €1,993`), default property tax **`€0.60/m²`**, inbound dividend exclusion vs outbound 10%/24m WHT exemption, `€600` total MIO label in demo `dohodak` line, and administrative-practice note for crypto-to-crypto.
