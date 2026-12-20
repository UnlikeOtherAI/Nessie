# Austria (AT) — 2026 Commercial & Personal Financial and Tax Legislation

> **Status:** Authoritative research dossier for Nessie CFO & Finance (`AtCountryFinanceHandler`)
> **Verification date:** 2026-12-20
> **Tax years covered:** FY 2026 (in force) + enacted FY 2027 adjustments where already gazetted
> **Primary statutory base:** Austrian federal legislation via RIS (`ris.bka.gv.at`), BMF (`bmf.gv.at`), USP (`usp.gv.at`), ÖGK (`gesundheitskasse.at`), SVS (`svs.at`), WKO (`wko.at`), Statistik Austria (`statistik.at`).
> **Existing repo references:** [finance-accounting-at/SKILL.md](../../platform-skills/finance-accounting-at/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-at/employment.md)

---

## Key Changes Effective in 2025–2027 (Executive Highlights)

| Effective date | Area | Statutory change | Legal / official basis |
| --- | --- | --- | --- |
| **1 Jan 2025** | VAT (*USt*) | *Kleinunternehmerregelung* raised from €35,000 net to **€55,000 gross** (10% tolerance to €60,500 once in the year); EU cross-border SME scheme (`-EX` ID, €100,000 EU-wide cap) enacted | § 6(1) Z 27 UStG 1994; USP/BMF |
| **1 Jan 2025** | UGB Accounting | EU Directive 2023/2775 thresholds transposed (~25% uplift; effective for FYs starting ≥ 1 Jan 2024): Small **€6.25M / €12.5M / 50 FTE**, Medium **€25M / €50M / 250 FTE** | UGB-SchweVO, BGBl. II Nr. 318/2024 |
| **1 Jul 2025** | GrESt (*Share Deals*) | Share-deal threshold cut **95% → 75%**, look-back extended **5 → 7 years**, indirect chains captured, **3.5% of fair market value** for real-estate companies (*Immobiliengesellschaften*) | Budgetbegleitgesetz 2025 (BBG 2025); GrEStG 1987 |
| **1 Jan 2026** | PIT / LSt (*Kalte Progression*) | First five ESt brackets indexed by **+1.733%** (two-thirds of 2.6% inflation; top third withheld for budget consolidation). Top 55% (> €1M) unindexed, extended through 2029 | EStG 1988; BMF Inflationsanpassung |
| **1 Jan 2026** | Self-Employed (*Basispauschalierung*) | Prior-year turnover cap raised to **€420,000** (2025: €320k) and general flat-rate expense deduction raised to **15%** (max **€63,000**; 2025: 13.5%); 6% tier max **€25,200** | § 17(1) EStG 1988; BBG 2025 |
| **1 Jan 2026** | Payroll & SV | *Höchstbeitragsgrundlage* **€6,930/mo** (€13,860/yr SZ; **€8,085/mo** GSVG/FSVG); *Geringfügigkeitsgrenze* frozen at **€551.10/mo**. **Vienna** raised *Wohnbauförderungsbeitrag* (WBF) **1.00% → 1.50%** (**0.75% DN + 0.75% DG**) | ASVG/GSVG; ÖGK 2026; Vienna WBF law |
| **1 Jan 2026** | Crypto / DAC8 | EU **DAC8** transposed via *Krypto-Meldepflichtgesetz* (**Krypto-MPfG**); CASPs report user & transaction data to BMF (OECD CARF) | DAC8 / Krypto-MPfG |
| **1 Jan 2026** | Intrastat | Assimilation thresholds raised: **Arrivals €5,000,000** (from €1.1M), **Dispatches €1,200,000** (from €1.1M) | Handelsstatistikverordnung / Statistik Austria |
| **1 Jan 2026** | Foundation taxes | *Stiftungseingangssteuer* raised **2.5% → 3.5%**; *Privatstiftung Zwischensteuer* raised **23% → 27.5%** (§ 22(2) / § 13 KStG) | BBG 2025 |
| **1 Jul 2026** | VAT (*Grundnahrungsmittel*) | Permanent super-reduced **4.9% VAT rate** introduced for listed basic foodstuffs (Anlage 3 KN codes; excl. catering/restaurants, meat, cheese, processed ready meals, berries/citrus/bananas) | § 10(1a) & Anlage 3 UStG 1994, BGBl. I Nr. 37/2026 |
| **1 Oct 2026** | RKSV | Digital receipt delivery explicitly permitted alongside paper receipt (upon customer acceptance) | RKSV / BAO update |
| **1 Jan 2027** *(enacted)* | PIT / LSt (*Kalte Progression*) | First five ESt brackets indexed by **+2.2666%** (two-thirds of 3.4% inflation); 0% band rises **€13,539 → €13,846**; VAB **€508**, § 67 *Freigrenze* **€2,675** | Inflationsanpassungs-VO 2027, BGBl. II Nr. 260/2026 |

---

## 1. Jurisdiction Identity & Statutory Identifiers

### 1.1 Core Jurisdiction Metadata

| Property | Value |
| --- | --- |
| ISO 3166-1 alpha-2 / alpha-3 / numeric | `AT` / `AUT` / `040` |
| Currency | Euro (`EUR`, €; ISO 4217 numeric `978`) |
| EU / Eurozone / EEA | Member of EU (since 1995), Eurozone (since 1999), Schengen, OECD |
| Standard Tax Year (PIT / ESt) | Calendar year (`01-01` to `12-31`) |
| Corporate Accounting Year (*Wirtschaftsjahr*) | Calendar year by default; **diverging fiscal year (*abweichendes Wirtschaftsjahr*)** permitted for *Rechnungslegungspflichtige* (§ 2(5)–(7) EStG) with Tax Office consent if changing |
| Tax & Statutory Authorities | **BMF** (Federal Ministry of Finance, `bmf.gv.at`); **Finanzamt Österreich** (FAÖ — general taxpayers); **Finanzamt für Großbetriebe** (FAG — large businesses, DST, Pillar Two); **FinanzOnline** (`finanzonline.bmf.gv.at` — mandatory e-filing portal); **ÖGK** (Austrian Health Insurance Fund, private-sector employees); **BVAEB** (public sector/railways/mining); **SVS** (Social Insurance for the Self-Employed — GSVG/FSVG/BSVG); **Firmenbuch** (Commercial Register, kept by regional commercial courts via *Justiz* / *edikte.justiz.gv.at*); **Statistik Austria** (Intrastat) |
| Primary Federal Acts (RIS `Gesetzesnummer`) | EStG 1988 (`10004570`), KStG 1988 (`10004569`), UStG 1994 (`10004873`), BAO (`10003940`), UGB (`10001702`), MinBestG (`20012474`), GrEStG 1987 (`10004531`), DiStG 2020 (`20010780`) |

### 1.2 Statutory Identifier Formats & Check Algorithms

| Identifier | Usage | Display format | Canonical regex | Check-digit / validation rule |
| --- | --- | --- | --- | --- |
| **UID-Nummer** (*Umsatzsteuer-Identifikationsnummer*) | VAT ID (EU VIES, invoices, ZM) | `ATU12345678` | `^ATU\d{8}$` | `AT` + `U` + 8 digits; digit 8 is a modified Luhn-style check digit (weights `1,2,1,2,1,2,1` on digits 1–7, cross-sum ≥ 10 subtract 9, `(10 - ((sum + 4) mod 10)) mod 10`) |
| **EU SME VAT ID** (*Kleinunternehmer-ID*) | Cross-border EU SME exemption | `ATU12345678-EX` | `^ATU\d{8}-EX$` | Standard AT UID validation + `-EX` suffix (issued via FinanzOnline) |
| **Steuernummer** (*Abgabenkontonummer*) | Tax account number with FAÖ / FAG | `46-123/4567` or `46 123/4567` | `^\d{2}[ \-]?\d{3}[/]?\d{4}$` (canonical: `^\d{9}$`) | 9 digits; first 2 digits = legacy/office code (*Finanzamtsnummer*), next 7 digits = taxpayer account & check digit |
| **Firmenbuchnummer** (`FN`) | Commercial Register ID (GmbH, FlexCo, AG, OG, KG, etc.) | `FN 575737y` | `^(?:FN\s*)?\d{1,6}[a-z]$` | Left-pad digits to 6 (`d₁..d₆`), weighted sum with `(6, 4, 14, 15, 10, 1) mod 17`; index `0..16` maps to `a, b, d, f, g, h, i, k, m, p, s, t, v, w, x, y, z` (letters `c, e, j, l, n, o, q, r, u` never occur) |
| **SVNR / VSNR** (*Sozialversicherungsnummer*) | 10-digit personal social insurance ID | `1234 010180` or `1234010180` | `^\d{4}\s?\d{6}$` (canonical: `^\d{10}$`) | Structure `LLLPDDMMYY` (3-digit serial ≥ 100, 1 check digit, 6-digit birth date; synthetic months `13–15` used when DOB unknown). Mod-11 check with weights `(3, 7, 9, 0, 5, 8, 4, 2, 1, 6)`: `sum mod 11` must equal digit 4 (remainder `10` is invalid/never issued) |
| **DG-Kontonummer** (*Dienstgeberkontonummer*) | ÖGK employer payroll contribution account | 9 digits (or 8+check) | `^\d{8,10}$` | Assigned by ÖGK per employer before first employee start date; required for ELDA / mBGM |

*Example FN check:* `FN 575737y` → `5×6 + 7×4 + 5×14 + 7×15 + 3×10 + 7×1 = 30 + 28 + 70 + 105 + 30 + 7 = 270`; `270 mod 17 = 15` → table index `15` = `y`.

### 1.3 Territorial VAT & Customs Exclusions (Jungholz & Mittelberg)

The two Austrian alpine municipalities accessible by road only from Germany enjoy a special treaty-based status:
- **Jungholz** (Tyrol, postal code `6691`)
- **Mittelberg / Kleinwalsertal** (Vorarlberg, postal codes `6991–6993`)

| Aspect | Rule |
| --- | --- |
| Customs & excise territory | Excluded from Austrian customs territory; treated as **German** customs/excise territory |
| VAT territory | **Part of Austrian domestic territory** (*Inland*) under UStG 1994 |
| Special standard VAT rate (**§ 10(4) UStG 1994**) | **19%** (aligned with Germany's standard rate) **only when the supplier** has residence, seat, habitual abode, or a permanent establishment in Jungholz or Mittelberg |
| Exceptions requiring **20%** | Supplies/leases of motor vehicles to customers in the rest of Austria; supplies to a PE in the rest of Austria; supplies performed in the rest of Austria (e.g., construction) |
| Supplier in rest of Austria → customer in Jungholz/Mittelberg | Standard **20%** applies (supplier location governs) |
| Implementation note | Model `isJungholzMittelbergSupplier` separately from customer postal code; do **not** treat these postcodes as `DE` or VAT-exempt third territory |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Körperschaftsteuer* — KöSt)

| Parameter | 2026 Value | Notes / statutory reference |
| --- | --- | --- |
| Standard KöSt rate | **23%** | Reduced 25% (2022) → 24% (2023) → **23% (from 2024 onwards)**; § 22(1) KStG 1988 |
| *Privatstiftung Zwischensteuer* | **27.5%** *(from 1 Jan 2026)* | Raised from **23% → 27.5%** effective 1 Jan 2026 on interim-taxable income of private foundations; § 22(2) / § 13 KStG 1988 |
| Minimum KöSt (*Mindest-KöSt*) — **GmbH & FlexCo** | **€500 / year** (€125 / quarter) | 5% of €10,000 statutory minimum share capital. Applies uniformly to **all** GmbHs and FlexCos regardless of age or actual registered capital (former €500/€1,000/€1,750 step-up abolished by GesRÄG 2023 / Start-up-Förderungsgesetz); § 24(4) KStG |
| Minimum KöSt — **AG** | **€3,500 / year** (€875 / quarter) | 5% of €70,000 statutory minimum share capital |
| Minimum KöSt — Credit institutions & insurers | **€5,452 / year** (€1,363 / quarter) | § 24(4) Z 2 KStG |
| Minimum KöSt creditability | **Indefinite carryforward** | Credited against future positive KöSt liabilities without expiry |
| Tax loss carryforward (*Verlustvortrag*) | **Unlimited time; 75% annual cap** | Losses can offset up to **75%** of *Gesamtbetrag der Einkünfte* per year (§ 8(4) Z 2 KStG / § 2(2b) EStG); exceptions exist (e.g. liquidation, insolvency, restructuring gains) |
| R&D Tax Credit (*Forschungsprämie*) | **14%** cash-refundable, tax-free | Covers in-house R&D (unlimited base) and contract R&D (capped at €1M/yr base). Requires positive **FFG** technical opinion; claimed via **Form E 108c** in FinanzOnline (§ 108c EStG) |
| Group Taxation (*Gruppenbesteuerung*) | Optional; **> 50% voting & capital** | § 9 KStG: full profit/loss pooling of domestic members; cross-border **foreign** members (EU/EEA/comprehensive administrative assistance states) allow loss import capped at **75%** of domestic group profit (with mandatory recapture on exit/offset abroad). Minimum binding period: **3 full fiscal years** |
| Global Minimum Tax (**Pillar Two / MinBestG**) | **15% effective tax rate** | Applies to MNE & large domestic groups with consolidated revenue **≥ €750M** in ≥ 2 of preceding 4 fiscal years. QDMTT (*Nationale Ergänzungssteuer*, NES) & IIR (*Primärergänzungssteuer*, PES) active from 2024; UTPR (*Sekundärergänzungssteuer*, SES) active from **2025**. Administered by FAG; GloBE Info Return / top-up return generally due 15 months post-FYE (18 months transitional first year) |
| Quarterly prepayments (*KöSt-Vorauszahlungen*) | **15 Feb, 15 May, 15 Aug, 15 Nov** | Equal quarterly instalments based on prior assessed KöSt (or minimum KöSt). Adjustment requests (*Herabsetzungsantrag*) due before **30 Sep** |
| Annual return (**Form K1**) — FinanzOnline | **30 June of year N+1** | Mandatory electronic filing via FinanzOnline (paper exception: 30 April N+1) |
| Annual return (**Form K1**) — Tax Advisor (*Quotenregelung*) | **31 March of year N+2** | Under § 134a BAO automatic quota schedule when represented by a licensed *Steuerberater*; BMF may issue earlier call-in requests |

### 2.2 Value Added Tax (*Umsatzsteuer* — USt)

#### Rates (2026)

| Rate | Scope | Statutory basis |
| --- | --- | --- |
| **20%** (*Normalsatz*) | Standard rate for most goods & services | § 10(1) UStG 1994 |
| **13%** (*ermäßigter Steuersatz*) | Cultural & sporting events, cinema, domestic flights, plants/cut flowers, firewood, wine sold directly at farm (*Ab-Hof-Wein*), animal breeding/feed, specified live animals | § 10(3) UStG 1994 |
| **10%** (*ermäßigter Steuersatz*) | Residential rentals, books/newspapers/e-books, pharmaceuticals, passenger transport, hotel/short-term accommodation, restaurant/catering food (non-alcoholic prep), agricultural products & foodstuffs **not** in Annex 3 (incl. meat, sausages, cheese, ready meals) | § 10(2) UStG 1994 |
| **4.9%** (*Sondersatz Grundnahrungsmittel*, **from 1 Jul 2026**) | Permanent super-reduced rate for specific basic foodstuffs defined strictly by Combined Nomenclature (KN) codes in **Anlage 3** (milk incl. lactose-free, yoghurt **KN 0403 20 incl. with additions**, butter, fresh hen eggs, bread **with composition exclusions**, **wheat flour & wheat semolina KN 1101 00 / 1103 11** *(not all flours)*, rice, plain pasta, table salt, fresh/chilled/frozen vegetables incl. **KN 0710**, and **fruit ONLY KN 0808 & 0809** — apples, pears, quinces & stone fruit; **berries, citrus & bananas excluded**). Excludes catering/restaurants, meat, cheese, processed ready meals | § 10(1a) & Anlage 3 UStG 1994 (BGBl. I Nr. 37/2026, gazetted 10 Jun 2026) |
| **19%** (territorial) | Jungholz & Mittelberg supplies by locally established suppliers only | § 10(4) UStG 1994 |
| **0%** (exempt with credit / *echte Befreiung*) | Exports, intra-EU B2B supplies, international transport; also hygiene products/contraceptives exemption enacted via BBG 2025 | § 6(1) Z 1–6 UStG 1994 |

#### Small Business Exemption (*Kleinunternehmerregelung*) & EU SME Scheme

- **Domestic threshold (§ 6(1) Z 27 UStG):** **€55,000 gross turnover** per calendar year (measured on *actual* gross consideration without backing out notional VAT; raised from €35,000 net effective 1 Jan 2025). Must not be exceeded in the prior year or the current year.
- **10% tolerance rule:** If €55,000 is exceeded during the year but turnover stays **≤ €60,500 gross**, exemption continues through 31 Dec of that year and VAT registration begins on 1 Jan of the next year. Exceeding €60,500 triggers **immediate** loss of exemption from the exceeding transaction onward.
- **Opt-in to regular VAT (*Regelbesteuerungsoption*):** Possible via Form U12; binding for **5 calendar years**.
- **Invoice legend when exempt:** Must state exemption basis (e.g., *„Umsatzsteuerbefreit gemäß § 6 Abs. 1 Z 27 UStG“*); no input VAT deduction allowed.
- **EU cross-border SME scheme (from 1 Jan 2025):** Austrian businesses may apply the SME exemption in other EU Member States (and vice versa) if **EU-wide annual turnover ≤ €100,000** (prior & current year) and the destination Member State's national SME threshold is respected. Registered via FinanzOnline → receives **`ATUxxxxxxxx-EX`** ID; **quarterly** EU SME turnover report required.

#### Filing, Reporting & FX Rules

| Filing / Rule | Threshold / Trigger | Deadline & portal |
| --- | --- | --- |
| **UVA** (*Umsatzsteuervoranmeldung*, Form U30) — Monthly | Prior-year turnover **> €100,000** | **15th of the 2nd following month** (e.g., Jan UVA due 15 Mar); FinanzOnline |
| **UVA** — Quarterly | Prior-year turnover **> €55,000 to ≤ €100,000** | **15th of the 2nd following month after quarter-end** (15 May, 15 Aug, 15 Nov, 15 Feb) |
| **UVA** — Exempt from filing (payment still required if VAT owed) | Prior-year turnover **≤ €55,000** (unless tax office orders filing, surplus credit claimed, or late/incomplete payment) | Payment due 15th of 2nd following month |
| **U1** (Annual VAT return) | All VAT-registered taxpayers | **30 Jun N+1** (FinanzOnline) / **31 Mar N+2** (tax advisor quota) |
| **ZM** (*Zusammenfassende Meldung* — EC Sales List) | Intra-EU B2B goods/services & triangulation | **End of the month following the reporting period** (monthly if quarterly intra-EU goods > €50,000, otherwise quarterly); FinanzOnline |
| **Intrastat** (2026 thresholds — Statistik Austria) | **Arrivals (*Eingang*): > €5,000,000/yr**; **Dispatches (*Versendung*): > €1,200,000/yr** (tracked separately) | **10th working day of the following month** via Statistik Austria **RTIC** portal |
| **FX conversion (§ 20(6) UStG)** | Invoices denominated in non-EUR currency | BMF monthly average FX rate (*Umsatzsteuer-Umrechnungskurse*), last published **ECB reference rate**, or documented bank daily rate (consistent election required) |
| **Cash accounting (*Istbesteuerung*)** | Liberal professions, small businesses / utilities / turnover thresholds under § 17 UStG | Tax arises upon cash receipt; keep both invoice date and payment date |

### 2.3 Withholding Taxes (*Quellensteuer / KESt / Abzugsteuer*)

| Income type | Domestic / statutory rate | Relief / EU Directives / Notes |
| --- | --- | --- |
| Dividends paid to **individuals** (resident or non-resident) | **27.5% KESt** | Final tax (*Endbesteuerung*) for Austrian residents; treaty relief for non-residents (via **ZS-QU1** / refund **ZS-RD1**) |
| Dividends paid to **corporate shareholders** | **23% KESt** (option) or **27.5% KESt** | Simplified corporate withholding aligned with 23% KöSt rate (§ 93(1a) EStG); **0% exempt** if ≥ 10% participation & 1-year holding under EU Parent-Subsidiary Directive (§ 94 Z 2 EStG) |
| Bank deposit interest (domestic banks) | **25% KESt** | Savings books, current/call/fixed-term accounts at credit institutions (§ 27a(1) Z 1 EStG) |
| Other capital income (bonds, funds, shares, derivatives, crypto) | **27.5% KESt** | § 27a(1) Z 2 EStG; foreign-bank interest generally 27.5% via self-assessment unless paid via AT bank |
| **Royalties** (*Lizenzgebühren*) to non-residents | **20% Abzugsteuer** (§ 99 EStG) | **0%** under **EU Interest & Royalties Directive** (§ 99a EStG) for ≥ 25% associated EU companies (1-yr holding); treaty relief applies under DTA (**ZS-QU2** / **ZS-RD1**) |
| Non-resident artists, athletes, lectures, board fees, consulting | **20% Abzugsteuer** (§ 99 EStG) | **25%** on net basis optional for EU/EEA recipients; remitted by **15th of following month** |
| Intercompany interest (non-bank) | **0%** | No general domestic WHT on arm's-length corporate loan interest (unless real-estate backed under limited tax liability) |

### 2.4 Local, Transaction & Digital Taxes

| Tax | 2026 Rate / Base | Deadlines & key rules |
| --- | --- | --- |
| **Kommunalsteuer** (Municipal payroll tax) | **3.00%** of gross monthly payroll | Small-business rule: if monthly payroll ≤ **€1,460**, deduct **€1,095** allowance. Self-assessed monthly, due **15th of following month** to municipality. Annual electronic return due **31 March N+1** via FinanzOnline |
| **U-Bahn-Steuer** (*Dienstgeberabgabe Wien*) | **€2.00 / commenced week / employee** | **Vienna only**; applies to employment > 10 hrs/week (exemptions for employees ≥ 55 yrs under qualifying rules) |
| **Grunderwerbsteuer** (GrESt — Real Estate Transfer Tax) | **3.5%** standard (*Entgelt*) | Family/gratuitous transfers use progressive band on *Grundstückswert*: **0.5%** (≤ €250k) / **2.0%** (next €150k) / **3.5%** (> €400k). **Share Deals (from 1 Jul 2025, BBG 2025):** **75%** threshold (down from 95%), **7-year** look-back (up from 5), indirect chains captured, **3.5% of fair market value** (*gemeiner Wert*) for *Immobiliengesellschaften* (0.5% of *Grundstückswert* for non-real-estate companies). Plus **1.1%** land registry fee (*Eintragungsgebühr*; temporary first-home exemption rules apply where eligible) |
| **Grundsteuer** (Municipal property tax) | `Einheitswert × Steuermesszahl × Hebesatz` (max **500%**) | Ground A (agri/forestry) & B (residential/commercial) based on historic assessed values (*Einheitswert*). Municipalities typically levy maximum **500%** *Hebesatz*. Due quarterly (**15 Feb, 15 May, 15 Aug, 15 Nov**) if > €75/yr; else annually on 15 May |
| **Digitalsteuer** (Austrian DST — *DiStG 2020*) | **5%** on Austrian online advertising revenue | Applies only if **both**: worldwide turnover **≥ €750M** **AND** Austrian online advertising turnover **≥ €25M** per FY. Monthly self-assessment due **15th of the 2nd following month** to FAG |
| **Stiftungseingangssteuer** (Foundation entry tax) | **3.5%** (raised from 2.5% on **1 Jan 2026**) | Gratuitous transfers to private foundations (*Privatstiftungen*); 25% punitive rate in non-transparent/no-assistance cases |

### 2.5 Statutory Accounting, Audit & Retention (UGB / IFRS)

- **Governing standard:** Austrian Commercial Code (**UGB**, Book 3) for standalone statutory financial statements of all GmbH, FlexCo, AG, and *GmbH & Co. KG* entities. **IFRS** is mandatory for consolidated statements of publicly traded companies (optional for non-listed consolidated groups; **not** permitted as substitute for standalone UGB statements).
- **Double-entry threshold (§ 189 UGB):** Mandatory *Rechnungslegungspflicht* for sole traders/partnerships exceeding **€700,000** turnover in two consecutive years (immediate if **> €1,000,000** in one year). Always mandatory for corporations (GmbH, FlexCo, AG) and *GmbH & Co. KG*.

#### UGB § 221 Size Thresholds (2026 — per UGB-SchweVO, BGBl. II Nr. 318/2024)

Classification changes when **at least 2 of 3** criteria are exceeded/fallen below on **two consecutive balance sheet dates** (applicable for FYs starting ≥ 1 Jan 2024):

| Size Class | Balance sheet total | Net turnover (12 mo) | Avg FTEs | Statutory audit (*Abschlussprüfung*) |
| --- | --- | --- | --- | --- |
| **Micro** (*Kleinstkapitalgesellschaft*, § 221(1a)) | ≤ **€450,000** | ≤ **€900,000** | ≤ **10** | Exempt (unless mandatory by law) |
| **Small** (*Kleine*, § 221(1)) | ≤ **€6,250,000** | ≤ **€12,500,000** | ≤ **50** | Exempt for GmbH/FlexCo without mandatory supervisory board; **mandatory for all AGs** |
| **Medium** (*Mittelgroße*, § 221(2)) | ≤ **€25,000,000** | ≤ **€50,000,000** | ≤ **250** | **Mandatory** |
| **Large** (*Große*, § 221(3)) | > **€25,000,000** | > **€50,000,000** | > **250** | **Mandatory** (PIEs always classed Large) |

*(Note: Consolidated exemptions under § 246 UGB were uplifted proportionally.)*

- **Firmenbuch filing deadline (§ 277 UGB):** Statutory financial statements must be submitted electronically to the Commercial Register (*Firmenbuchgericht*) within **9 months** after balance sheet date (e.g., **30 September 2027** for FY ending 31 Dec 2026). Late filing triggers automatic coercive penalties (*Zwangsstrafen*) starting at €700 per director and per company (escalating every 2 months).
- **Statutory retention (§ 132 BAO / § 212 UGB):**
  - **7 years** from end of the calendar year for books, vouchers, invoices, electronic accounting data, and payroll accounts.
  - **12 years** for certain real-estate input-VAT adjustment records (generally superseded by 22 years for property used for residential/long-term adjustment periods).
  - **22 years** for real estate records subject to extended § 12(10) UStG input-VAT adjustment periods (used for real estate acquired/constructed/majorly renovated after 31 Mar 2012).
  - Extended automatically while tax/court proceedings or appeals are pending.

### 2.6 E-Invoicing, Fiscalization & Audit Exports

| Mechanism | Scope & technical format | Key requirements / thresholds |
| --- | --- | --- |
| **B2G E-Invoicing** (*e-rechnung.gv.at*) | Mandatory for **all federal public administration** invoices | **ebInterface 6.1** XML (EN 16931-aligned, maintained by AUSTRIAPRO/WKO) or **Peppol BIS Billing 3.0** XML. Order reference (*Auftragsreferenz*) & `DocumentType` required; delivered via USP / Peppol |
| **B2B E-Invoicing** | Voluntary in 2026 (mutual recipient consent) | PDF or structured XML (`ebInterface 6.1` / Peppol). Monitor EU ViDA phased rollout post-2028/2030 |
| **RKSV** (*Registrierkassensicherheitsverordnung*) | Cash register security & tamper-protection | Mandatory if annual net turnover **≥ €15,000** **AND** net cash/card/mobile-pay/voucher turnover **> €7,500** (*Kalte-Hände* outdoor exemption raised to **€45,000 net** from 2026). Certified SSCD (*Signaturerstellungseinheit*), chained cryptographic signatures, QR code on receipt (**digital receipt permitted from 1 Oct 2026**), **FinanzOnline** registration, mandatory *Startbeleg* & annual *Jahresbeleg* check, encrypted *Datenerfassungsprotokoll* (DEP) export |
| **SAF-T Austria** (`SAF-T_AT` XML) | On-demand tax audit export (§§ 131, 132 BAO; BMF 2009 decree) | **No periodic filing.** Must be generated on request during BMF/VAT audits. Contains `Header`, `MasterFiles` (GeneralLedgerAccounts, Customers, Suppliers), `GeneralLedgerEntries`, and `SourceDocuments` |
| **BMD / RZL CSV Dialect** | De facto accountant interchange format | **Semicolon (`;`)** delimited CSV (Windows-1252 / UTF-8 BOM depending on import profile), **comma (`,`)** decimal separator, Austrian **EKR** (*Einheitskontenrahmen*) account numbers, tax codes (*Steuercode* e.g. `20`, `10`, `13`, `049`/4.9% pending firm mapping), `Belegnr`, `Buchdatum`, `Belegdatum`, `Sollkonto`, `Habenkonto`, `Betrag`, `Text` (no raw `;` or newlines in description), linked PDF filename column for BMD NTCS auto-attachment |

---

## 3. Personal Taxes & Employment

### 3.1 Tax Residency & Scope

- **Unlimited tax liability (*unbeschränkte Steuerpflicht*, § 1(2) EStG):** Triggered by either a **domicile (*Wohnsitz*)** at one's disposal in Austria **OR** **habitual abode (*gewöhnlicher Aufenthalt*)** — automatically met upon **> 183 days** (6 months) continuous presence (short temporary interruptions ignored). Taxes **worldwide income**.
- **Limited tax liability (*beschränkte Steuerpflicht*, § 1(3) EStG):** Non-residents taxed on **Austrian-source income** only (§ 98 EStG).

### 3.2 Personal Income Tax (*Einkommensteuer* — ESt) & *Lohnsteuer* (LSt)

#### Progressive Tax Brackets — 2026 (In Force) vs. 2027 (Enacted)

Under the statutory abolition of bracket creep (*Kalte Progression*, § 33a EStG), the first five thresholds are indexed annually by two-thirds of rolling inflation (**+1.733%** for 2026; **+2.2666%** for 2027 under **BGBl. II Nr. 260/2026**). The remaining one-third was suspended for budget consolidation.

| Marginal Rate | 2026 Annual Taxable Income | 2026 Cumulative Tax at Upper Bound | 2027 Annual Taxable Income *(enacted)* |
| --- | --- | --- | --- |
| **0%** | €0 – **€13,539** | €0.00 | €0 – **€13,846** |
| **20%** | €13,539.01 – **€21,992** | €1,690.60 | €13,846.01 – **€22,491** |
| **30%** | €21,992.01 – **€36,458** | €6,030.40 | €22,491.01 – **€37,285** |
| **40%** | €36,458.01 – **€70,365** | €19,593.20 | €37,285.01 – **€71,960** |
| **48%** | €70,365.01 – **€104,859** | €36,150.32 | €71,960.01 – **€107,236** |
| **50%** | €104,859.01 – **€1,000,000** | €483,720.82 | €107,236.01 – **€1,000,000** |
| **55%** *(temp. to 2029)* | > **€1,000,000** | — | > **€1,000,000** |

#### Key 2026 Personal Deductions & Tax Credits

| Item | 2026 Amount | Notes |
| --- | --- | --- |
| *Werbungskostenpauschale* (standard employee expense allowance) | **€132 / year** | Automatically built into monthly LSt tables |
| *Verkehrsabsetzbetrag* (VAB — commuter/employee tax credit) | **€496 / year** *(2027: **€508**)* | Deducted directly from tax due for all active employees. **Zuschlag zum VAB:** up to **€804 / year** (phased out linearly between **€19,761 – €30,259** taxable income) |
| *Alleinverdiener-* / *Alleinerzieherabsetzbetrag* (AVAB/AEAB) | **€612** (1 child) / **€828** (2 children) / **+€273** per additional child | Single-earner / single-parent credit (2026); linked to *Familienbeihilfe* |
| *Familienbonus Plus* (child < 18) | **€2,000.16 / year** (€166.68/mo) | Direct euro-for-euro tax credit (conditions: Austrian *Familienbeihilfe*) |
| *Familienbonus Plus* (child ≥ 18) | **€700.08 / year** (€58.34/mo) | While *Familienbeihilfe* is drawn |
| *Gewinnfreibetrag* (§ 10 EStG, self-employed/partners) | **15% up to €33,000** (max **€4,950** automatic *Grundfreibetrag*) | Investment-based tier applies to profits above €33,000 (4-year holding) |
| **Annual filings — Forms L1 & E1** | **30 June N+1** (FinanzOnline) / **31 Mar N+2** (tax advisor) | **L1** (*Arbeitnehmerveranlagung*, voluntary claim window: **5 years**); **E1** (full income tax return for self-employed/mixed income; mandatory if non-wage income > €730/yr) |

#### 13th & 14th Month Special Payments (*Sonderzahlungen*, § 67 EStG)

Most Austrian employees receive 14 payments/year under their *Kollektivvertrag* (*Urlaubszuschuss* + *Weihnachtsremuneration*). Within the ***Jahressechstel*** (= ⅙ of annual regular gross pay, i.e., 2 monthly salaries), taxable *Sonderzahlungen* (gross SZ **minus** employee SZ SV contributions) are taxed at flat preferential rates instead of the progressive tariff:

| Band (cumulative taxable SZ after SV) | 2026 Tax Rate | Notes |
| --- | --- | --- |
| First **€620** | **0%** (tax-free allowance) | Applied to first qualifying special payment (typically 13th) |
| Next **€24,380** (€620.01 – €25,000) | **6%** | Standard rate covering most employees |
| Next **€25,000** (€25,000.01 – €50,000) | **27%** | Mid-high special payments |
| Next **€33,333** (€50,000.01 – €83,333) | **35.75%** | High special payments |
| Above **€83,333** | **Progressive tariff** | Regular ESt marginal rate |
| **Freigrenze (de minimis)** | **€2,615** (*Jahressechstel* 2026; **2027: €2,675**) | If total *Jahressechstel* ≤ €2,615 (2027: ≤ €2,675), no flat LSt is withheld |

### 3.3 Self-Employed (*Einzelunternehmer / Freiberufler*)

| Regime | 2026 Threshold / Rate | Notes |
| --- | --- | --- |
| **Einnahmen-Ausgaben-Rechnung** (cash-basis P&L) | Turnover **≤ €700,000** (2 consecutive yrs) | Above €700k (2 yrs) or €1M (1 yr): mandatory double-entry *Bilanzierung* (UGB § 189). Liberal professions (*Freiberufler*) remain exempt from mandatory UGB double-entry regardless of turnover |
| **Basispauschalierung** (§ 17(1) EStG) — **2026 uplift** | Prior-year turnover **≤ €420,000** (2025: €320k) | **15%** general flat-rate expenses (max **€63,000**; 2025: 13.5% / €43,200); **6%** class (max **€25,200**) applies to **consulting, asset management, supervisory boards, >25% shareholders, lecturers/teachers, scientists, and writers** *(not general artists)*. Plus actual goods, wages, subcontractors, SVS contributions, *Arbeitsplatzpauschale*, & *Grundfreibetrag*. **Ordinary *Reisekosten* are included inside the flat rate** (only client-reimbursed travel passes through). Flat-rate input VAT option: **1.8%** of net turnover |
| **Kleinunternehmerpauschalierung** (§ 17(3a) EStG) | Turnover **≤ €55,000** (VAT-exempt threshold) | **45%** flat-rate expenses (trade/goods/production, **max €24,750**) or **20%** (services, **max €11,000**). Plus actual SVS contributions, *Arbeitsplatzpauschale*, & *Grundfreibetrag* |

#### SVS Social Insurance (*GSVG / FSVG* — 2026)

| Component | 2026 Rate / Fixed Amount | Notes |
| --- | --- | --- |
| **PV** (*Pensionsversicherung*) | **18.50%** (GSVG) / **20.00%** (certain FSVG) | Deductible business expense |
| **KV** (*Krankenversicherung*) | **6.80%** | Deductible business expense |
| **Selbständigenvorsorge** (*Abfertigung Neu*) | **1.53%** | Mandatory occupational severance savings |
| **Total proportional rate (GSVG)** | **26.83%** | Applied to profit (added back SVS) capped at HBG |
| **UV** (*Unfallversicherung*) | **€12.95 / month** (€155.40 / year) | Flat amount independent of income (note: some schedules round monthly to €12.96) |
| **Minimum contribution base** (*Mindestbeitragsgrundlage*) | **€551.10 / mo** (€6,613.20 / yr) | Also the mandatory-insurance floor for *Neue Selbständige* |
| **Maximum contribution base** (*Höchstbeitragsgrundlage*) | **€8,085.00 / mo** (€97,020.00 / yr) | Higher than ASVG employee cap (€6,930/mo × 14 = €97,020/yr total parity) |
| **Min / Max monthly contribution (incl. UV)** | ~**€160.81 / mo** min · ~**€2,182.16 / mo** (incl. UV) max | Provisional prepayments adjusted retroactively once E1 tax assessment issued |

### 3.4 Employment & Social Security (*ÖGK / ASVG* — 2026)

Austria has **no statutory national minimum wage** (one of five EU states without one); pay floors are governed by industry **Kollektivverträge** (collective bargaining agreements).

#### Key 2026 Thresholds & Ceilings (ASVG / ÖGK)

| Parameter | 2026 Value |
| --- | --- |
| **Aufwertungszahl** (revaluation factor) | **1.073** |
| **Geringfügigkeitsgrenze** (marginal employment threshold) | **€551.10 / month** *(frozen at 2025 level under BBG)* |
| **Dienstgeberabgabe (DGA)** trigger (total marginal payroll/employer) | **> €826.65 / month** → exact single flat employer levy **20.50%** (**19.40%** Dienstgeberabgabe + **1.10%** UV); self-insurance option for marginal worker: **€83.49 / mo** |
| **Höchstbeitragsgrundlage** (HBG) — regular monthly | **€6,930.00 / month** (**€231.00 / day**) |
| **Höchstbeitragsgrundlage** — *Sonderzahlungen* (annual) | **€13,860.00 / year** |
| **Höchstbeitragsgrundlage** — *freie Dienstnehmer* w/o SZ | **€8,085.00 / month** |

#### Social Security & Payroll Levy Rates (2026 — Angestellte & Arbeiter)

| Component | Employee (DN) Regular | Employee (DN) SZ | Employer (DG) Regular | Employer (DG) SZ |
| --- | --- | --- | --- | --- |
| **KV** (*Krankenversicherung*) | 3.87% | 3.87% | 3.78% | 3.78% |
| **PV** (*Pensionsversicherung*) | 10.25% | 10.25% | 12.55% | 12.55% |
| **UV** (*Unfallversicherung*) | 0.00% | 0.00% | 1.10% | 1.10% |
| **AV** (*Arbeitslosenversicherung*) * | 2.95% | 2.95% | 2.95% | 2.95% |
| **IE** (*Insolvenzentgeltsicherung*) | 0.00% | 0.00% | 0.10% | 0.10% |
| **WF** (*Wohnbauförderungsbeitrag*) ** | **0.50%** (Vienna: **0.75%**) | 0.00% | **0.50%** (Vienna: **0.75%**) | 0.00% |
| **AK** (*Arbeiterkammerumlage*) | **0.50%** | 0.00% | 0.00% | 0.00% |
| **Subtotal ÖGK SV (outside Vienna)** | **18.07%** | **17.07%** | **20.98%** | **20.48%** |
| **Subtotal ÖGK SV (Vienna, from 1 Jan 2026)** | **18.32%** | **17.07%** | **21.23%** | **20.48%** |

*\* **Low-income AV reduction (§ 2a AMPFG, 2026):** ≤ €2,225/mo = **0%** DN; €2,225.01–€2,427 = **1%**; €2,427.01–€2,630 = **2%**; > €2,630 = **2.95%**.*
*\*\* **Vienna WBF:** Effective 1 Jan 2026, Vienna raised WBF from 1.00% to 1.50% (0.75% DN + 0.75% DG); all other 8 states remain 0.50% + 0.50%.*

#### Additional Employer Non-SV Payroll Levies (Uncapped on Total Gross Pay)

| Levy | 2026 Rate | Notes / Due date |
| --- | --- | --- |
| **BV / BMSVG** (*Abfertigung Neu*) | **1.53%** | Mandatory from month 2 of employment (also on marginal workers) |
| **DB** (*Dienstgeberbeitrag zum FLAG*) | **3.70%** | Exempt for employees > age 60; small-payroll allowance applies (≤ €1,460/mo payroll deduct €1,095) |
| **DZ** (*Zuschlag zum DB* — WK-Umlage 2) | **0.31% – 0.40%** by state | 2026 rates: **B** 0.40%, **K** 0.37%, **NÖ** 0.33%, **OÖ** 0.31%, **S** 0.35%, **St** 0.34%, **T** 0.39%, **V** 0.33%, **W** 0.36%. Same age-60 & small-payroll exemptions as DB |
| **Kommunalsteuer** | **3.00%** | Municipal payroll tax; same small-payroll allowance. Monthly due **15th of following month** |
| **U-Bahn-Steuer** *(Vienna only)* | **€2.00 / week / employee** | > 10 hrs/week |

- **Monthly payroll reporting:** **mBGM** (*monatliche Beitragsgrundlagenmeldung*) via ELDA to ÖGK, **wage tax (LSt)**, **DB/DZ**, and **Kommunalsteuer** are all ordinarily due on the **15th of the following month**. Registration (*Anmeldung*) **before** work starts; deregistration (*Abmeldung*) within **7 days** after compulsory insurance ends.

### 3.5 Investments, Capital Gains, Real Estate & Crypto

| Asset / Income | 2026 Tax Rate | Key Rules |
| --- | --- | --- |
| Dividends, shares, bonds, ETFs, funds, derivatives | **27.5% KESt** | No general capital gains holding-period exemption (post-2011 *Neuvermögen*) |
| Bank deposit interest (domestic banks) | **25% KESt** | Savings/giro/term deposits |
| **Crypto-assets** (*Kryptowährungen*, § 27b EStG) | **27.5% KESt** | Crypto-to-crypto swaps are **tax-free** (taxed only on swap to fiat, goods, or services); weighted-average cost (*Gleitender Durchschnitt*); mandatory domestic withholding by Austrian CASPs. **DAC8 / Krypto-MPfG effective 1 Jan 2026** mandates automated CASP reporting to BMF |
| **Real Estate** (*ImmoESt*, § 30 EStG) | **30%** flat | Applies to private & corporate real-estate gains (*Neuvermögen* post-31 Mar 2002; *Altvermögen* effective 4.2% or 18% of proceeds if reclassified after 1987). Main-residence & builder exemptions available. **New from BBG 2025 (§ 30(6a) EStG):** ***Umwidmungszuschlag*** applies a **+30% uplift to positive rezoned-land income** (resulting in **39% effective tax** at 30% ImmoESt — *not* +30pp rate!), applies **only** to **rezoning after 31 Dec 2024** and **disposals after 30 Jun 2025**, and **only to *Grund und Boden* (land)** |

### 3.6 Wealth, Inheritance & Gift Tax

- **Wealth tax (*Vermögensteuer*):** **None** (abolished 1994).
- **Inheritance & gift tax (*Erbschafts- und Schenkungssteuer*):** **None** (expired 1 August 2008). Large gifts trigger **gift notification (*Schenkungsmeldung*, § 121a BAO)** within 3 months (thresholds: €50,000/yr between relatives; €15,000/5 yrs between unrelated parties). Real estate transfers trigger **GrESt** instead.

### 3.7 Expat Relief (*Zuzugsbegünstigung*, § 103 EStG)

| Variant | Target group | Benefit | Procedural deadline |
| --- | --- | --- | --- |
| **§ 103(1) EStG** (*Beseitigung steuerlicher Mehrbelastungen*) | Researchers, scientists, artists, athletes whose relocation is in the public interest | Flat/average tax relief eliminating extra tax burden on **foreign-source income** for up to **5 years** (re-application possible up to 10 years) | Strict **6-month** application deadline after relocating centre of vital interests to FAÖ |
| **§ 103(1a) EStG** (*Zuzugsfreibetrag*) | Researchers & scientists relocating to Austria | **30% tax-free allowance** on tariff-taxed scientific income for **5 years** | Same **6-month** deadline; incompatible with simultaneous § 103(1) relief for same income |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `AtCountryFinanceHandler` Parameter Table (FY 2026 / 2027)

| Parameter Key | Type | Value (2026) | Notes / Validation |
| --- | --- | --- | --- |
| `countryCode` | `string` | `"AT"` | ISO 3166-1 alpha-2 |
| `currency` | `string` | `"EUR"` | 2 minor units |
| `taxAuthorityPortal` | `string` | `"FinanzOnline"` | `finanzonline.bmf.gv.at` |
| `validators.uid` | `RegExp` | `/^ATU\d{8}$/` | + AT mod-10 check digit |
| `validators.uidEuSme` | `RegExp` | `/^ATU\d{8}-EX$/` | EU SME scheme ID |
| `validators.steuernummer` | `RegExp` | `/^\d{2}[ \-]?\d{3}[/]?\d{4}$/` | Normalise to 9 digits |
| `validators.firmenbuchnummer` | `RegExp` | `/^(?:FN\s*)?\d{1,6}[a-z]$/` | Weights `[6,4,14,15,10,1] mod 17` → `abdfghikmpstvwxyz` |
| `validators.svnr` | `RegExp` | `/^\d{4}\s?\d{6}$/` | Weights `[3,7,9,0,5,8,4,2,1,6] mod 11 == d[3]` |
| `vat.rates` | `object` | `{ standard: 0.20, reduced13: 0.13, reduced10: 0.10, basicFood: 0.049, jungholzMittelberg: 0.19, zero: 0 }` | `basicFood` effective `2026-07-01` (BGBl. I Nr. 37/2026) |
| `vat.smallBusinessThresholdGross` | `number` | `55000` | Tolerance `60500` (10%); EU SME cap `100000` |
| `vat.uvaMonthlyThreshold` | `number` | `100000` | Prior-year turnover; due 15th of M+2 |
| `vat.intrastat` | `object` | `{ arrivals: 5000000, dispatches: 1200000 }` | Due 10th working day of M+1 |
| `vat.jungholzMittelbergPostcodes` | `string[]` | `["6691", "6991", "6992", "6993"]` | Applies 19% only when **supplier** is established there |
| `cit.rate` | `number` | `0.23` | KöSt (*Privatstiftung Zwischensteuer*: `0.275` from 2026-01-01) |
| `cit.minTax` | `object` | `{ gmbh: 500, flexco: 500, ag: 3500, bankInsurer: 5452 }` | Quarterly instalments (`÷ 4`) |
| `cit.lossCarryforwardCap` | `number` | `0.75` | Unlimited years |
| `cit.rdCreditRate` | `number` | `0.14` | *Forschungsprämie* (Form E 108c) |
| `cit.pillarTwoThreshold` | `number` | `750000000` | MinBestG 15% ETR |
| `cit.k1Deadlines` | `object` | `{ self: "N+1-06-30", advisorQuota: "N+2-03-31" }` | Quarterly prepayments: 15 Feb/May/Aug/Nov |
| `wht` | `object` | `{ dividendIndividual: 0.275, dividendCorporate: 0.23, bankInterest: 0.25, royaltyNonResident: 0.20, crypto: 0.275, immoESt: 0.30 }` | EU Directives → 0% where eligible |
| `pit.brackets2026` | `array` | `[[13539,0],[21992,0.20],[36458,0.30],[70365,0.40],[104859,0.48],[1000000,0.50],[null,0.55]]` | Effective `2026-01-01` |
| `pit.brackets2027` | `array` | `[[13846,0],[22491,0.20],[37285,0.30],[71960,0.40],[107236,0.48],[1000000,0.50],[null,0.55]]` | Enacted BGBl. II Nr. 260/2026 |
| `pit.werbungskostenpauschale` | `number` | `132` | Auto-applied in LSt table |
| `pit.verkehrsabsetzbetrag` | `object` | `{ base2026: 496, base2027: 508, zuschlagMax: 804, zuschlagTaperStart: 19761, zuschlagTaperEnd: 30259 }` | Annual direct tax credit; AVAB/AEAB: `{ oneChild: 612, twoChildren: 828, perExtraChild: 273 }` |
| `pit.familienbonusPlus` | `object` | `{ under18: 2000.16, over18: 700.08 }` | Annual per child |
| `pit.sonderzahlungen` | `object` | `{ exempt: 620, band1Upper: 25000, band1Rate: 0.06, band2Upper: 50000, band2Rate: 0.27, band3Upper: 83333, band3Rate: 0.3575, freigrenze2026: 2615, freigrenze2027: 2675 }` | Per § 67 EStG inside *Jahressechstel* |
| `selfEmployed.basisPauschalierung` | `object` | `{ turnoverCap: 420000, generalRate: 0.15, generalMax: 63000, reducedRate: 0.06, reducedMax: 25200, inputVatFlatRate: 0.018 }` | Effective 2026; ordinary *Reisekosten* included in flat rate |
| `selfEmployed.kleinunternehmerPauschalierung` | `object` | `{ turnoverCap: 55000, goodsRate: 0.45, goodsMax: 24750, servicesRate: 0.20, servicesMax: 11000 }` | Paired with § 6(1) Z 27 UStG |
| `sv.svs2026` | `object` | `{ minMonthly: 551.10, maxMonthly: 8085.00, pv: 0.185, kv: 0.068, bv: 0.0153, uvMonthlyFixed: 12.95, maxMonthlyTotalInclUv: 2182.16 }` | GSVG |
| `payroll.oegk2026` | `object` | `{ geringfuegigMonthly: 551.10, dgaTriggerMonthly: 826.65, dgaRateInclUv: 0.205, dgaBaseRate: 0.194, dgaUvRate: 0.011, hbgMonthly: 6930.00, hbgDaily: 231.00, hbgAnnualSZ: 13860.00, dnReg: 0.1807, dnSZ: 0.1707, dgReg: 0.2098, dgSZ: 0.2048, wbfViennaEach: 0.0075, wbfOtherEach: 0.0050, bv: 0.0153, db: 0.0370, kommSt: 0.0300, ubahnViennaWeekly: 2.00 }` | State DZ map: `{ B:0.0040, K:0.0037, NOE:0.0033, OOE:0.0031, S:0.0035, ST:0.0034, T:0.0039, V:0.0033, W:0.0036 }` |
| `payroll.avLowIncomeTiers` | `array` | `[[2225,0],[2427,0.01],[2630,0.02],[null,0.0295]]` | Employee AV share (§ 2a AMPFG) |
| `payroll.paymentsPerYear` | `number` | `14` | Default Austrian *Kollektivvertrag* convention |
| `accounting.ugbThresholds` | `object` | `{ micro:[450000,900000,10], small:[6250000,12500000,50], medium:[25000000,50000000,250] }` | `[balanceSheet, turnover, fte]`, 2-of-3 × 2 yrs |
| `accounting.retentionYears` | `object` | `{ standard: 7, propertyLong: 22 }` | § 132 BAO / § 12(10) UStG |
| `accounting.firmenbuchDeadlineMonths` | `number` | `9` | § 277 UGB |
| `exports.dialects` | `array` | `["SAF-T_AT_XML", "BMD_CSV_SEMICOLON", "RZL_CSV", "EBINTERFACE_6_1", "PEPPOL_BIS_3"]` | Exported as draft working papers; FinanzOnline filing requires explicit receipt |

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity & Assumptions:**
- **Company:** Example Austrian GmbH, VAT-registered (monthly UVA), domiciled in **Lower Austria (Niederösterreich)** (baseline federal SV rates: WBF 0.50%/0.50%, DZ 0.33%; *Vienna 2026 delta shown separately below*).
- **Employee:** 1 full-time *Angestellter* (< 60 yrs, no children), annual gross **€56,000.00 in 14 payments** (€4,000.00/payment). Below 2026 HBG (€6,930/mo; €13,860/yr SZ) and above AV threshold (€2,630/mo). *Jahressechstel* = `€48,000.00 ÷ 6 = €8,000.00` (all SZ fit inside).
- **Revenue & P&L:** Net domestic B2B revenue **€200,000.00** (all at 20% USt); total employment cost **€72,502.40**; other VAT-bearing operating expenses **€27,497.60** (all at 20% USt) → **Pre-tax corporate profit = €100,000.00**. Full after-tax profit distributed as dividend to sole Austrian resident individual shareholder.

#### A. Employee Payroll Breakdown (Annual — 14 Payments)

| Component | Calculation | Amount (€) |
| --- | --- | --- |
| Regular gross (12 × €4,000.00) | `12 × 4,000.00` | 48,000.00 |
| Special payments gross (13th + 14th) | `2 × 4,000.00` | 8,000.00 |
| **Total Gross Salary** | | **56,000.00** |
| Less: Employee SV — regular (18.07%) | `12 × (4,000.00 × 0.1807 = 722.80)` | −8,673.60 |
| Less: Employee SV — SZ (17.07%, no WF/AK) | `2 × (4,000.00 × 0.1707 = 682.80)` | −1,365.60 |
| **Total Employee SV** | | **−10,039.20** |
| Regular taxable base (*after €132 WKP*) | `48,000.00 − 8,673.60 − 132.00` | 39,194.40 |
| — Band 0% (€0 – €13,539) | `13,539.00 × 0.00` | 0.00 |
| — Band 20% (€13,539 – €21,992) | `8,453.00 × 0.20` | 1,690.60 |
| — Band 30% (€21,992 – €36,458) | `14,466.00 × 0.30` | 4,339.80 |
| — Band 40% (€36,458 – €39,194.40) | `2,736.40 × 0.40` | 1,094.56 |
| Gross ESt on regular pay | `0 + 1,690.60 + 4,339.80 + 1,094.56` | 7,124.96 |
| Less: *Verkehrsabsetzbetrag* (2026) | | −496.00 |
| **Annual LSt — regular** | `7,124.96 − 496.00` *(€552.41/mo)* | **6,628.96** |
| 13th payment LSt (with €620 exempt) | `(4,000.00 − 682.80 − 620.00) × 0.06` | 161.83 |
| 14th payment LSt | `(4,000.00 − 682.80) × 0.06` | 199.03 |
| **Annual LSt — SZ** | `161.83 + 199.03` | **360.86** |
| **Total Employee Wage Tax (LSt)** | `6,628.96 + 360.86` | **−6,989.82** |
| **Employee Annual Net Pay** | `56,000.00 − 10,039.20 − 6,989.82` | **38,970.98** |

*Per-payslip check:* 12 regular months net **€2,724.79**/mo (€4,000.00 − €722.80 − €552.41; €0.04 annual rounding diff settled via *Aufrollung*/L1), 13th net **€3,155.37**, 14th net **€3,118.17**.

#### B. Employer Payroll On-Costs (Lower Austria Baseline)

| Component | Calculation | Amount (€) |
| --- | --- | --- |
| Employer SV — regular (20.98%) | `12 × (4,000.00 × 0.2098 = 839.20)` | 10,070.40 |
| Employer SV — SZ (20.48%, no WF) | `2 × (4,000.00 × 0.2048 = 819.20)` | 1,638.40 |
| BV / BMSVG (*Abfertigung Neu*, 1.53%) | `56,000.00 × 0.0153` | 856.80 |
| DB (*Dienstgeberbeitrag*, 3.70%) | `56,000.00 × 0.0370` | 2,072.00 |
| DZ (*WK-Umlage 2*, NÖ 0.33%) | `56,000.00 × 0.0033` | 184.80 |
| *Kommunalsteuer* (3.00%) | `56,000.00 × 0.0300` | 1,680.00 |
| **Total Employer On-Costs** | *29.47% on gross* | **16,502.40** |
| **Total Cost of Employment to GmbH** | `56,000.00 + 16,502.40` | **72,502.40** |

> **Vienna 2026 Delta (if seated in Vienna instead of NÖ):**
> - **Employee:** +0.25% WBF on €48,000 regular gross = **+€120.00 SV** (tax-deductible → saves **€48.00 LSt** at 40%) → Net pay decreases by **€72.00/yr** to **€38,898.98**.
> - **Employer:** +0.25% WBF (€120.00) + DZ 0.36% vs 0.33% (+€16.80) + *U-Bahn-Steuer* (52 wks × €2.00 = €104.00) = **+€240.80/yr** → Total on-costs **€16,743.20** (total cost **€72,743.20**).

#### C. GmbH Profit, VAT (UVA), KöSt & Dividend KESt

| Line | Calculation | Amount (€) |
| --- | --- | --- |
| **VAT (UVA) — Output USt (20%)** | `200,000.00 × 0.20` | 40,000.00 |
| **VAT (UVA) — Input *Vorsteuer* (20%)** | `27,497.60 × 0.20` | −5,499.52 |
| **Net VAT Payable (sum of 12 monthly UVAs)** | `40,000.00 − 5,499.52` | **34,500.48** |
| **P&L — Pre-Tax Profit (*EGT*)** | `200,000.00 − 72,502.40 − 27,497.60` | **100,000.00** |
| Less: **KöSt (23%)** *(exceeds €500 Mindest-KöSt)* | `100,000.00 × 0.23` | −23,000.00 |
| **Net Profit Available for Distribution** | `100,000.00 − 23,000.00` | **77,000.00** |
| Less: **Dividend KESt (27.5%)** | `77,000.00 × 0.275` | −21,175.00 |
| **Net Cash Dividend to Individual Shareholder** | `77,000.00 − 21,175.00` | **55,825.00** |
| **Combined Corporate + Dividend Effective Rate** | `(23,000.00 + 21,175.00) ÷ 100,000.00` | **44.18%** |

---

## 5. Official Sources & Verification Date

**Verified:** 2026-12-20

- **RIS — Consolidated Federal Legislation (`ris.bka.gv.at`):**
  - EStG 1988 (`10004570`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004570`
  - KStG 1988 (`10004569`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004569`
  - UStG 1994 (`10004873`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873`
  - BAO (`10003940`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10003940`
  - UGB (`10001702`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10001702`
  - MinBestG (`20012474`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20012474`
  - GrEStG 1987 (`10004531`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004531`
  - DiStG 2020 (`20010780`): `https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20010780`
  - Key amending acts referenced: **UGB-SchweVO** (`BGBl. II Nr. 318/2024`), **BBG 2025**, **BGBl. I Nr. 37/2026** (4.9% basic-food VAT, effective 1 Jul 2026), **Inflationsanpassungs-VO 2027** (`BGBl. II Nr. 260/2026`), **Krypto-MPfG** (DAC8, effective 1 Jan 2026).
- **BMF (`bmf.gv.at`):** Tax tariffs, *Kalte Progression*, KöSt, KESt, *Forschungsprämie*, MinBestG, SAF-T Austria, FinanzOnline, Digitalsteuer, Grundsteuer, *Werbungskostenpauschale* (`https://www.bmf.gv.at`).
- **USP (`usp.gv.at`):** UVA/ZM rules, accounting & retention, e-invoicing to federal government, *Kleinunternehmerregelung* & EU SME scheme, *Basispauschalierung*, payroll due dates, sickness pay (`https://www.usp.gv.at`).
- **ÖGK (`gesundheitskasse.at`):** 2026 ASVG contribution ceilings, Geringfügigkeitsgrenze, contribution rate schedules, mBGM & ELDA employer handbook (`https://www.gesundheitskasse.at`).
- **SVS (`svs.at`):** 2026 GSVG/FSVG minimum/maximum bases & accident insurance contribution (`https://www.svs.at`).
- **WKO (`wko.at`):** 2026 DB/DZ rates by federal state, *Kommunalsteuer*, *Basispauschalierung* 2025/2026, UGB § 221 thresholds, *Sonderzahlungen* (§ 67 EStG), ebInterface (`https://www.wko.at`).
- **Statistik Austria (`statistik.at`):** 2026 Intrastat thresholds & RTIC filing (`https://www.statistik.at`).
- **e-rechnung.gv.at:** Federal B2G e-invoicing portal, ebInterface 6.1 & Peppol specifications (`https://www.e-rechnung.gv.at`).

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated:
- Refined the 4.9% basic-foodstuffs basket (BGBl. I Nr. 37/2026, eff. 1 Jul 2026, Anlage 3 UStG): yoghurt KN `0403 20` (incl. with additions), chilled/frozen vegetables KN `0710`, wheat flour & wheat semolina KN `1101 00` / `1103 11` (not all flour), fruit **only** KN `0808` & `0809` (berries/citrus/bananas excluded), and bread composition exclusions.
- Fixed *Umwidmungszuschlag* (§ 30(6a) EStG): **+30% uplift to positive rezoned-land income** (effective 39% at 30% ImmoESt, not +30pp rate), limited to rezoning after 31 Dec 2024, disposals after 30 Jun 2025, and *Grund und Boden* only.
- Clarified *Basispauschalierung*: ordinary *Reisekosten* are included inside the flat rate (only client-reimbursed travel passes through), and the 6% class covers consulting/asset management/supervisory boards/>25% shareholders/lecturers/scientists/writers (not general artists).
- Locked marginal-employment levy above €826.65/mo at exact single rate **20.50%** (19.40% DGA + 1.10% UV).
- Added *Privatstiftung Zwischensteuer* raised **23% → 27.5%** from 1 Jan 2026 (§ 22(2)/§ 13 KStG).
- Added missing credits/caps and dates: *Zuschlag zum VAB* €804 (taper €19,761–€30,259), 2027 VAB €508 & § 67 *Freigrenze* €2,675, AVAB/AEAB €612/€828/+€273, *Kleinunternehmerpauschalierung* caps (20% max €11,000 / 45% max €24,750), RKSV digital receipt permitted from 1 Oct 2026, and SVS max ~€2,182.16 incl. UV.
