# EU27 + UK Statutory Exports, Filing Calendars & Official Registers (2026/2027)

> **Scope:** All 28 EU27 + UK jurisdictions (`AT, BE, BG, CY, CZ, DE, DK, EE, ES, FI, FR, GB, GR, HR, HU, IE, IT, LT, LU, LV, MT, NL, PL, PT, RO, SE, SI, SK`).  
> **Source baseline:** Grok-4.7-verified 2026/2027 statutory dossiers in [`docs/finance-research/legislation/{cc}.md`](legislation/README.md) (verified `2026-12-20`).  
> **Shared cross-border services:** EU VAT validation uses the **EU VIES REST API** (`https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number`, covers EU27 + Northern Ireland `XI`; `GB` uses HMRC). EU commercial register cross-lookup: **BRIS** (e-Justice Portal). Legal Entity Identifiers: **GLEIF API** (free, CC0).

### Register API Tier Legend
- `auto_api (free/public)` — Live unauthenticated REST/JSON/XML API or free bulk feed.
- `auto_api (keyed/free)` — Official API requiring free registration/API key/OAuth token.
- `auto_api (keyed/paid)` — Official institutional/per-query API or paid data package.
- `manual_portal / agent_check` — No free live public REST API for raw entity data; web lookup or certified intermediary required.

---

## 28-Country Quick Index

| CC | Country | CCY | VAT Return Due | Primary Ledger / CTC Export | Primary Company Register | API Tier | Annual Accounts Due | DAC8 / CARF 1st Filing |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [`AT`](#at--austria) | Austria | `EUR` | 15th M+2 | `SAF-T_AT` XML (audit) · `ebInterface 6.1` (B2G) | Firmenbuch | `manual_portal / agent_check` | 9 mo post-FYE | 2027 (Krypto-MPfG) |
| [`BE`](#be--belgium) | Belgium | `EUR` | 20th M / 25th Q | Peppol BIS 3.0 UBL (B2B mandatory 2026) | KBO / BCE + NBB CBSO | `auto_api (keyed/free)` | ≤7 mo (30d post-AGM) | 2027 (MyMinfin XML) |
| [`BG`](#bg--bulgaria) | Bulgaria | `EUR` | 14th M+1 | `DEKLAR`/`PRODAGBI`/`POKUPKI.TXT` + `SAF-T BG` XML | TRRYULNC (Registry Agency) | `auto_api (free/public)` bulk / `manual_portal` live | 30 Sep (dormant/NSI 30 Jun) | 30 Jun 2027 |
| [`CY`](#cy--cyprus) | Cyprus | `EUR` | 10th M+2 (Q) | TFA VAT/VIES XML · Peppol BIS 3.0 (B2G) | DRCIP | `auto_api (free/public)` CKAN / `manual_portal` live | HE32 +28d of ref date | 30 Jun 2027 |
| [`CZ`](#cz--czechia) | Czechia | `CZK` | 25th M+1 | `DPHKH1` XML (KH) · `ISDOC 6.0.2` | OR / ARES | `auto_api (free/public)` | ≤12 mo (30d post-AGM) | 2027 (EU DAC8) |
| [`DE`](#de--germany) | Germany | `EUR` | 10th (+1m ext.) | `DATEV EXTF` CSV · `XRechnung`/`ZUGFeRD` | Handelsregister / Unternehmensreg. | `manual_portal / agent_check` | 12 mo (4 mo listed) | 31 Jul 2027 |
| [`DK`](#dk--denmark) | Denmark | `DKK` | 25th M / Q2–3 3rd | `SAF-T DK` XML · `OIOUBL 2.1`/Peppol | CVR (Datafordeleren) | `auto_api (keyed/free)` | 6 mo (4 mo Class D) | 31 Jan 2027 |
| [`EE`](#ee--estonia) | Estonia | `EUR` | 20th M+1 | `KMD INF` XML (XBRL GL 1 Apr 2027) | Äriregister (RIK) | `auto_api (keyed/free)` | 6 mo post-FYE | 30 Jun 2027 |
| [`ES`](#es--spain) | Spain | `EUR` | 20th Q / 30th M | `SII` XML · `Facturae 3.2.2` · `Veri*Factu` (2028) | Registro Mercantil / BORME | `manual_portal / agent_check` | 30 Jul (1m post-AGM) | 2027 (EU DAC8) |
| [`FI`](#fi--finland) | Finland | `EUR` | 12th M+2 | `Finvoice 3.0` / `TEAPPSXML 3.0` / Peppol | PRH / YTJ | `auto_api (free/public)` | 8 mo post-FYE | 2027 (Vero XML) |
| [`FR`](#fr--france) | France | `EUR` | 15th–24th M+1 | 18-col pipe `FEC` `.txt` · PA e-inv (Sep 2026) | INPI RNE / Annuaire | `auto_api (free/public)` | 1–2 mo post-AGM (6+2) | 2027 (DGFiP) |
| [`GB`](#gb--united-kingdom) | United Kingdom | `GBP` | 1m + 7d | HMRC MTD VAT JSON · iXBRL | Companies House | `auto_api (keyed/free)` | 9 mo (6 mo PLC) | 31 May 2027 |
| [`GR`](#gr--greece) | Greece | `EUR` | Last work day M+1 | `myDATA` XML (`v1.0.12` / `v2.0.2`) + `ΥΠΑΗΕΣ` | GEMI | `auto_api (keyed/free)` | 20d post-AGM (10 Sep) | 2027 (AADE) |
| [`HR`](#hr--croatia) | Croatia | `EUR` | Last day M+1 | `Fiskalizacija 2.0` UBL `HR-CIUS` + KPD 2025 | Sudski registar | `auto_api (free/public)` | 30 Apr stat / 30 Jun pub | 2027 (EU DAC8) |
| [`HU`](#hu--hungary) | Hungary | `HUF` | 20th M+1 | `Online Számla v3.0` XML · NAV Audit XML | e-Cégjegyzék | `manual_portal / agent_check` | 5 mo (31 May) | ~31 Mar 2027 |
| [`IE`](#ie--ireland) | Ireland | `EUR` | 19th / 23rd ROS | ROS XML (`VAT3`/`RTD`) · `iXBRL` (CT1) | CRO (CORE) | `auto_api (free/public)` open data / `manual_portal` | ARD + 56 days | 31 May 2027 |
| [`IT`](#it--italy) | Italy | `EUR` | 16th M+1 / LIPE | `FatturaPA v1.2.3` XML (SdI) | Registro delle Imprese | `auto_api (keyed/paid)` | 30d post-approval | 2027 (AdE) |
| [`LT`](#lt--lithuania) | Lithuania | `EUR` | 25th M+1 | `i.SAF` (`iSAF1.2`) · `i.SAF-T v2.01` XML | Registrų centras (JAR) | `auto_api (free/public)` open data / `auto_api (keyed/paid)` | 5 mo post-FYE (FY≥Jul 2026) | 2027 (VMI) |
| [`LU`](#lu--luxembourg) | Luxembourg | `EUR` | 15th M+1 (Q/M) | `FAIA` (`SAF-T LU v2.01`) XML | RCS / LBR | `manual_portal / agent_check` | ≤7 mo (6m AGM + 1m) | 30 Jun 2027 |
| [`LV`](#lv--latvia) | Latvia | `EUR` | File 20th / Pay 23rd | VID EDS `PVN` XML · Peppol BIS 3.0 (B2G) | Uzņēmumu reģistrs (UR) | `auto_api (free/public)` open data | 5 mo micro/small / 7 mo M/L | 2027 (VID) |
| [`MT`](#mt--malta) | Malta | `EUR` | 15th / 22nd M+2 (Q) | MTCA portal CSV/XML · Peppol BIS 3.0 (B2G) | MBR (BAROS) | `auto_api (keyed/free)` / `paid` | 10 mo + 42d (7m+42d PLC) | 30 Sep 2027 (chk Apr) |
| [`NL`](#nl--netherlands) | Netherlands | `EUR` | Last day M+1 | `XAF 3.2` (`4.0` 2027) · `SBR/XBRL` · `NLCIUS` | KVK | `auto_api (keyed/paid)` | 8d adopt / ≤12 mo max | 31 Jan 2027 |
| [`PL`](#pl--poland) | Poland | `PLN` | 25th M+1 | `JPK_V7M(3)` / `KSeF FA(3)` / `JPK_KR_PD` | KRS + CEIDG | `auto_api (free/public)` | 15d post-approval (≤15 Jul) | 30 Jun 2027 |
| [`PT`](#pt--portugal) | Portugal | `EUR` | File 20th / Pay 25th M+2 | `SAF-T (PT) v1.04_01` XML + `ATCUD` + QR | IRN / Portal da Justiça | `manual_portal / agent_check` | 15 Jul (IES/DA) | 2027 (AT) |
| [`RO`](#ro--romania) | Romania | `RON` | 25th M+1 (Nov: 21 Dec) | `RO e-Factura` `CIUS-RO:1.0.1` · `D406 SAF-T` | ONRC | `auto_api (free/public)` bulk / `manual_portal` live | 31 May | 15 Mar 2027 |
| [`SE`](#se--sweden) | Sweden | `SEK` | 12th M+2 / 26th >40M | `SIE4` (`.se`, CP437) · `eSKD` XML | Bolagsverket | `auto_api (keyed/free)` | 7 mo post-FYE | 1 Apr 2027 |
| [`SI`](#si--slovenia) | Slovenia | `EUR` | Last work day / 20th `RP-O` | `KIR` / `KPR` (XML/JSON) · `e-SLOG 2.0` | AJPES (PRS) | `auto_api (keyed/paid)` | 31 Mar (8 mo audited pub) | 31 May 2027 |
| [`SK`](#sk--slovakia) | Slovakia | `EUR` | 25th M+1 | `KV DPH` XML · `eFaktúra` (1 Jan 2027) | ORSR / RPO / RÚZ | `auto_api (free/public)` (RPO/RÚZ) | 6 mo (30 Jun / ext. CIT) | 2027 (FS SR) |

---

## AT — Austria
Source dossier: [`legislation/at.md`](legislation/at.md) · Currency: `EUR` · Fiscal year: calendar (diverging allowed)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **UVA** (`U30`) periodic + **U1** annual (XML/web) | Monthly (`> €100k` prior-yr turnover); Quarterly (`€55k–€100k`); Annual-only (`≤ €55k`, pay still due) | **UVA:** 15th of 2nd following month (Q: 15 May/Aug/Nov/Feb). **U1:** 30 Jun N+1 (31 Mar N+2 advisor quota) | BMF / FAÖ — **FinanzOnline** (`finanzonline.bmf.gv.at`) |
| **VAT Ledgers / SAF-T / E-Inv** | **`SAF-T_AT` XML** (`Header`/`MasterFiles`/`GL`/`SourceDocs`); **BMD/RZL CSV** (`;`, CP1252/UTF-8 BOM, `,` decimal); **`ebInterface 6.1`** / Peppol BIS 3.0; **RKSV** POS (digital receipt OK from 1 Oct 2026) | SAF-T: on-demand audit (§§ 131–132 BAO). B2G e-inv: mandatory. B2B: voluntary in 2026 | No periodic SAF-T filing; RKSV annual *Jahresbeleg* check & encrypted DEP | BMF / `e-rechnung.gv.at` / USP |
| **EC Sales List / VIES & Intrastat** | **ZM** (*Zusammenfassende Meldung*) + **Intrastat** (RTIC XML/portal) | ZM: monthly if intra-EU goods `> €50k/qtr`, else quarterly. Intrastat 2026: **Arrivals `> €5,000,000`**, **Dispatches `> €1,200,000`** | ZM: end of following month. Intrastat: **10th working day** of following month | FinanzOnline (ZM); **Statistik Austria** RTIC (Intrastat) |
| **Corporate Income Tax (KöSt)** | **Form K1** (23% KöSt; min €500 GmbH/FlexCo) + quarterly advances (*Vorauszahlungen*) | Annual return + 4 quarterly advances | Advances: **15 Feb, 15 May, 15 Aug, 15 Nov** (adjustment req before 30 Sep). K1: **30 Jun N+1** (paper 30 Apr; **31 Mar N+2** *Quotenregelung* advisor) | FinanzOnline (FAÖ / FAG) |
| **Annual Accounts & UBO** | **UGB** annual accounts (electronic XML/PDF); **WiEReG** UBO filing | Annually (audit exempt if small: `≤ €6.25M` BS / `€12.5M` rev / 50 FTE for 2 yrs; AGs always audited) | **Firmenbuch:** **9 months** post-FYE (30 Sep 2027 for FY 2026; min €700 escalating *Zwangsstrafen*) | Firmenbuchgericht (*Justiz*) / **WiEReG** via USP |
| **Payroll & Social Security** | **mBGM** (ELDA XML), **LSt**, **DB/DZ**, **Kommunalsteuer** | Monthly (+ hire *Anmeldung* pre-start; exit *Abmeldung* +7d); annual Kommunalsteuer return | Monthly mBGM, LSt, DB/DZ & KommSt: **15th** of following month. Annual KommSt: **31 Mar N+1** | **ÖGK** (ELDA) / FinanzOnline / Municipality |
| **DAC8 / CARF (Crypto)** | **Krypto-MPfG** (OECD CARF XML) | Collection live from **1 Jan 2026** | First reporting in **2027** (statutory EU exchange window 30 Sep 2027; verify BMF portal date) | BMF / FinanzOnline |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Firmenbuch** (*Justiz* / regional commercial courts) | `https://www.justiz.gv.at` · Insolvency edicts: `https://edikte.justiz.gv.at` | `manual_portal / agent_check` *(no free live open REST API; paid extracts via licensed clearing houses e.g. KSV1870/Compass)* | Legal name, `FN` number, registered seat, legal form, status, directors/*Prokuristen*, shareholders (GmbH), share capital, FYE, annual accounts (*Jahresabschluss*), insolvency/liquidation notices (via *Ediktsdatei*). Updated same-day/daily. |
| **Tax / VAT Secondary** | **FinanzOnline UID check** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `ATU` validity, name/address match (`Level 1`/`Level 2` confirmation). Real-time. |
| **Beneficial Owners (UBO)** | **WiEReG** (*Register der wirtschaftlichen Eigentümer*) | `https://www.bmf.gv.at` (via USP) | `manual_portal / agent_check` *(legitimate-interest gated post-ECJ)* | Natural-person UBOs, ownership/control tiers. Event-driven updates. |

---

## BE — Belgium
Source dossier: [`legislation/be.md`](legislation/be.md) · Currency: `EUR` · Fiscal year: calendar or articles-defined

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **Intervat XML** periodic return (no corrective return post-deadline since 2025; adjust in next) | Monthly (default) or Quarterly (`≤ €2.5M` turnover; €250k sublimit energy/IT/cars) | Monthly: **20th** of following month. Quarterly: **25th** of following month (next working day if holiday) | FPS Finance — **Intervat** / MyMinfin (VAT Provision Account from 1 May 2026) |
| **VAT Ledgers / E-Inv / Audit** | **Peppol BIS Billing 3.0** (UBL 2.1 / EN 16931); **MAR/PCMN** CSV; **GKS 2.0** POS (`≥ €25k` catering) | **Domestic B2B e-invoicing mandatory since 1 Jan 2026** (tolerance ended 31 Mar 2026; self-billing 30 Jun 2026; e-reporting targeted 1 Jan 2028) | Real-time Peppol 4-corner exchange; preserve XML + delivery receipt 7 yrs. Tiered fines €1,500→€3,000→€5,000 (3-mo spacing) | BOSA / FPS Finance (`efacture.belgium.be`) |
| **EC Sales List / Client List / Intrastat** | **IC Listing** (Intervat XML) · **Annual Client Listing** (`> €250` B2B BE) · **Intrastat** (NBB OneGate) | IC: Monthly or Quarterly matching VAT. Intrastat: Dispatches `€1,000,000`, Arrivals `€1,500,000` (check yearly NBB notices) | IC: **20th** (M) / **25th** (Q). Client Listing: **31 Mar** annually. Intrastat: **20th** of following month | Intervat (IC/Client) · **NBB OneGate** (Intrastat) |
| **Corporate Income Tax (VenB/ISoc)** | **Form 275.1** via **Biztax** (25%; 20% SME `≤ €100k` w/ €51k min dir. pay AY 2027) + **VA1–VA4** advances | Annual return + 4 quarterly prepayments (6.75% surcharge; startups exempt first 3 FYs) | Statutory: last day of **7th month** post-FYE (calendar FY 2025 admin ext. ~mid-Oct 2026). VA1–VA4: 10 Apr, 10 Jul, 10 Oct, 20 Dec (business-day shifted) | FPS Finance — **Biztax** / MyMinfin |
| **Annual Accounts & UBO** | **NBB XBRL** (`MIC` €67 / `ABR` €89.40 / `F` €379.50); **UBO Register** | Annual (audit mandatory if large: `> €6M` BS / `€11.25M` rev / 50 FTE, >1 for 2 FYs) | **30 days** post-AGM, max **7 months** post-FYE. UBO annual confirmation / 1-mo change update | **NBB** Central Balance Sheet Office (`nbb.be`) · FPS Finance UBO |
| **Payroll & Social Security** | **Dimona** (IN/OUT) · **DmfA** XML (RSZ/ONSS) · **Bedrijfsvoorheffing** · **Belcotax 281** XML | Dimona event-driven (IN pre-start, OUT next work day). Withholding monthly/quarterly. DmfA quarterly | Withholding: **15 days** post-period. DmfA: **end of month after quarter** (30 Apr, 31 Jul, 31 Oct, 31 Jan). Belcotax 281: annual | **NSSO/RSZ/ONSS** (`socialsecurity.be`) · FPS Finance |
| **DAC8 / CARF (Crypto)** | **MyMinfin XML** (Law of 16 Mar 2026) | Collection from **1 Jan 2026** | First reporting in **2027** via MyMinfin | FPS Finance |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **KBO / BCE** (*Kruispuntbank van Ondernemingen*) + **NBB CBSO** | `https://kbopub.economie.fgov.be` · CBSO API: `https://ws.cbso.nbb.be` | `auto_api (keyed/free)` *(KBO free daily ZIP/SFTP bulk + keyed Public Search WS; NBB CBSO keyed API for XBRL accounts)* | Enterprise no., legal name, status, legal form, registered office, establishments, NACE codes, start/end dates, functions/directors, VAT status, filed XBRL accounts. Daily updates (KBO Open Data) / live web search. |
| **Tax / VAT Secondary** | **Intervat / EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `BE` validity, enterprise name & address. Real-time. |
| **Beneficial Owners (UBO)** | **UBO-register / Registre UBO** (FPS Finance) | `https://finances.belgium.be` (MyMinfin) | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, share/voting %, control chain. Updated within 1 month of change. |

---

## BG — Bulgaria
Source dossier: [`legislation/bg.md`](legislation/bg.md) · Currency: `EUR` *(Eurozone from 1 Jan 2026; 1 EUR = 1.95583 BGN)* · Fiscal year: calendar

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **`DEKLAR.TXT`** (`VatDek`, EUR from 1 Jan 2026, QES-signed) | **Monthly** (all VAT-registered; 2026 cap `€51,130`, ramp 2027–29 `€60k/€70k/€75k`; nil required) | **14th** of the following month (filing & payment) | **NRA / НАП** (`nra.bg`) |
| **VAT Ledgers / SAF-T / E-Inv** | **`PRODAGBI.TXT`** + **`POKUPKI.TXT`**; **`BG_NRA_SAFT_XML`** (phased 2026–2030: P1 Jan 2026 large `>BGN 300M` / `>3.5M` receipts; P2 Jan 2027); **B2G** EN 16931 (`CAIS EPP`); **Ordinance N-18** POS/SUPTO | Sales/purchase ledgers monthly. SAF-T: monthly + annual fixed assets + on-demand inventory. **B2B CTC (`NISSEF`) enacted 1 Jul 2028** | Ledgers: **14th**. SAF-T monthly: **end of following month** (amended from 14th, SG 65/2025); annual FA: **30 Jun** (6-mo penalty grace; 7d resubmit on reject) | NRA (`nra.bg`) |
| **EC Sales List / VIES & Intrastat** | **VIES** declaration + **Intrastat** (NRA) | Monthly. Intrastat 2026: **Arrivals `€899,874`**, **Dispatches `€1,150,407`** (2027: `€900k` / `€1.1M`) | Both due **14th** of the following month | NRA (`nra.bg`) / NSI |
| **Corporate Income Tax (ЗКПО)** | **Art. 92 CIT return** (10% flat) + advance instalments | Exempt `≤ €153,387.56` (2 yrs prior rev); Quarterly `≤ €1,533,875.64` (15 Apr, 15 Jul, 1 Dec); Monthly `> €1.53M` (15th) | Annual return & payment: **30 Jun** N+1 (2026 due **30 Jun 2027**). Art. 88 advance correction: **15 Nov** (16 Nov 2026) | NRA (`nra.bg`) |
| **Annual Accounts & UBO** | **`ГФО`** (electronic PDF/structured) + **NSI `ГОД`** activity report + dormant decl (Art. 38(9)) | Annually (audit if small exceeds ≥2 of `€2.05M` BS / `€4.1M` rev / 50 FTE, SG 113) | **Commercial Register `ГФО`:** **30 Sep** N+1 (free online). **NSI `ГОД` & dormant decl:** **30 Jun** | **Registry Agency** (`portal.registryagency.bg`) / NSI |
| **Payroll & Social Security** | **Electronic Employment Register** + **Declaration 1 & Declaration 6** (Ordinance N-13) | Employment events (start pre-first-day; amend/conclude 3d; exit 7d). Decl 1/6 monthly (2026 cap split: `€2,111.64` Jan–Jul / `€2,300` Aug–Dec) | **Decl 1 & 6:** **25th** of following month (Decl 6 tied to liability/payment event) | NRA / NSSI (`noi.bg`) |
| **DAC8 / CARF (Crypto)** | **SG No. 85 / 15 Sep 2026** (CASP XML) | Collection from **1 Jan 2026** | First filing due **30 Jun 2027** | NRA (`nra.bg`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Commercial Register & Register of Non-Profit Legal Entities (`ТРРЮЛНЦ` / BULSTAT)** | `https://portal.registryagency.bg` · Open Data: `https://data.egov.bg` (CKAN REST) | `auto_api (free/public)` bulk / `manual_portal` live *(commercial live APIs e.g. APIS Register+)* | Legal name, `EIK`/`BULSTAT` (9/13 digits), seat, legal form, status, managers/board, shareholders, share capital, annual financial statements (`ГФО`), UBOs (integrated), insolvency/liquidation notices. Real-time/daily portal updates. |
| **Tax / VAT Secondary** | **NRA VAT Registry / EU VIES REST API** | `https://nra.bg` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `BG` VAT registration status, name, address. Real-time. |
| **Beneficial Owners (UBO)** | Integrated in **`ТРРЮЛНЦ`** | `https://portal.registryagency.bg` | `manual_portal / agent_check` *(integrated in TRRYULNC; access gated)* | Natural-person UBOs, ownership %, contact person. Event-driven. |

---

## CY — Cyprus
Source dossier: [`legislation/cy.md`](legislation/cy.md) · Currency: `EUR` · Fiscal year: calendar

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **TFA VAT Return** (tax boxes to cents, value boxes whole EUR) | **Quarterly** (staggered certificate quarters; threshold `€15,600`) | **10th of 2nd month** after quarter end (e.g., Q1 → **10 May**) | Cyprus Tax Dept — **Tax For All (TFA)** (`gov.cy/mof-tfa/en/`) |
| **VAT Ledgers / E-Inv / Audit** | **TFA XML** (VIES/TD7); **B2G:** EN 16931 / **Peppol BIS 3.0** via **ARIADNI** | No domestic SAF-T or B2B e-invoicing mandate in 2026 | Retain accounting/tax records **6 years from return submission** (Law 243(I)/2025) | TFA / ARIADNI |
| **EC Sales List / VIES & Intrastat** | **VIES** (TFA XML/web) · **Intrastat** (TAXISnet) | **VIES:** monthly (`€0` threshold; **nil required** if prior month active, Art. 42Γ(3)). **Intrastat:** Arrivals `€380k`, Dispatches `€75k` | **VIES:** **15th** of following month. **Intrastat:** **10th** of following month | TFA (VIES) · Legacy **TAXISnet** (Intrastat) |
| **Corporate Income Tax (TD4)** | **Form TD4** via TFA (15% flat from 1 Jan 2026, Law 244(I)/2025) + Provisional Tax | Annual return + 2 provisional instalments (revision window closes 31 Dec; `< 75%` = 10% surcharge) | Provisional: **31 Jul & 31 Dec**. **TD4 & balancing pay:** **31 Jan T+2** (TY 2026 → **31 Jan 2028**, moved up 2 mo from Mar) | TFA |
| **Annual Accounts & UBO** | **IFRS** (mandatory all companies) + **HE32** Annual Return (DRCIP, €20 fee); no full size-based audit exemption (**ISRE 2400 review** `≤ €300k` rev & `€500k` assets ×2 yrs, eff. 6 Feb 2026) | Annual | **HE32 + preceding-yr IFRS accounts:** within **28 days** of annual return reference date. UBO annual confirmation (Dec) + 45d changes | **DRCIP** (`companies.gov.cy`) |
| **Payroll & Social Security** | **ERGANI** (hire/exit) · **Monthly PAYE & SI** (TFA) · **Annual TD7** (CSV/XML/portal) | Monthly remittances + annual employer return; TD59 employee declaration | **Monthly PAYE & SI payment:** **end of following month**. **Annual TD7:** **31 Mar T+1** | TFA / Social Insurance Services / ERGANI |
| **DAC8 / CARF (Crypto)** | **Law 38(I)/2026** (OECD CARF XML) | Collection from **1 Jan 2026** | First filing due **30 Jun 2027** | Cyprus Tax Dept / TFA |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **DRCIP** (*Dept. of Registrar of Companies & Intellectual Property*) | `https://www.companies.gov.cy/en/` · Open Data: `https://data.gov.cy` (CKAN Datastore JSON API) | `auto_api (free/public)` open data / `manual_portal` live | Company name, `HE` number, status, registration date, registered office, directors/secretary, shareholders (paid extract), annual return (`HE32`) filing history, strike-off/liquidation notices. Periodic open-data sync / daily portal. |
| **Tax / VAT Secondary** | **EU VIES REST API** + TFA | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `CY` VAT ID validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **CY Register of Beneficial Owners** (DRCIP) | `https://www.companies.gov.cy/en/` | `manual_portal / agent_check` *(restricted post-ECJ; obliged entities/authorities)* | UBO name, DOB, nationality, ownership %. Annual confirmation. |

---

## CZ — Czechia
Source dossier: [`legislation/cz.md`](legislation/cz.md) · Currency: `CZK` · Fiscal year: calendar or non-calendar

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (DPH)** | **`DPHDP3` XML** (EPO2 / MOJE daně) | **Monthly** default (first 2 yrs mandatory); **Quarterly** optional if prior-yr turnover `≤ CZK 15M` | **25th** of the following month (filing & payment) | **Finanční správa ČR** — **MOJE daně / EPO2** (`mojedane.gov.cz`) |
| **VAT Control Statement & E-Inv** | **`DPHKH1` XML** (*Kontrolní hlášení* — `A.4`/`B.2` `> CZK 10k`); **`ISDOC v6.0.2`** XML (B2G/ERP) | **KH mandatory monthly for ALL legal entities** (even if quarterly VAT!); natural persons match VAT period. No domestic B2B CTC in 2026 | **KH:** **25th** of following month (*následné* replacement within **5 working days** of error discovery) | MOJE daně / EPO2 / Data Box (`ISDS`) |
| **EC Sales List / VIES & Intrastat** | **`DPHSHV` XML** (*Souhrnné hlášení*, codes `0/1/2/3`) · **Intrastat-CZ** (`ZH` simplified `≤ CZK 30M`) | SH: monthly (quarterly if services-only & Q VAT). Intrastat: **CZK 15M** Arrivals / **CZK 15M** Dispatches | SH: **25th** of following month. Intrastat: **12th working day** of following month | EPO2 (SH) · **Celní správa ČR** / ČSÚ (Intrastat) |
| **Corporate Income Tax (DPPO)** | **`DPPDP` XML** (21% flat) + **`§ 38a` advances** | Advances: none `≤ CZK 30k`; **semi-annual 40%** (`30k–150k`: 15 Jun, 15 Dec); **quarterly 25%** (`> 150k`: 15 Mar/Jun/Sep/Dec) | **1 Apr** (paper — Data Box triggers penalty if paper!), **1 May** electronic (2026: **4 May 2026**; 2027: **3 May 2027**), **1 Jul** registered tax advisor / statutory audit | MOJE daně / EPO2 / Data Box |
| **Annual Accounts & UBO** | **ČÚS** / IFRS financial statements in **`Sbírka listin`** (PDF/XML; audit abolished for micro & small `≤ 120M/240M CZK / 50 FTE` from FY 2026, Act 316/2025) | Annually | **30 days** post-AGM approval, max **12 months** post-FYE (optionally forwarded from DPPO filing) | **Obchodní rejstřík** (`or.justice.cz`) · **ESM** (UBO) |
| **Payroll & Social Security** | **`JMHZ`** (*Jednotné měsíční hlášení zaměstnavatele* — phased 2026 rollout replacing separate ČSSZ/tax/MPSV reports; pre-start `REGZEC` from Jul 2026) | Monthly (+ all DPPs reported monthly; **new hires registered before work starts**) | Monthly window: **1st–20th** of following month (Q1 2026 transitional closed 30 Jun 2026) | **ČSSZ** ePortal / API (`eportal.cssz.cz`, `developers.mpsv.cz`) |
| **DAC8 / CARF (Crypto)** | EU DAC8 transposed (OECD CARF XML) | Collection from **1 Jan 2026** | First reporting in **2027** (verify exact GFŘ submission deadline) | Finanční správa ČR |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **ARES** (*Administrative Register of Economic Subjects*) + **Obchodní rejstřík (OR)** | Lookup: `https://or.justice.cz` · **Live REST API:** `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/{ico}` (`POST .../vyhledat`) | `auto_api (free/public)` *(keyless, CORS enabled, ~500 req/min fair-use)* | `IČO`, `DIČ`, legal name, registered office, legal form, NACE, creation/dissolution date, source-register statuses (OR, ŽR, DPH, insolvency flag), statutory bodies (via OR). Live / real-time sync. |
| **Tax / VAT Secondary** | **Registr plátců DPH** (unreliable payer + bank accounts) + **EU VIES REST API** | `https://adisspr.mfcr.cz` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | VAT active status, **`nespolehlivý plátce`** (unreliable payer) flag, published bank accounts. Live. |
| **Beneficial Owners (UBO)** | **ESM** (*Evidence skutečných majitelů*) | `https://esm.justice.cz` | `manual_portal / agent_check` *(restricted post-ECJ/national law)* | Ultimate beneficial owners & ownership chain. Event-driven. |

---

## DE — Germany
Source dossier: [`legislation/de.md`](legislation/de.md) · Currency: `EUR` · Fiscal year: calendar or diverging

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (USt)** | **`UStVA`** + annual **`USt-Erklärung`** (ELSTER XML) | Monthly (prior VAT `> €9k`); Quarterly (`€2k–€9k`); Annual-only (`≤ €2k`) | **10th** of following period (**+1 month** w/ *Dauerfristverlängerung*; monthly `1/11` *Sondervorauszahlung* due **10 Feb**). Annual: **2 Aug 2027** (TY 2026) / **29 Feb 2028** advisor | **ELSTER** / *Finanzamt* |
| **VAT Ledgers / DATEV / E-Inv** | **`DATEV EXTF v700` CSV** (125 cols, `CP1252`, Herkunft `RE`, `EUR` field 22); **GoBD `Z3`** (`index.xml`); **`DSFinV-K`** (TSE POS, ELSTER § 146a(4) reg); **`XRechnung`** / **`ZUGFeRD`** (`EN16931`/`COMFORT`/`EXTENDED`/`XRECHNUNG`, **NOT** `BASIC`) | B2B e-inv receipt mandatory **1 Jan 2025**; issuance **1 Jan 2027** (`2026 rev > €800k`), **1 Jan 2028** (all, excl. `Kleinunternehmer` & `≤ €250`). No CTC in 2026 | EXTF on accountant close; GoBD Z3 on audit demand; POS changes **within 1 month** | BZSt / ELSTER / Local *Finanzamt* |
| **EC Sales List / VIES & Intrastat** | **`ZM`** (*Zusammenfassende Meldung*, UStVA Kennzahl 21) · **Intrastat** (IDEV / `eSTATISTIK.core`) | ZM: monthly if EU goods `> €50k/qtr`, else quarterly. Intrastat: **Arrivals `€3,000,000`**, **Dispatches `€1,000,000`** | ZM: **25th** of following month. Intrastat: **10th working day** of following month | **BZSt** (ZM) · **Destatis** (Intrastat) |
| **Corporate Income Tax (KSt & GewSt)** | **KSt + SolZ** (15.825%) + **GewSt** + **E-Bilanz XBRL** (Taxonomy **6.9** FY 2026; **6.10** optional 2026 / mandatory 2027) | Annual + quarterly prepayments | Prepayments: KSt **10 Mar/Jun/Sep/Dec**; GewSt **15 Feb/May/Aug/Nov**. Annual (TY 2026): **Mon 2 Aug 2027** unrepresented (§ 108(3) AO), **29 Feb 2028** w/ tax advisor | **ELSTER** / *Finanzamt* / `esteuer.de` |
| **Annual Accounts & UBO** | **HGB** XML/XBRL (`Kleinst` deposit only; small `≤ €7.5M/€15M/50` audit-exempt) | Annual | **Unternehmensregister:** **12 months** post-FYE (**4 months** capital-market). **Transparenzregister:** event-driven updates | **Unternehmensregister** (`unternehmensregister.de`) / **Bundesanzeiger** / **Transparenzregister** |
| **Payroll & Social Security** | **`ELStAM`** · **`LStA`** (*Lohnsteuer-Anmeldung*, BMF PAP 2026) · **`SV-Beitragsnachweis`** | LStA: M (`> €5k`), Q (`€1,080–€5k`), A (`≤ €1,080`). SV monthly | **LStA:** **10th** of following period (ELSTER). **SV-Beitragsnachweis:** **5th-last bank working day**; payment **3rd-last bank working day** | ELSTER (`LStA`) · *Einzugsstellen* (health funds) / DRV / Minijob-Zentrale |
| **DAC8 / CARF (Crypto)** | **`KStTG`** (OECD CARF XML; self-cert deadline 1 Jan 2027; fines up to €50k) | Collection from **1 Jan 2026** | First annual report to **BZSt** due **31 Jul 2027** | **BZSt** (`bzst.de`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Handelsregister** (`HRA`/`HRB`/`GnR`/`GsR`/`PR`/`VR`) + **Unternehmensregister** | `https://www.handelsregister.de/` · `https://www.unternehmensregister.de/` | `manual_portal / agent_check` *(free web download of AD/CD/HD PDFs; no free open REST API — commercial legal-tech aggregators used)* | Legal name, register court & number (`HRB...`), registered office, status, *Geschäftsführer*/*Vorstand*/*Prokuristen*, share capital, articles/shareholder list PDFs, annual accounts (XBRL/PDF), insolvency/liquidation notices. Daily/near real-time. |
| **Tax / VAT Secondary** | **BZSt `USt-IdNr.` Verification** + **EU VIES REST API** | `https://evatr.bff-online.de` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `DE` VAT ID validity, qualified name/address confirmation (`evatr` XML-RPC/REST). Real-time. |
| **Beneficial Owners (UBO)** | **Transparenzregister** | `https://www.transparenzregister.de` | `manual_portal / agent_check` *(legitimate-interest gated)* | Natural-person UBOs, nature/extent of control. Event-driven. |

---

## DK — Denmark
Source dossier: [`legislation/dk.md`](legislation/dk.md) · Currency: `DKK` · Fiscal year: calendar or custom (excl. `FO`, `GL`)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (*Moms*)** | **TastSelv Erhverv** XML/portal (Boxes A/B/C) | **Monthly** (`> DKK 50M`); **Quarterly** (`DKK 5M–50M` & new); **Half-yearly** (`< DKK 5M`) | M: **25th** next month (June → **17 Aug**). Q2/Q3: **3rd** of 2nd mo post-Q. Q4/H2 2026: **1 Mar 2027** | **Skattestyrelsen** — TastSelv Erhverv (`skat.dk`) |
| **VAT Ledgers / SAF-T / E-Inv** | **`SAF-T DK` XML** (*Bogføringsloven* LBK 700/2022); **`OIOUBL 2.1`** / **Peppol BIS 3.0** (transitioning to `NemHandel BIS 4`, auto-enrolment **1 Mar 2027**) | Digital bookkeeping mandatory (Class B/C/D; non-AR `> DKK 300k` ×2 yrs from **1 Jan 2026**). B2G mandatory; B2B systems must support both formats | SAF-T DK on audit demand / accountant transfer; 5-yr retention (10-yr real estate) | **Erhvervsstyrelsen** / `nemhandel.dk` |
| **EC Sales List / VIES & Intrastat** | **`EU-salg uden moms`** (no nil required) · **Intrastat** (Danmarks Statistik) | EU list: monthly (Q if authorized). Intrastat 2026: **Arrivals `DKK 42,000,000`**, **Dispatches `DKK 11,800,000`** | EU Sales List: **25th** of following month. Intrastat: monthly per DST schedule | TastSelv Erhverv · **Danmarks Statistik** (`dst.dk`) |
| **Corporate Income Tax** | ***Oplysningsskema for selskaber*** (22% flat) + ***Acontoskat*** | Annual + 2 ordinary instalments + voluntary top-ups | **Acontoskat:** **20 Mar & 20 Nov** (final voluntary **1 Feb T+1**). **Return:** **6 months** post-FYE (FY 2026 → **30 Jun 2027**) | TastSelv Erhverv |
| **Annual Accounts & UBO** | **XBRL** (*Årsregnskabsloven*; audit-exempt Class B `≤ DKK 8M` rev / `4M` BS / `12` FTE ×2 yrs) | Annual | **Class B/C:** **6 months** post-FYE (30 Jun). **Class D (listed):** **4 months** (30 Apr) | **Erhvervsstyrelsen** / `virk.dk` |
| **Payroll & Social Security** | **`eIndkomst`** (A-skat + AM-bidrag; nil required) + **ATP / *Samlet Betaling*** | Monthly eIndkomst; quarterly *Samlet Betaling* (AUB/Barsel.dk/Fib/LG) | Monthly eIndkomst & remittance per TastSelv calendar (typically 10th / last banking day by size) | Skattestyrelsen / `virk.dk` |
| **DAC8 / CARF (Crypto)** | **OECD CARF / DAC8 XML** | Collection from **1 Jan 2026** | First reporting due **31 Jan 2027** | **Skattestyrelsen** |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **CVR** (*Det Centrale Virksomhedsregister* — Erhvervsstyrelsen) | `https://datacvr.virk.dk` · **Datafordeleren** / `distribution.virk.dk` (Elasticsearch JSON) | `auto_api (keyed/free)` *(free official access via Datafordeleren w/ MitID Erhverv OAuth/API key)* | `CVR`/`SE` number, legal name, address, legal form, status, start/dissolution dates, directors/founders, legal & beneficial owners (*Ejerregistret*), industry codes, annual reports (XBRL/PDF), insolvency notices. Real-time / near real-time. |
| **Tax / VAT Secondary** | **CVR/SE Moms Status** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `DK` VAT ID validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **Ejerregistret** (integrated inside CVR) | `https://datacvr.virk.dk` | `auto_api (keyed/free)` *(integrated in CVR/Datafordeleren)* | Legal & beneficial owners (`≥ 25%` / control), ownership %. Real-time updates. |

---

## EE — Estonia
Source dossier: [`legislation/ee.md`](legislation/ee.md) · Currency: `EUR` · Fiscal year: calendar default

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (KMD)** | **`KMD`** + **`KMD INF`** (`vatdeclaration.xsd` XML; ≥€1k per partner) — *transitions to XBRL GL XML on **1 Apr 2027*** | **Monthly** (domestic threshold `€40,000` calendar yr; 24% std) | **20th** of following month (filing & payment; 1 Apr 2027 data-based KMD first due **20 May 2027**) | **EMTA** — **e-MTA** (`emta.ee/en`) |
| **VAT Ledgers / E-Inv / Audit** | **Data-based TSD Annexes 1–2 (`XBRL GL XML`, live 1 Oct 2026)**; **EN 16931 / Peppol BIS 3.0** (`EVS 923` bilateral) | **B2B "buyer's choice"** mandatory since **1 Jul 2025** if buyer opted in on Äriregister; B2G mandatory | TSD XBRL GL (CSV OK through 31 Dec 2027); KMD XBRL GL **1 Apr 2027** (absorbs VD); Annexes 3–8 planned **2028** | EMTA / Äriregister opt-in flag |
| **EC Sales List / VIES & Intrastat** | **Form `VD` / `VDP`** XML · **Intrastat** (*Statistikaamet*) | VD: monthly (absorbed into data-based KMD Apr 2027). **Intrastat Arrivals abolished**; Dispatches **`€325,000`** | VD: **20th** of following month. Intrastat: **14th** of following month | e-MTA (VD) · **Statistikaamet** (`stat.ee`) |
| **Corporate Income Tax** | **TSD Annex 7 + Form INF 1** (0% retained / `22/78` distributed; no annual CIT return; banks 18% quarterly adv) | Event-driven monthly on actual/deemed distributions | **10th** of the month following payout/taxable event | e-MTA |
| **Annual Accounts & UBO** | ***Majandusaasta aruanne*** (**XBRL**; incl. dormant). Review `> €2M rev / €1M BS / 24 FTE`; Audit `> €5M / €2.5M / 50` | Annual | **6 months** post-FYE (**30 Jun 2027** for FY 2026) | **e-Äriregister** (`ariregister.rik.ee`) |
| **Payroll & Social Security** | **Employment Register (`TÖR`)** · **TSD Annexes 1 & 2** (**XBRL GL XML** from 1 Oct 2026; 33% social tax) | TÖR event-driven (**pre-start**); TSD monthly | **10th** of following month (first XBRL GL due **10 Nov 2026**; CSV through 31 Dec 2027) | e-MTA / TÖR |
| **DAC8 / CARF (Crypto)** | **OECD CARF / DAC8 XML** (tables 6.1/8.2 MiCA, 6.3/8.3 non-MiCA) | Collection from **1 Jan 2026** | First filing due **30 Jun 2027** (EU exchange 30 Sep 2027) | EMTA (`emta.ee`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Äriregister** (*e-Business Register*, RIK) | `https://ariregister.rik.ee/eng` · Open Data: `https://avaandmed.ariregister.rik.ee` · REST API: `https://ar-rest.rik.ee` | `auto_api (keyed/free)` *(CC BY 4.0 open dumps + REST API with Bearer token key)* | Legal name, 8-digit *Registrikood*, status, registered office, legal form, **e-invoice receiver opt-in flag**, board members/representatives, shareholders, share capital, annual reports (XBRL), tax arrears, insolvency/deletion warnings. Daily open data / live REST. |
| **Tax / VAT Secondary** | **EMTA `KMKR` Lookup** + **EU VIES REST API** | `https://www.emta.ee` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `EE` VAT ID validity, registration dates, name & address. Real-time. |
| **Beneficial Owners (UBO)** | ***Tegelike kasusaajate register*** (inside Äriregister) | `https://ariregister.rik.ee/eng` | `auto_api (keyed/free)` *(open data dumps CC BY 4.0 / RIK portal)* | Beneficial owners, control type, dates. Updated within 30 days of change. |

---

## ES — Spain
Source dossier: [`legislation/es.md`](legislation/es.md) · Currency: `EUR` · Fiscal year: calendar (custom allowed for IS)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (IVA)** | **`Modelo 303`** + **`Modelo 390`** annual (exempt for SII); **`Modelo 347`** (`> €3,005.06`/yr; exempt for SII) | Quarterly (default); Monthly (`> €6,010,121.04`, REDEME, VAT groups). *(Canary IGIC / Ceuta-Melilla IPSI routed separately)* | Q: **1–20 Apr/Jul/Oct, 1–30 Jan**. M: **30th** of next mo (Jan: end Feb). **390:** **1–30 Jan**. **347:** **1–28 Feb** (2026: **1 Mar 2027**) | **AEAT** — *Sede Electrónica* (`sede.agenciatributaria.gob.es`) |
| **VAT Ledgers / SII / E-Inv** | **`SII` XML** (SOAP); **`Facturae 3.2.2`** XAdES + DIR3 (**FACe** B2G); **`Veri*Factu`** (SHA-256 chain + QR); **TicketBAI/Batuz/LROE** (Basque) | SII mandatory `> €6.01M`/REDEME/groups. **Ley Crea y Crece B2B e-inv:** **6 Oct 2027** (`> €8M`), **6 Oct 2028** (`≤ €8M`). **Veri\*Factu unified:** **6 Oct 2028** (RDL 43/2026) | **SII:** **4 calendar days** excl. Sat/Sun/nat'l holidays (8d 3rd-party/self-bill); hard cap **before 16th of following month** | AEAT / `face.gob.es` / Foral agencies |
| **EC Sales List / VIES & Intrastat** | **`Modelo 349`** (TXT/portal) · **Intrastat** (AEAT) | 349: Monthly if EU supplies `> €50k` (current/prior 4 Q), else Q. Intrastat: **€400k** threshold (check annual AEAT order; not detailed in dossier) | **349:** **20th** (Dec/Q4: **30 Jan**). Intrastat: **12th** of following month | AEAT |
| **Corporate Income Tax (IS)** | **`Modelo 200`** (25%; 23% ERD; 19%/21% micro) + **`Modelo 202`** advances | Annual + 3 instalments (`5/7 × rate` mandatory `> €6M`, min 23% acctg profit `≥ €10M`) | **202:** **1–20 Apr, Oct, Dec**. **200:** **6 mo + 25 days** post-FYE (**1–25 Jul** calendar yr) | AEAT |
| **Annual Accounts & UBO** | **PGC** statutory books (*Legalización*) + **`D2` / XBRL** annual accounts (audit if `> €2.85M` BS / `€5.7M` rev / 50 FTE ×2 yrs) | Annual | Books legalisation: **4 mo** (**30 Apr**). AGM: **6 mo** (**30 Jun**). Deposit: **1 mo post-AGM** (max **30 Jul**) | **Registro Mercantil** (`rmc.es`) · **RTR** (UBO) |
| **Payroll & Social Security** | **`SILTRA / CRETA`** (Sistema RED) · **`Modelo 111 / 190`** (payroll/prof WHT) · **`115/180`** (rent) · **`123/193`** (div/int) | TGSS *alta* pre-start. Mod 111/115/123: Q (M if `> €6.01M`). Annual summaries 190/180/193 | **Mod 111/115/123:** **1–20 Apr/Jul/Oct/Jan**. **190/180/193:** **1–31 Jan**. SILTRA monthly | **TGSS** (`seg-social.es`) · AEAT |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (alongside **`Modelo 721`** foreign crypto `> €50k`) | DAC8 collection from **1 Jan 2026**; **Modelo 721** annual | **Modelo 721:** **1 Jan – 31 Mar** N+1. DAC8 CASP reporting in **2027** | AEAT |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Registro Mercantil** (`rmc.es`) + **BORME** (Official Gazette) | `https://www.rmc.es` · `https://www.boe.es/diario_borme/` · `https://sede.registradores.org` | `manual_portal / agent_check` *(BORME publishes free daily XML/PDF acts; live registry queries require paid Colegio de Registradores subscription)* | Legal name, `CIF`/`NIF`, province/sheet, registered office, status, directors/officers (*administradores*/*apoderados*), share capital, corporate acts & annual accounts (`D2` deposit), insolvency notices (*concurso*). **Daily** (`BORME` Mon–Fri). |
| **Tax / VAT Secondary** | **AEAT `ROI` / VIES Check** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `ES` (`NIF-IVA`) validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **RTR** (*Registro de Titularidades Reales*) | `https://www.mjusticia.gob.es` | `manual_portal / agent_check` *(legitimate-interest gated)* | Natural-person beneficial owners & ownership %. Event-driven / annual accounts declaration. |

---

## FI — Finland
Source dossier: [`legislation/fi.md`](legislation/fi.md) · Currency: `EUR` · Fiscal year: calendar or custom *(Åland `AX` separate tax border)*

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (ALV)** | **OmaVero / Ilmoitin.fi** UTF-8 XML or `;` CSV (nil required; `25.5%` std, `13.5%` reduced) | Monthly (default); Quarterly (`≤ €100k`); Annual (`≤ €30k`). Threshold **`€20,000`/cal yr** | M / Q: **12th of 2nd following month** (next biz day). Annual: **last day of Feb N+1** | **Vero** — **OmaVero** / `ilmoitin.fi` |
| **VAT Ledgers / E-Inv / Audit** | **`Finvoice 3.0`** / **`TEAPPSXML 3.0`** / **Peppol BIS 3.0** (EN 16931); `ApitamoPKI` M2M batch | B2G mandatory. **B2B "right to demand"** if buyer rev `> €10,000`. No SAF-T/CTC mandate in 2026 | Retain books/statements **10 yrs**, vouchers **6 yrs** from calendar yr-end | State Treasury / `ilmoitin.fi` / Vero |
| **EC Sales List / VIES & Intrastat** | **EU Recapitulative Statement** (OmaVero) · **Intrastat** (Tulli) | ESL: **monthly** (even if domestic VAT is Q/A!). **Intrastat Arrivals discontinued 2026**; **Dispatches `€800,000`** | ESL: **20th** of following month. Intrastat: monthly per Tulli calendar | OmaVero (ESL) · **Tulli** (`tulli.fi`) |
| **Corporate Income Tax** | **Form 6B** (20% FY ending 2026; **18% FY ending in 2027**, HE 151/2026) + *ennakkovero* advances | Annual return + monthly/periodic advances | **4 months from end of FYE month** (31 Dec 2026 → **30 Apr 2027**) | OmaVero / `ilmoitin.fi` |
| **Annual Accounts & UBO** | **PRH** electronic **iXBRL / XBRL** (*Tilinpäätös*; audit-exempt if ≤1 of `€100k BS / €200k rev / 3 FTE` ×2 yrs) | Annual (incl. dormant; €150/€300/€600 late fees) | AGM 6 mo; **PRH filing:** **8 months** post-FYE (**31 Aug 2027** for FY 2026) | **PRH** / **YTJ** (`ytj.fi`) |
| **Payroll & Social Security** | **`Tulorekisteri`** (Incomes Register XML) — Earnings Payment Report + Separate Monthly Report | Earnings per payday; Separate report monthly (incl. nil for regular employers) | Earnings: **+5 calendar days** after payday. Separate report (*erillisilmoitus*): **5th** of following month | **Tulorekisteri** (`vero.fi/en/incomes-register/`) |
| **DAC8 / CARF (Crypto)** | **Vero UTF-8 XML** (OECD CARF / DAC8) | Collection from **1 Jan 2026** | First annual reports due **2027** (check Vero schema schedule) | Vero / `ilmoitin.fi` |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **PRH / YTJ** (*Trade Register & Business Information System*) | `https://www.ytj.fi/en/` · **Live REST API:** `https://avoindata.prh.fi/opendata-ytj-api/v3` (+ `/all_companies` daily JSON) | `auto_api (free/public)` *(keyless; legal entities, excl. sole traders)* | *Y-tunnus*, legal name, company form, registered office, addresses, TOL industry codes, pending notifications, **active tax register flags** (VAT, Prepayment, Employer), liquidation/bankruptcy statuses. Daily JSON / live REST. |
| **Tax / VAT Secondary** | Integrated in **YTJ** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `FI` VAT validity, name/address, prepayment/employer flags. Real-time. |
| **Beneficial Owners (UBO)** | ***Tosiasialliset edunsaajat -rekisteri*** (PRH) | `https://www.prh.fi/en/` | `manual_portal / agent_check` *(restricted; PRH extract service)* | Beneficial owners & control basis. Event-driven. |

---

## FR — France
Source dossier: [`legislation/fr.md`](legislation/fr.md) · Currency: `EUR` · Fiscal year: calendar or custom *(DOM/Corsica/COM special TVA)*

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (TVA)** | **`CA3`** (`3310-CA3`) normal · **`CA12`** (`3517-S`) simplified (**repealed 1 Jan 2027**; final 2026 CA12 due **4 May 2027**) | CA3: monthly (Q if net TVA `< €4k`; from 2027 Q default if HT rev `≤ €1M`). Pre-filled import *auto-liquidation* | CA3: **15th–24th** of following month (per DGFiP *espace pro*). CA12: **2nd biz day after 1 May** (or +3m FYE) | **DGFiP** (`impots.gouv.fr`) / EDI-TVA |
| **VAT Ledgers / FEC / E-Inv** | **`FEC`** (Art. A. 47 A-1 LPF): **strict 18-column pipe `\|`** (or `\t`) `.txt`, `<SIREN>FEC<YYYYMMDD>.txt`, UTF-8/ISO-8859-15/ASCII, **`YYYYMMDD`**, comma decimal; **`Factur-X` / `UBL 2.1` / `CII`** via **PA**; **NF525/LNE** or `BOI-LETTRE-000242` POS | **FEC:** on audit demand (`TestComptaDemat`). **E-inv Wave 1 (1 Sep 2026):** ALL businesses must **receive**; large/ETI **issue + e-report**. SMEs/micro: **1 Sep 2027** | **E-reporting:** decadal windows (`1–10`, `11–20`, `21–end`) + **10 days**; payment e-reporting monthly **+10 days** | DGFiP / Accredited **Plateforme Agréée (PA)** |
| **EC Sales List / VIES & Intrastat** | ***État récapitulatif TVA*** (goods, ex-DEB) + **`DES`** (services) | Monthly via Douane portal | **10th business day** of following month | **Douane** (`douane.gouv.fr`) |
| **Corporate Income Tax (IS)** | **`2065-SD`** (*liasse fiscale*, 2050–2059, **EDI-TDFC**) + **`2571-SD`** advances (`25%`; `15%` SME `≤ €42.5k`) | Annual + 4 quarterly *acomptes* (exempt if prior IS `≤ €3k`); 2026 `≥ €1.5B` surtax 98% inst. **15 Dec 2026** | *Acomptes:* **15 Mar, 15 Jun, 15 Sep, 15 Dec**. **2065-SD:** **2nd biz day after 1 May** (calendar) or **+3 mo** post-FYE | DGFiP (`impots.gouv.fr`) / EDI-TDFC |
| **Annual Accounts & UBO** | **PCG 2025** statutory accounts + confidentiality option (micro BS / small P&L). **CAC audit** if ≥2 of `€5M BS / €10M rev / 50 FTE` at **1 FYE** | Annual | AGM **6 mo**; **INPI Guichet Unique** filing **1 mo** post-AGM (**2 mo** electronic) | **INPI** (`procedures.inpi.fr`) / Greffe / **RBE** |
| **Payroll & Social Security** | **`DSN 2026.1`** (*Déclaration sociale nominative*, per SIRET; embeds `PAS` withholding) + `DPAE` pre-hire | Monthly (+ stoppages/exits within **5 working days**) | **5th** of following month (`≥ 50` employees) or **15th** (`< 50` employees) | **Net-entreprises** / **URSSAF** (`urssaf.fr`) |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (DGFiP / CARF XML) | Collection live from **1 Jan 2026** | First automatic exchange / reporting in **2027** | DGFiP (`impots.gouv.fr`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **INPI RNE** (*Registre National des Entreprises*) / **Annuaire des Entreprises** | `https://annuaire-entreprises.data.gouv.fr` · **Live REST API:** `https://recherche-entreprises.api.gouv.fr/search` (`https://registre-national-entreprises.inpi.fr/api`) | `auto_api (free/public)` *(Annuaire keyless REST; INPI RNE free keyed token for full filings/acts)* | `SIREN`/`SIRET`, legal name, active/closed status, legal form, NAF/APE code, registered office & establishments, *dirigeants*/officers, share capital, annual accounts metadata, collective/insolvency proceedings (BODACC). **Daily / near real-time**. |
| **Tax / VAT Secondary** | **EU VIES REST API** + Annuaire `tva_number` derived | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `FR` VAT ID validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **RBE** (*Registre des Bénéficiaires Effectifs*, INPI) | `https://data.inpi.fr` (INPI RNE) | `manual_portal / agent_check` *(restricted post-ECJ; obliged entities)* | UBO identities, control type, dates. Event-driven. |

---

## GB — United Kingdom
Source dossier: [`legislation/gb.md`](legislation/gb.md) · Currency: `GBP` · Tax year: 6 Apr–5 Apr (CT FY 1 Apr–31 Mar)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **HMRC MTD VAT 9-Box JSON API** (OAuth2, digital links mandatory per Notice 700/22; **£90k** reg threshold) | **Quarterly** (default; monthly/annual opt-in). GB domestic electricity temp **0%** 1 Oct 2026–30 Jun 2027 | **1 calendar month + 7 days** post-period end (filing & cleared payment) | **HMRC** MTD API (`gov.uk`) |
| **VAT Ledgers / E-Inv / Audit** | **`gb-output-vat-working-lines.json`**, **`gb-sterling-conversion-evidence.csv`** (Reg 14(1) GBP VAT); **iXBRL** (CT/accounts); **MTD ITSA JSON** | MTD ITSA: **6 Apr 2026** (`> £50k`: due 7 Aug/Nov 2026, 7 Feb/May 2027, yr-1 penalty waiver); **Apr 2027** (`> £30k`). **B2B e-inv target: 1 Apr 2029** | Records retained **6 yrs** (OSS 10 yrs; PAYE 3 yrs; **NMW 6 yrs**). No SAF-T mandate | HMRC |
| **EC Sales List / VIES & Intrastat** | **EC Sales List (`ESL`)** — **Northern Ireland `XI` goods ONLY** | Applies only to B2B EU goods dispatches from NI (`XI` prefix; Windsor Framework) | Periodic per HMRC `XI` guidance (monthly/quarterly). *GB Intrastat abolished post-Brexit* | HMRC (`XI` goods) |
| **Corporate Income Tax (CT600)** | **`CT600` XML + `iXBRL`** accounts & computations (FRC taxonomy; **CT600A** s.455 loans **35.75%**) · **`CT61`** quarterly WHT | Annual CT600 (`≤ £1.5M` lump sum; **QIPs** Large `£1.5M–£20M` / Very Large `> £20M`) | **Payment:** **9m + 1d** post-AP (Large QIPs m7/10/13/16; Very Large m3/6/9/12). **Filing:** **12 months** post-AP. **CT61:** **+14 days** post-quarter | HMRC |
| **Annual Accounts & Confirmation** | **Companies House** (`FRS 105` / `FRS 102` periodic review eff. 1 Jan 2026 / IFRS; **iXBRL software-only delayed to 1 Apr 2028**) + **`CS01`** Confirmation Statement (+ **ECCTA ID verification mandatory since 18 Nov 2025**) | Annual. Audit-exempt small `≤ £15m` rev / `£7.5m` BS / 50 FTE | **Accounts:** **9 months** post-ARD private (**6 months** PLC; 21m 1st accounts). **`CS01`:** within **14 days** of 12-mo review period end | **Companies House** (`gov.uk`) |
| **Payroll & Social Security (PAYE)** | **RTI `FPS`** (Full Payment Submission) & **`EPS`** (Employer Payment Summary) XML + **`P45`/`P60`/`P11D(b)`** | Every payday (`FPS`); monthly (`EPS` if claiming EA/no pay/statutory recovery) | **`FPS`:** on or before payday. **`EPS`:** **19th** of next tax month. **Pay:** **22nd** (19th post). **`P11D(b)`:** **6 Jul**; **Class 1A:** **22 Jul** | HMRC Transaction Engine |
| **DAC8 / CARF (Crypto)** | **OECD CARF XML** (UK RCASPs) | Collection from **1 Jan 2026** | First submission due **31 May 2027** (up to £300/user missing self-cert penalty) | HMRC |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Companies House** (incl. integrated **PSC** register) | `https://find-and-update.company-information.service.gov.uk/company/{crn}` · **REST API:** `https://api.company-information.service.gov.uk` (+ streaming API) | `auto_api (keyed/free)` *(free API key; HTTP Basic)* | Legal name, CRN, registered office, company status, company type, SIC codes, officers/directors (+ ECCTA verification status), **accounting reference date**, **next accounts due**, **next confirmation statement (`CS01`) due**, **PSCs**, charges, filing history PDFs/iXBRL, **insolvency/liquidation notices**. **Real-time / same-day** (+ live Streaming API). |
| **Tax / VAT Secondary** | **HMRC Check a UK VAT Number** (`check-vat-number/lookup`) + **EU VIES** (`XI` only) | `https://api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/{vrn}` | `auto_api (keyed/free)` *(OAuth2/public lookup)* | `GB` VAT registration validity, legal name, registered address, consultation ref number. Real-time. *(Use EU VIES for `XI` prefix.)* |
| **Beneficial Owners (UBO)** | **PSC Register** (*People with Significant Control*, inside Companies House) | `.../company/{crn}/persons-with-significant-control` | `auto_api (keyed/free)` *(integrated in Companies House API)* | Natural-person PSCs, nature of control, notified/verification dates. **Real-time / same-day**. |

---

## GR — Greece
Source dossier: [`legislation/gr.md`](legislation/gr.md) · Currency: `EUR` *(VAT prefix **`EL`**, NOT `GR`)* · Fiscal year: calendar

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (ΦΠΑ)** | **`Form 050`** (pre-filled from `myDATA` w/ locking tolerances; nil required) | Double-entry: **Monthly**. Single-entry: **Monthly** if started `≥ 1 Jan 2024` (A.1049/2025), legacy pre-2024 **Quarterly** (verify AADE election) | **Last working day** of the following month | **AADE** — `myAADE` (`aade.gr/en`) |
| **VAT Ledgers / myDATA / E-Inv** | **`myDATA` REST API XML** — **invoices `v1.0.12`**, **digital delivery notes `v2.0.2`** (`MARK`/`uid`/`cancelledByMark`); **B2G Peppol BIS 3.0 GR CIUS**; **POS–A.1155** | **Mandatory B2B e-inv (`ΥΠΑΗΕΣ`/Timologio):** P1 (`> €1M` 2023 rev) **2 Mar 2026**; P2 (rest) **2 Nov 2026** (**hard cut-off 1 Feb 2027**). Delivery Note Phase B1 **1 Jan 2027** | Real-time CTC clearance & POS linkage; retain 5 yrs (10+ yrs audit/disputes) | AADE `myDATA` / `ΥΠΑΗΕΣ` / `ΚΕΔ` (B2G) |
| **EC Sales List / VIES & Intrastat** | **`Form F4`** (supplies) / **`Form F5`** (acquisitions) · **Intrastat** (ELSTAT) | **Monthly**. Intrastat 2026: **Arrivals `€250,000`**, **Dispatches `€90,000`** | **F4 / F5:** **26th** of following month. Intrastat: monthly per ELSTAT schedule | `myAADE` (VIES) · **ELSTAT** (`statistics.gr`) |
| **Corporate Income Tax** | **`Form N`** (`22%` CIT; `80%` advance, `50%` yrs 1–3) | Annual return + up to **8 monthly instalments** (lump-sum discount 2%–4%) | **Form N:** **15 Jul** (2026: Wed **15 Jul 2026**). 1st inst.: **31 Jul**; final: **28 Feb T+1** | `myAADE` |
| **Annual Accounts & UBO** | **ELP** (Law 4308/2014) / IFRS (audit mandatory medium/large `> €5M BS / €10M rev / 50 FTE` ×2 yrs) | Annual (JMD 46982/2025 fines €1k–€100k for late GEMI) | AGM by **10 Sep** (calendar yr); **GEMI filing within 20 calendar days** of AGM | **GEMI** (`businessportal.gr`) |
| **Payroll & Social Security** | **`ERGANI II`** (live **16 Feb 2026**) · **`APD`** (e-EFKA) · **`ΦΜΥ`** (payroll WHT) | 14 salaries/yr; APD & ΦΜΥ monthly | **ΦΜΥ / WHT:** **end of 2nd month** after payment. **APD:** monthly (watch dated e-EFKA extensions) | **ERGANI II** (`ypergasias.gov.gr`) · **e-EFKA** · `myAADE` |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (Law 5354/2026 crypto 10% CGT eff. 1 Jan 2027) | Collection active from **1 Jan 2026** | First reporting in **2027** (voluntary disclosure open 9 Nov 2026–9 Nov 2027) | AADE |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **GEMI** (*Γενικό Εμπορικό Μητρώο*) | `https://www.businessportal.gr` · **Open Data API:** `https://opendata-api.businessportal.gr` (Swagger) | `auto_api (keyed/free)` *(free registration API key)* | 12-digit `GEMI` no., `AFM`, legal name, status, legal form, registered office, activity/NACE, board/representatives, corporate acts/publicity, financial statements links, liquidation/insolvency notices. Daily / near real-time. |
| **Tax / VAT Secondary** | **AADE `AFM`/VAT SOAP/REST** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `EL` VAT validity, legal name, address. Real-time. |
| **Beneficial Owners (UBO)** | **Central Beneficial Owners Register** (*GSIS*) | `https://www.gsis.gr` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, share/voting %. Updated within 60 days of change. |

---

## HR — Croatia
Source dossier: [`legislation/hr.md`](legislation/hr.md) · Currency: `EUR` · Fiscal year: calendar (custom CIT allowed)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (PDV)** | **`PDV` XML** (`ePorezna`; **`I-RA`, `U-RA`, `PPO` abolished 1 Jan 2026**, `NN 151/2025`) | **Monthly** default (threshold `€60,000`); **Quarterly** if prior-yr `< €110k` & no EU supplies | **Last calendar day of following month** (changed from 20th on 1 Jan 2026; aligns filing & payment) | **Porezna uprava** — **ePorezna** (`e-porezna.porezna-uprava.hr`) |
| **VAT Ledgers / Fiskalizacija 2.0** | **`eRačun` UBL 2.1 / EN 16931 / `HR-CIUS`** + mandatory 6-digit **`KPD 2025`** line code; **`Fiskalizacija 1.0`** B2C (`JIR`/`ZKI` + QR) | **Phase 1 (1 Jan 2026):** ALL VAT-registered B2B (+ B2G). **Phase 2 (1 Jan 2027):** non-VAT businesses too | Real-time CTC fiscalisation via `informacijski posrednici` (`AMS`/`MPS`). **`eIzvještavanje`** (rejections/collections): **20th** of following month. XML retained **6 yrs** (ledgers **11 yrs**) | Porezna uprava (`porezna.gov.hr/fiskalizacija`) |
| **EC Sales List / VIES & Intrastat** | **`PDV-S`** (acquisitions/rx services) + **`ZP`** (ESL) · **Intrastat** (Carinska/DZS) | **Intrastat 2026:** **Arrivals `€450,000`**, **Dispatches `€300,000`** | **`PDV-S` & `ZP`:** **last calendar day** of following month. **Intrastat:** **15th** of following month | ePorezna (`PDV-S`/`ZP`) · **DZS / Carinska** |
| **Corporate Income Tax** | **`Form PD`** (accrual) / **`Form PD-NN`** (cash) — `10% ≤ €1M` / `18% > €1M` (+ 50% excess margin `NN 142/2026`) | Annual return + monthly CIT advances | **30 Apr** N+1 (or last day of 4th mo post-FYE; balance due same day) | ePorezna |
| **Annual Accounts & UBO** | **`GFI-POD`** (HSFI / IFRS; audit if small exceeds ≥2 of `€2.5M BS / €5M rev / 25 FTE` or medium/large) | Annual (payroll lists & annual statements **permanent** retention) | **Statistical:** **30 Apr**. **Public (`RGFI`):** **30 Jun** (consolidated **30 Sep**) | **FINA** (`RGFI`, `fina.hr`) |
| **Payroll & Social Security** | **`JOPPD` XML** (`ObrazacJOPPD/v1-1`; Page B field 2 = residence, field 3 = work) + **HZMO** | HZMO hire: 8d before to **pre-start**. `JOPPD` per payment (`15th` unpaid rules) | **`JOPPD`:** **payday** (same day or next business day) | ePorezna (`JOPPD`) · **HZMO** (`mirovinsko.hr`) / REGOS |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (active **1 Jan 2026**) | Collection from **1 Jan 2026** | First reporting in **2027** (CGT/JOPPD `11`/`12` code `1006` due **1 Mar 2027** for 2026) | Porezna uprava |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Sudski registar** (Court Register, Min. of Justice) | `https://sudreg.pravosudje.hr` · **Open Data API:** `https://sudreg-data.gov.hr` | `auto_api (free/public)` *(official Open Data API)* | `MBS` (9 digits), `OIB`, legal name, registered office, legal form, status, activities, board/representatives, founders/members (d.o.o.), share capital, insolvency/liquidation notices. Daily sync. |
| **Tax / VAT Secondary** | **ePorezna** + **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `HR` (`PDV ID`) validity, legal name & address. Real-time. |
| **Beneficial Owners (UBO)** | **Registar stvarnih vlasnika** (FINA) | `https://www.fina.hr` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners & control %, updated within 30 days of change. |

---

## HU — Hungary
Source dossier: [`legislation/hu.md`](legislation/hu.md) · Currency: `HUF` · Fiscal year: calendar or custom

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (ÁFA)** | **`2665`** / **`eÁFA`** web or M2M XML (large filers mandatory `eÁFA` **1 Jul 2027**; **27%** std) | Monthly (yrs 1–2 / `> HUF 1M`); Quarterly (`−250k..+1M`); Annual (`AAM` cap `HUF 20M` 2026 → `22M` 2027) | M / Q: **20th** of following month. Annual: **25 Feb** N+1 | **NAV** (`nav.gov.hu`) |
| **VAT Ledgers / CTC / Audit** | **`Online Számla v3.0` REST/XML API** (`api.onlineszamla.nav.gov.hu/invoiceService/v3/`); **`e-Nyugta`** (eff. **1 Sep 2026**); **`NAV Audit XML`** (`szamlak`, 23/2014 NGM) | **Real-time ALL invoices** (B2B/B2C/EU/export). Receipt reporting grace to 31 Dec 2026. Hardware *e-pénztárgép* **1 Jul 2028** | Software inv: **real-time**. Paper inv: **4 cal days** (**1 day** if VAT `≥ HUF 500k`). Receipts: **3 cal days** (**7 days** from 1 Jan 2027). Audit XML: on demand | NAV Online Számla / KOBAK |
| **EC Sales List / VIES & Intrastat** | **`26A60`** (mandatory even for `eÁFA` filers!) · **Intrastat** (KSH) | **26A60:** M (or Q if Q VAT). **Intrastat 2026:** **Arrivals `HUF 500M`**, **Dispatches `HUF 200M`** | **`26A60`:** **20th** of following period. Intrastat: monthly per KSH schedule | NAV (`26A60`) · **KSH** (`ksh.hu`) |
| **Corporate Income Tax (TAO)** | **`2629`** (9% flat; 2027 **15%** if `≥ €500M` rev; alt. **10% KIVA**) + **HIPA** (`≤ 2%` local) | Annual + monthly (`> HUF 5M` prior TAO) or quarterly advances (20th). HIPA adv: **15 Mar & 15 Sep** | **`2629` & HIPA:** **31 May** N+1 (5th mo post-FYE) | NAV / Municipality |
| **Annual Accounts & UBO** | **`e-Beszámoló`** (Act C/2000; audit-exempt if rev `≤ HUF 600M` **AND** `≤ 50` staff ×2 yrs); **Net Wealth Tax** (Act LXXV/2026, `> HUF 1B` snapshot 31 Dec 2026) | Annual (8-yr retention) | **`e-Beszámoló`:** **5 months** post-FYE (**31 May**). First Wealth Tax return: **31 Aug 2027** | **Cégbíróság / e-Beszámoló** · NAV |
| **Payroll & Social Security** | **`08E`** (hire/exit/change) · **`2608`** (`2708` in 2027) person-level SZJA/TBJ/SZOCHO | `08E`: **before work starts**. `2608`: monthly | **`2608`:** **12th** of following month | NAV |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** | Collection from **1 Jan 2026** | First reporting due **~31 Mar 2027** (verify final NAV portal notice) | NAV |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **e-Cégjegyzék** (*Cégbíróság* / Company Information Service) | `https://www.e-cegjegyzek.hu` · Annual accounts: `https://e-beszamolo.im.gov.hu` | `manual_portal / agent_check` *(no free live open REST API; commercial/paid company-info feeds available; NAV Online Számla API validates taxpayers)* | Legal name, *Cégjegyzékszám*, `Adószám`, registered office, status, directors/signing rights, shareholders/owners, share capital, TEÁOR activities, published annual reports, bankruptcy/liquidation (*felszámolás*). Real-time / daily. |
| **Tax / VAT Secondary** | **NAV Taxpayer Query** (via Online Számla API) + **EU VIES REST API** | `https://api.onlineszamla.nav.gov.hu/invoiceService/v3/` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (keyed/free)` (NAV technical user) / `auto_api (free/public)` (VIES) | `HU` VAT status, tax number, group membership, legal name, address. Real-time. |
| **Beneficial Owners (UBO)** | ***Tényleges tulajdonosi nyilvántartás*** (NAV) | `https://nav.gov.hu` | `manual_portal / agent_check` *(bank-fed; restricted access)* | UBO identities & reliability index score. Continuous. |

---

## IE — Ireland
Source dossier: [`legislation/ie.md`](legislation/ie.md) · Currency: `EUR` · Fiscal year: entity-specific (PIT calendar)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **ROS XML `VAT3`** (`T1–T4, E1–E2, ES1–ES2, PA1`) + annual **`RTD`** (Return of Trading Details — 2026 dated pre/post **1 Jul 2026 9%** split) | **Bi-monthly** default (4/6-mo or M by Revenue approval). Thresholds: `€42.5k` services / `€85k` goods | **`VAT3`:** **19th** paper / **23rd** ROS of following month. **`RTD`:** **23rd** after FYE | **Revenue Commissioners** — **ROS** (`revenue.ie`) |
| **VAT Ledgers / E-Inv / Audit** | **`ie-rtd-sales-rate-evidence.json`**, **`ie-rtd-purchase-evidence.json`**, **`ie-vat-adjustment-evidence.json`**; **`AEPN`** (customs); **B2G Peppol EN 16931** | Revenue Peppol Authority **1 Jan 2027**. **B2B e-inv:** **1 Nov 2028** (Large Corporates + all receive), **1 Nov 2029** (intra-EU), **1 Jul 2030** (ViDA) | No SAF-T/CTC in 2026; retain records **6 years** (property CGS up to 20 yrs) | Revenue / OpenPeppol |
| **EC Sales List / VIES & Intrastat** | **VIES** (ROS XML) · **Intrastat** (`VIMA`, ROS) | VIES: M (Q if goods `≤ €50k/qtr`). **Intrastat:** **Arrivals `€750,000`**, **Dispatches `€750,000`** (stat value `> €5M` / `€34M`) | Both due **23rd** of following month via ROS | Revenue (ROS / VIMA) |
| **Corporate Income Tax (CT1)** | **`CT1` + `iXBRL`** accounts/comps (12.5% trading / 25% passive) + Preliminary Tax (`≤ €200k` 2026 / `€350k` 2027 small) | Annual + 1 instalment (small) or 2 instalments (large: m6 45%, m11 90%) | Prelim: **m11 / 23rd** (+ large m6 / 23rd). **`CT1` + `iXBRL`:** **9 months** post-AP (**23rd** via ROS) | Revenue (ROS) |
| **Annual Accounts & UBO** | **`Form B1`** + financial statements (FRS 105 / 102 / IFRS; audit-exempt small `≤ €15M rev / €7.5M BS / 50 FTE`) | Annual (€100 day 1 + €3/d penalty, cap €1,200; reformed 5-yr audit-exemption forfeiture rule) | **`B1`:** **ARD + 56 days** (max `FYE + 9m + 56d`). **RBO:** 5 mo post-incorp, update within 14d | **CRO** (`CORE`, `cro.ie`) · **RBO** |
| **Payroll & Social Security** | **PAYE Modernisation** (ROS XML w/ `RPN`) + **ERR** (Enhanced Reporting Requirements) + **MyFutureFund** (`NAERSA`, live 1 Jan 2026) | Real-time per pay run; monthly deemed return | **Submission:** **on or before payday**. Deemed statement: **14th** next mo. **Pay:** **14th** (**23rd** ROS DD). **`DWT`:** **14th**. **`ePSWT`:** `F30`/`F35` | Revenue (ROS) / NAERSA |
| **DAC8 / CARF (Crypto)** | **OECD CARF / DAC8 XML** | Collection from **1 Jan 2026** | First report to Revenue due **31 May 2027** (EU exchange Sep 2027) | Revenue (`revenue.ie`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **CRO** (*Companies Registration Office*, CORE) | `https://core.cro.ie` · Open Data: `https://data.gov.ie` | `auto_api (free/public)` open data / `manual_portal` live *(CRO paid account / bulk API for filings)* | Company number, legal name, status, registered office, company type, **ARD**, **last/next accounts due**, **B1 filing status**, directors/secretary, charges, insolvency/strike-off notices. Daily open-data / portal updates. |
| **Tax / VAT Secondary** | **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `IE` VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **RBO** (*Central Register of Beneficial Ownership*) | `https://rbo.gov.ie` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, % ownership/control. Updated within 14 days. |

---

## IT — Italy
Source dossier: [`legislation/it.md`](legislation/it.md) · Currency: `EUR` · Fiscal year: calendar default

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (IVA)** | **`F24`** (*Liquidazione*) + **`LIPE` XML** (quarterly) + **Annual `Dichiarazione IVA`** | Monthly (`> €500k` svcs / `> €800k` goods); Quarterly (+1% interest). **`Acconto IVA`** (88%) | M: **16th** next mo. Q: **16 May, 20 Aug, 16 Nov** (Q4 **16 Mar**). **LIPE:** **31 May, 30 Sep, 30 Nov, 28 Feb** (Q4 absorbed if Annual filed by Feb). **Annual:** **1 Feb–30 Apr**. **Acconto:** **27 Dec** (2026: 28 Dec) | **Agenzia delle Entrate (`AdE`)** (`agenziaentrate.gov.it`) |
| **VAT Ledgers / FatturaPA / SdI** | **`FatturaPA` XML `v1.2.3`** (specs v1.4; **`v1.2.4` + `RF21` 11 Jan 2027**), `FPR12`/`FPA12`, **`IT{piva}_{prog}.xml`**; **`Esterometro` via SdI** (`TD16–TD28`); **RT + logical POS linkage** (portal live 5 Mar 2026) | **Universal mandatory B2G/B2B/B2C** (incl. *forfettari*); *conservazione sostitutiva* XML (+3 mo post income-tax return). **POS–RT:** initial **20 Apr 2026** | **`TD01`:** **12 days** post tax point. **`TD24`:** **15th** next mo. **Esterometro `TD17–19`:** **15th** next mo. **`NS` reject:** resubmit **5 days** | **SdI** (*Sistema di Interscambio*) / *Fatture e Corrispettivi* |
| **EC Sales List / Intrastat** | **`INTRA 1-bis`/`1-quater`** (dispatches/svcs) · **`INTRA 2-bis`/`2-quater`** (acquisitions/rx) | Q `≤ €50k/qtr`, M `> €50k/qtr`. **`INTRA 2-bis` raised to `€2,000,000/qtr`** (ADM 84415/2026, 25 Feb 2026); `2-quater` `> €100k/qtr` | **25th** of following month (M or Q) | **ADM** (`adm.gov.it`) |
| **Corporate Income Tax (IRES/IRAP)** | **`Redditi SC` + `IRAP`** (24% IRES + 3.9% IRAP std; **D.Lgs. 117/2026** new TUIR eff. 1 Jan 2027) + **`F24`** (*saldo* + 2 *acconti*) | Annual + 40%/60% *acconti* (50%/50% ISA; DST 30% adv 30 Nov) | ***Saldo* + 1st Acconto:** **30 Jun** (+30d w/ +0.40%). **2nd Acconto:** **30 Nov** (no instalments). **Return:** **31 Oct** (2026: **2 Nov 2026**) | **AdE** (`Entratel`/`Fisconline`) |
| **Annual Accounts & UBO** | **`XBRL` (`OIC`)** via *ComUnica/Telemaco* (S.r.l. audit if >1 of `€4M BS / €4M rev / 20 FTE` ×2 yrs, Art. 2477 c.c.) | Annual (10-yr retention; LUL payroll 5 yrs) | Within **30 days** of shareholder approval (AGM typically May/Jul) | **Registro delle Imprese** (`registroimprese.it`) |
| **Payroll & Social Security** | **`UNILAV`** (pre-hire) · **`UniEmens` XML** (INPS) · **`F24`** (`1001`/`1040`/`1035`) · **`CU`** (*Certificazione Unica*) | UNILAV **day before start**; monthly UniEmens & F24; annual CU | **`F24`:** **16th** next mo. **`UniEmens`:** **last day** next mo. **`CU`:** **16 Mar** (employees) / **30 Apr** (autonomous) | **INPS** (`inps.it`) / **INAIL** / AdE |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (crypto CGT **33%**, MiCAR EUR EMT **26%**) | Collection from **1 Jan 2026** | First reporting to AdE in **2027** | **AdE** |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Registro delle Imprese** (*Camere di Commercio* / InfoCamere) | `https://www.registroimprese.it` · Telemaco / InfoCamere API | `auto_api (keyed/paid)` *(institutional/developer paid subscription via InfoCamere)* | Legal name, *Partita IVA*, *Codice Fiscale*, **`REA`**, **PEC email**, status, registered office, ATECO codes, directors/officers, shareholders (*S.r.l.*/*S.p.A.*), share capital, filed **XBRL `bilanci`**, insolvency/liquidation (*fallimento*/liquidazione). **Daily / near real-time**. |
| **Tax / VAT Secondary** | **AdE Partita IVA Check** + **EU VIES REST API** | `https://telematici.agenziaentrate.gov.it` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `IT` VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | ***Registro dei Titolari Effettivi*** (Unioncamere) | `https://titolareeffettivo.registroimprese.it` | `manual_portal / agent_check` *(restricted / implementation litigation updates)* | Beneficial owners, control chain. Annual confirmation. |

---

## LT — Lithuania
Source dossier: [`legislation/lt.md`](legislation/lt.md) · Currency: `EUR` · Fiscal year: calendar or custom

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (PVM)** | **`FR0600`** XML (EDS) · **`PVM101`** (SVS SME exempt; `€45k` domestic cal yr; **9% abolished 1 Jan 2026**) | **Monthly** default; Quarterly if `< €300k` rev w/ VMI approval | **25th** of following month (`PVM101` also **25th**) | **VMI** — **EDS** (`vmi.lt/evmi/en/`) |
| **VAT Ledgers / i.SAF / SAF-T** | **`i.SAF` (`iSAF1.2` XML)** (16 Dec 2025 VMI classifier: `PVM58–60` 12%); **`i.SAF-T LT v2.01`** XML; **`i.VAZ`** waybills; **`i.EKA`** smart POS; **SABIS** B2G (Peppol BIS 3.0) | **`i.SAF` monthly** (all ordinary VAT payers; SVS exempt). `i.SAF-T`: on-demand audit | **`i.SAF`:** **20th** of following month. `i.VAZ`: pre-dispatch. B2B e-inv voluntary in 2026 | VMI — **`i.MAS`** / **SABIS** (B2G) |
| **EC Sales List / VIES & Intrastat** | **`FR0564`** (EDS) · **Intrastat** `UPS-01` (dispatches) / `UPS-02` (arrivals) | **Intrastat 2026:** Dispatches **`€400,000`** (stat `€10M`), Arrivals **`€600,000`** (**2027: `€3M`**, stat `€7M`) | **`FR0564`:** **25th** of following month. **Intrastat:** **10th working day** of following month | EDS (`FR0564`) · **State Data Agency** (`stat.gov.lt`) |
| **Corporate Income Tax** | **`PLN204`** (`17%` std / `7%` ≤€300k / `0%` yrs 1–2) + **`PLN203`** advances | Advances if prior taxable income `> €300k` | **`PLN203`:** **15 Mar, 15 Jun, 15 Sep, 15 Dec**. **`PLN204` & pay:** **15 Jun** N+1 (15th of 6th mo post-FYE) | VMI — EDS |
| **Annual Accounts & UBO** | **VAS** / IFRS (audit if ≥2 of `€3.5M rev / €1.8M BS / 50 FTE`) | Annual (10-yr retention; payroll up to 50 yrs) | **5 months** post-FYE (**Law XV-386**, FYs ending `≥ 1 Jul 2026`; calendar 2026 → **31 May 2027**) | **Registrų centras** (`JAR`, `registrucentras.lt`) · **JANGIS** |
| **Payroll & Social Security** | **`SAM`** (Sodra) · **`GPM313`** (PIT withheld) · **`1-SD` / `2-SD`** (hire/exit) · **`GPM311`** annual PIT | Monthly SAM/GPM313; `2-SD` **next working day** post-exit | **`SAM` & `GPM313`:** **15th** of following month (filing & payment) | **Sodra** (`sodra.lt`) · VMI (EDS) |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** | Collection active from **1 Jan 2026** | First reporting to VMI in **2027** | VMI |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Registrų centras — JAR** (*Legal Entities Register*) | `https://www.registrucentras.lt/en/` · Open Data: `https://data.gov.lt` / `registrucentras.lt` | `auto_api (free/public)` open data / `auto_api (keyed/paid)` live API | 9-digit `JAR` code, legal name, status, registered office, legal form, manager/director, share capital, annual financial statement filing dates & PDFs/sets, liquidation/bankruptcy notices. Daily/periodic open data; live API keyed. |
| **Tax / VAT Secondary** | **VMI VAT Registry** + **EU VIES REST API** | `https://www.vmi.lt` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `LT` VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **JANGIS** (*Naudos gavėjų informacinė sistema*, Registrų centras) | `https://www.registrucentras.lt` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, control chain. Event-driven. |

---

## LU — Luxembourg
Source dossier: [`legislation/lu.md`](legislation/lu.md) · Currency: `EUR` · Fiscal year: calendar or broken FY

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (TVA)** | **`eCDF` XML/portal** (17% std; `€50k` SME franchise) | Annual (`≤ €112k`); **Quarterly + Annual** (`€112k–€620k`); **Monthly + Annual** (`> €620k`) | Periodic M/Q: **before 15th** of following period. Annual: **1 Mar** (annual-only) / **1 May** (M/Q filers) | **AED** — **eCDF** (`pfi.public.lu`) |
| **VAT Ledgers / FAIA / E-Inv** | **`FAIA` (`SAF-T LU v2.01` XML)** mapped to **PCN 2020**; **B2G Peppol EN 16931** (MyGuichet) | **FAIA:** on-demand AED audit export (mandatory readiness). **B2G mandatory** since 2023. B2B voluntary in 2026 | Retain books/invoices/PCN **10 yrs** | AED / Guichet.lu / Peppol |
| **EC Sales List / VIES & Intrastat** | ***État récapitulatif*** (`eCDF`) · **Intrastat** (`IDEP.WEB`, STATEC) | ESL: AED-assigned M/Q (may differ from TVA). **Intrastat 2026:** Arrivals `< €250k` exempt / `< €375k` simp / `< €4M` det; Dispatches `< €200k` / `< €375k` / `< €8M` | **ESL:** **25th** of following month. **Intrastat:** monthly per STATEC calendar | eCDF (ESL) · **STATEC** (`IDEP.WEB`) |
| **Corporate Income Tax (IRC/ICC/NWT)** | **`Form 500`** (MyGuichet, LuxTrust; `23.87%` Lux City 2026; Bill 8800 `22.80%` 2027) + **IF/NWT** (`min €535/€1,605/€4,815`) | Annual + quarterly *avances* | IRC/ICC *avances*: **10 Mar/Jun/Sep/Dec**. IF/NWT: **10 Feb/May/Aug/Nov**. **`Form 500`:** **31 Dec N+1** (FY 2026 → **31 Dec 2027**) | **ACD** — MyGuichet.lu (`impotsdirects.public.lu`) |
| **Annual Accounts & UBO** | **PCN 2020** + **LUX GAAP / IFRS** (no micro tier! Small `≤ €7.5M BS / €15M rev / 50 FTE` audit-exempt) | Annual | AGM **6 mo**; **eCDF / RCS deposit +1 mo** = **max 7 months** post-FYE (**31 Jul 2027**) | **RCS / LBR** (`lbr.lu`) / eCDF |
| **Payroll & Social Security** | **`DECSAL`** (**SECUline** / CCSS) · **`RTS`** (ACD wage tax WHT) | Monthly DECSAL (payday end of month); RTS M/Q/A per volume | **RTS:** within **10 days** after assigned period. **DECSAL:** monthly per CCSS SECUline schedule | **CCSS** (`ccss.public.lu`) · ACD |
| **DAC8 / CARF (Crypto)** | **Law of 27 Mar 2026** (OECD CARF / DAC8 XML) | Collection from **1 Jan 2026** | First reporting due **30 Jun 2027** | **ACD** (`impotsdirects.public.lu`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **RCS / LBR** (*Registre de Commerce et des Sociétés*) + **RESA** | `https://www.lbr.lu` | `manual_portal / agent_check` *(open web lookup & free RESA PDFs; bulk XML/data extraction governed by LBR license)* | `RCS` no. (`B...`), *Matricule*, legal name, registered office, legal form, status, managers/directors/auditors, shareholders (S.à r.l.), share capital, FYE, **filed annual accounts (`eCDF`)**, **RESA** publications, insolvency/liquidation notices. Daily. |
| **Tax / VAT Secondary** | **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `LU` VAT ID validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **RBE** (*Registre des Bénéficiaires Effectifs*, LBR) | `https://www.lbr.lu` | `manual_portal / agent_check` *(restricted post-ECJ)* | Beneficial owners, nature/extent of interest. Updated within 1 mo of change. |

---

## LV — Latvia
Source dossier: [`legislation/lv.md`](legislation/lv.md) · Currency: `EUR` · Fiscal year: calendar or articles-defined

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (PVN)** | **VID EDS `PVN` XML** (+ annexes **`PVN 1-I/II/III`, `PVN 2`, `PVN 3`**) | **Monthly** (first 6 mo, `> €50k`, or EU supplies); Quarterly below `€50k` (threshold `€50k`, tolerance `€55k`) | **File:** **20th** of following month. **Pay:** **23rd** (Single Tax Account) | **VID** — **EDS** (`eds.vid.gov.lv`) |
| **VAT Ledgers / E-Inv / Audit** | **VID EDS XML**; **EN 16931 / Peppol BIS 3.0** (`e-address` `latvija.gov.lv`) | **B2G mandatory 1 Jan 2025**; **B2G data transmission to VID mandatory 1 Jan 2026** (**5 working days**). **B2B mandatory 1 Jan 2028** | Source docs **5 yrs**; registers & post-1999 payroll **10 yrs** (pre-1999 payroll **75 yrs**) | VID EDS |
| **EC Sales List / VIES & Intrastat** | **`PVN 2`** (EU supplies annex) · **Intrastat** (`e-Pārskats`, CSP) | **Intrastat 2026:** **Arrivals `€380,000`** (`1B` `€5.5M`), **Dispatches `€220,000`** (`2B` `€7.5M`) | `PVN 2`: **20th** w/ PVN return. Intrastat: monthly per CSP schedule (typically 10th) | VID EDS · **CSP** (`stat.gov.lv`) |
| **Corporate Income Tax (UIN)** | **Monthly `UIN deklarācija` XML** (0% retained / `20/80` std or opt. `15/85` + 6% PIT alt. eff. 1 Jan 2026) | Monthly only when taxable object arises (mandatory final month of FY) | **File:** **20th** of following month. **Pay:** **23rd** (Single Tax Account) | VID EDS |
| **Annual Accounts & UBO** | **Annual Financial Statements** via **VID EDS single-window** (review `> €500k BS / €1M rev / 25 FTE`; audit `> €1M / €2M / 50`) | Annual (auto-forwarded to Enterprise Register `UR`) | **Micro/Small:** **5 mo** (**31 May**). **Medium/Large/Consol.:** **7 mo** (**31 Jul**). Also ≤1 mo post-approval | **VID EDS** → **UR** (`ur.gov.lv`) |
| **Payroll & Social Security** | **New-hire notice** (EDS) · **`DDZ`** (*Darba devēja ziņojums* XML) | New-hire **≥1 hr before start**; `DDZ` monthly | **File `DDZ`:** **17th** next mo. **Pay:** **23rd** (Single Tax Account). MUN Q return **15th**, pay **23rd** | VID EDS / **VSAA** (`vsaa.gov.lv`) |
| **DAC8 / CARF (Crypto)** | **EU DAC8** (active **1 Jan 2026**) | Collection from **1 Jan 2026** | First reporting to VID in **2027** | VID |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Uzņēmumu reģistrs (UR)** (*Register of Enterprises*) | `https://www.ur.gov.lv` · Open Data: `https://data.gov.lv` (CKAN CSV/JSON/XML) | `auto_api (free/public)` *(bulk CC0/open datasets on data.gov.lv; live API via UR/partner)* | 11-digit UR reg no., legal name, status, registered office, legal form, **directors/board members**, **shareholders**, **UBO records**, share capital, insolvency/liquidation notices, restructuring. Daily open-data refresh. |
| **Tax / VAT Secondary** | **VID Taxpayer Registry** + **EU VIES REST API** | `https://www.vid.gov.lv` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `LV` VAT validity, name & address, tax debt / status. Real-time. |
| **Beneficial Owners (UBO)** | ***Patieso labuma guvēju reģistrs*** (integrated in UR) | `https://www.ur.gov.lv` / `data.gov.lv` | `auto_api (free/public)` *(open-data dataset published by UR; verify live access scope)* | Natural-person UBOs, nationality, residence country, control type. Updated within 14 days of change. |

---

## MT — Malta
Source dossier: [`legislation/mt.md`](legislation/mt.md) · Currency: `EUR` · Fiscal year: entity-specific (PIT calendar)

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return** | **MTCA VAT Portal CSV/XML** (Art. 10 mandatory w/in 30d unless **Art. 11 `≤ €35,000`**; Art. 11A `€100k` EU SME) | **Quarterly** (Art. 10); **Annual** (Art. 11) | **Art. 10:** **15th** paper / **22nd** online of **2nd month** post-Q. **Art. 11:** **15 Feb** (**22 Mar** online grace) | **MTCA** (`mtca.gov.mt`) |
| **VAT Ledgers / E-Inv / Audit** | `mt-purchase-document-reconciliation.json`, `mt-sales-turnover-evidence.csv`; **B2G Peppol BIS 3.0** (UBL XML) | B2G receive mandatory. B2B voluntary in 2026 (no SAF-T/CTC). Fiscal receipts for B2C | Retain company records **10 yrs**, VAT **6 yrs** (OSS **10 yrs**; immovable CG **26 yrs**) | MTCA / OpenPeppol |
| **EC Sales List / VIES & Intrastat** | **Recapitulative Statement** (MTCA) · **Intrastat** (NSO) | VIES: M (Q if svcs or goods `≤ €50k/qtr`). **Intrastat:** **`€700/yr`** Arrivals & **`€700/yr`** Dispatches | **VIES:** **15th** of following month. **Intrastat:** **10th business day** of following month | MTCA (VIES) · **NSO** (`nso.gov.mt`) |
| **Corporate Income Tax** | **MTCA CFS / CIT Return** (35% full imputation / 6/7ths = 5% eff. / **opt. 15% FITWI**, LN 188/2025) + Provisional Tax | Annual + 3 provisional instalments (**20% / 30% / 50%**) | Provisional: **30 Apr, 31 Aug, 21 Dec**. **Return & pay:** **later of 9 mo post-FYE or 31 Mar `T+1`** (FY 2026 → **30 Sep 2027**) | MTCA |
| **Annual Accounts & UBO** | **GAPSME** / IFRS (`LN 139/2025` micro audit exemption: 2/3 of `€46.6k BS / €93k rev / 2 FTE` = ISRE 2400 review, 3/3 = exempt) + **Annual Return** | Annual (CSR/LN 39/2026 sustainability for large/PIE) | **Accounts:** approve **10 mo** (**7 mo** PLC) + file **`+42 days`** (FY 2026 → **12 Dec 2027**). **Annual Return:** anniversary **+42 days** | **MBR** (`BAROS`, `mbr.mt`) |
| **Payroll & Social Security** | **Jobsplus** Engagement/Exit · **FSS `FS5`** (monthly) · **`FS3` & `FS7`** (annual) | Jobsplus: max **4 working days**. `FS5` monthly (incl. 0.3% MLF); `FS3`/`FS7` annual | **`FS5`:** **last day of following month**. **`FS3` & `FS7`:** **15 Feb `T+1`** | MTCA (FSS) · **Jobsplus** (`jobsplus.gov.mt`) |
| **DAC8 / CARF (Crypto)** | **`mtca-carf-xml-ln162-2026`** (LN 162/2026) | Collection from **1 Jan 2026** | First reporting due **30 Sep 2027** *(check MTCA portal for potential **April 2027** window)* | MTCA |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Malta Business Registry (`MBR` / `BAROS`)** | `https://mbr.mt/` · **OpenAPI:** `https://openapi.baros.mbr.mt` | `auto_api (keyed/free)` / `paid` *(BAROS API packages for subject persons & registered users)* | `C`-number, legal name, status, registered office, incorporation date, directors/company secretary/legal reps, shareholders, share capital, annual returns & filed accounts, strike-off/liquidation notices. Real-time / same-day. |
| **Tax / VAT Secondary** | **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `MT` VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **MBR Beneficial Ownership Register** | `https://mbr.mt/` | `manual_portal / agent_check` *(restricted / subject-person access)* | Beneficial owners, % ownership/control. Annual confirmation w/ Annual Return. |

---

## NL — Netherlands
Source dossier: [`legislation/nl.md`](legislation/nl.md) · Currency: `EUR` · Fiscal year: calendar or custom *(excl. BES `BQ`)*

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (BTW)** | **Mijn Belastingdienst Zakelijk / `SBR` XML** (+ `Suppletie btw` if error `> €1,000` within 8 wks) | **Quarterly** (default) or Monthly (`KOR` threshold **`€20,000`**, 4-wk notice) | **Last day of following month** (annual 2026: **31 Mar 2027**; foreign **+2 mo**) | **Belastingdienst** / Digipoort (`SBR`) |
| **VAT Ledgers / XAF / E-Inv** | **`XAF 3.2`** XML (**`XAF 4.0` mandatory 1 Jan 2027**, RGS-mapped); **`NLCIUS` / `SI-UBL 2.0`** (B2G Peppol); `nl-icp-customer-invoice-evidence.json` | B2G mandatory. B2B voluntary in 2026 (no CTC). Retain **7 yrs** (**10 yrs** immovable / OSS) | XAF on audit demand / accountant handoff | Belastingdienst (`odb.belastingdienst.nl/auditfiles/`) |
| **EC Sales List / VIES & Intrastat** | **`Opgaaf ICP`** · **Intrastat** (`IDEP+`, CBS notice-only — no self-assessed threshold; ~`€800k`/`€1M` ref) | ICP: M if EU goods `> €50k/qtr` (4-Q lookback). Intrastat: monthly if CBS notifies | **ICP:** last day of following month. **Intrastat:** **10th working day** of following month | Belastingdienst (ICP) · **CBS** (`cbs.nl`) |
| **Corporate Income Tax (Vpb)** | **`SBR` / `XBRL` (Digipoort)** (19% `≤ €200k` / 25.8% `> €200k`) + provisional assessment | Annual (+ optional provisional assessments) | **1 June N+1** (FY 2026 → **1 Jun 2027**; broken FY **5 mo** post-FYE; **Becon** advisor ext. ~1 Nov+) | Belastingdienst / Digipoort |
| **Annual Accounts & UBO** | **`SBR` / `XBRL`** (BW2 Title 9; audit-exempt micro & small `≤ €7.5M BS / €15M rev / <50 FTE` ×2 yrs) | Annual (late filing = economic offence) | **8 days** post-adoption; **max 12 months** post-FYE (**31 Dec 2027** for FY 2026) | **KVK** (`kvk.nl`) |
| **Payroll & Social Security** | **`Loonaangifte` XML** (wage tax + employee insurance + Zvw) | Monthly or 4-weekly | **Last day of following month** (payment & filing) | Belastingdienst / UWV |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** | Collection from **1 Jan 2026** | First annual report due **31 Jan 2027** | Belastingdienst |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **KVK** (*Kamer van Koophandel* — Handelsregister) | `https://www.kvk.nl/` · **API:** `https://api.kvk.nl/api/v2/zoeken` + `v1/basisprofielen/{kvk}` | `auto_api (keyed/paid)` *(free sandbox; production API key & per-call fee)* | `KVK` 8-digit no., `RSIN`, legal name/trade names, legal form, status, registered office & branches, SBI codes, statutory directors/authorized signatories, incorporation/dissolution dates, filed annual accounts status, insolvency/bankruptcy (*faillissement*). **Real-time**. |
| **Tax / VAT Secondary** | **EU VIES REST API** *(block internal `OB-nummer` from public outputs!)* | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `NL` (`btw-id`) validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **UBO-register** (KVK) | `https://www.kvk.nl` | `manual_portal / agent_check` *(restricted post-ECJ; obliged entities)* | UBOs, ownership band (>25%/50%/75%). Event-driven. |

---

## PL — Poland
Source dossier: [`legislation/pl.md`](legislation/pl.md) · Currency: `PLN` · Fiscal year: calendar or elected 12-mo CIT FY

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return & Ledger** | **`JPK_V7M(3)`** (ns `http://crd.gov.pl/wzor/2025/12/19/14090/`) / **`JPK_V7K(3)`** (ns `.../14089/`) — combines register + return + `NrKSeF` (`OFF`/`BFK`/`DI`) + *system kaucyjny* | **Monthly** (`JPK_V7M(3)`); **Quarterly** small `≤ €2M` (`JPK_V7K(3)` — M1–M2 register only, M3 + decl). Exempt cap **PLN 240k** | **25th** of following month (next working day if weekend/holiday) | **KAS / MF** (`podatki.gov.pl`) |
| **KSeF / JPK_CIT / On-Demand JPK** | **KSeF 2.0 `FA(3)` XML**; **`JPK_KR_PD`** (annual GL + tax tags; **`JPK_ST_KR` exempt 2026–2028**); on-demand **`JPK_FA`, `JPK_MAG`, `JPK_WB`**; PIT `JPK_PKPIR`/`JPK_EWP` | **KSeF 2.0:** 1 Feb 2026 (`> PLN 200M`), **1 Apr 2026** (all); micro `≤ PLN 10k/mo` grace ends **31 Dec 2026**. **JPK_KR_PD P2:** 2026 monthly-VAT CIT | **KSeF:** real-time/offline upload. **`JPK_KR_PD` (2026):** **Mon 2 Aug 2027** (Art. 12 § 5 Ordynacja). **PIT `JPK_PKPIR`/`EWP`:** **30 Apr 2027**. On-demand: ~3d+ | **KAS** / **KSeF** (`ksef.podatki.gov.pl`) |
| **EC Sales List / VIES & Intrastat** | **`VAT-UE`** · **Intrastat** (`PUESC`, KAS) | Monthly (Intrastat thresholds published annually by KAS; not in dossier) | **`VAT-UE`:** **25th** of following month. **Intrastat:** **10th** of following month | KAS / `puesc.gov.pl` |
| **Corporate Income Tax (CIT)** | **`CIT-8`** (`19%` / `9%` small) / **`CIT-8E`** (Estonian `10%`/`20%`) + **`IFT-2R`** / **`CIT-10Z`** WHT | Annual + monthly advances (`20th`; Q small/startups) | **`CIT-8`/`8E` & `IFT-2R`:** **31 Mar** N+1 (end of 3rd mo). **`CIT-10Z`:** **31 Jan** | KAS (`e-Deklaracje`) |
| **Annual Accounts & UBO** | **`e-Sprawozdania Finansowe` XML** (`JednostkaInna`/`Mala`/`Mikro`, PLN; audit ≥2 of `€3.125M BS / €6.25M sales / 50 FTE` = `PLN 13.21M / 26.42M`) | Annual (5-yr books; **10-yr KSeF**; 10/50-yr payroll) | Prepare **31 Mar**; Approve **30 Jun**; **RDF/KRS file within 15 days** of approval (latest **15 Jul**) | **RDF / eKRS** (`ekrs.ms.gov.pl`) · **CRBR** |
| **Payroll & Social Security** | **`ZUS ZUA`** (hire) · **`ZUS DRA`/`RCA`/`RSA`** (`KEDU` XML) · **`RUD`** (*dzieło*) · **`PIT-4R`** | `ZUA`/`RUD`: **7 days**. Monthly ZUS; annual PIT-4R | **ZUS:** **15th** (legal persons) / **20th** (JDG/others) / 5th (budget). **`PIT-4R`:** **31 Jan** (2026: **1 Feb 2027**) | **ZUS PUE / Płatnik** (`zus.pl`) · KAS |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** (cross-checked vs `PIT-38`) | Collection from **1 Jan 2026** | First reporting to KAS due **30 Jun 2027** (EU exchange **30 Sep 2027**) | KAS |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **KRS** (*National Court Register*) + **CEIDG** (sole traders) | `https://ekrs.ms.gov.pl` · **Live REST API:** `https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/{krs}?rejestr=P&format=json` · CEIDG: `https://biznes.gov.pl` | `auto_api (free/public)` *(KRS keyless live JSON; CEIDG free keyed API)* | 10-digit `KRS`, `NIP`, `REGON`, legal name, registered office, legal form, status, management board/representation, shareholders (`Sp. z o.o.` `>10%`), share capital, PKD activities, **RDF annual accounts**, insolvency/bankruptcy/restructuring notices. **Real-time**. |
| **Tax / VAT Secondary** | ***Biała Lista Podatników VAT*** (KAS White List) + **EU VIES** | `https://wl-api.mf.gov.pl/api/search/nip/{nip}?date=YYYY-MM-DD` · Lookup: `podatki.gov.pl/wykaz-podatnikow-vat-wyszukiwarka` | `auto_api (free/public)` *(keyless REST; daily snapshot & bank-account whitelist mandatory `≥ PLN 15k`)* | Active/exempt/deregistered VAT status, `NIP`, `REGON`, `KRS`, **verified corporate bank account numbers**, historical snapshots. **Daily**. |
| **Beneficial Owners (UBO)** | **CRBR** (*Centralny Rejestr Beneficjentów Rzeczywistych*) | `https://crbr.podatki.gov.pl` | `auto_api (free/public)` *(public lookup portal/XML export; check live access policy)* | Natural-person UBOs, ownership/control rights, PESEL/DOB/citizenship. Updated within 14 working days. |

---

## PT — Portugal
Source dossier: [`legislation/pt.md`](legislation/pt.md) · Currency: `EUR` · Fiscal year: calendar *(PT-CONT / PT-MA / PT-AC / CINM)*

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (IVA)** | **`DP IVA`** (Portal das Finanças; 23% mainland / 22% MA / 16% AC; Art. 53 `€15k`) | **Monthly** (`≥ €650k` prior-yr rev); **Quarterly** (`< €650k`). VAT groups live 1 Jul 2026 | **File:** **20th of 2nd following month** (Jun/Q2 → **20 Sep**). **Pay:** **25th** (Jun/Q2 → **25 Sep**) | **AT** — Portal das Finanças (`portaldasfinancas.gov.pt`) |
| **VAT Ledgers / SAF-T / E-Inv** | **`SAF-T (PT) XML v1.04_01`** (`e-Fatura`, bare `<ATCUD>` + QR + RSA-SHA1 chain); **Accounting SAF-T** (Lei 73-A/2025: 2027/2028; OE 2027 +1 yr pending); **`CIUS-PT`** B2G XML | **Billing SAF-T:** **monthly** (even nil). **B2G PME:** mandatory **1 Jan 2027**. **PDF QES:** 1 Jan 2027 (OE 2027 → 2028 pending) | **Billing SAF-T / e-Fatura:** **5th** of following month. Retain **10 yrs** | AT (*e-Fatura*) / eSPap (*Portal BASE*) |
| **EC Sales List / VIES & Intrastat** | ***Declaração Recapitulativa*** · **Intrastat** (`INE WebInq`) | ESL: M if M VAT or EU `> €50k/qtr`, else Q. **Intrastat 2026:** Mainland/AZ **`€650k`/`€600k`**; Madeira **`€50k`/`€50k`** (stat `€6.5M`) | **ESL:** **20th** of next mo (M) / **20th** of M+2 (Q). **Intrastat:** **15th** of following month | AT (ESL) · **INE** (`ine.pt`) |
| **Corporate Income Tax (IRC)** | **`Modelo 22`** (`19%` / `15%` PME `≤ €50k`; MA/AC `13.3%`; CINM `5%`) + **`PPC`** advances | Annual + 3 `PPC` instalments | **`PPC`:** **31 Jul, 30 Sep, 15 Dec**. **`Modelo 22`:** **31 May** N+1 (often extended to Jun) | AT |
| **Annual Accounts & UBO** | **`IES / DA`** (consolidates SNC accounts + INE + BdP; EU 2023/2775 thresholds DL 126-B/2025); **`RCBE`** UBO | Annual (10-yr retention) | **`IES / DA`:** **15 Jul** N+1. **`RCBE`:** annual confirmation (31 Dec) / 30d change | AT / **IRN** (*Portal da Justiça*) / INE / BdP |
| **Payroll & Social Security** | **AT `DMR`** (IRS withholding) · **SS `DMR`** (*Declaração Mensal de Remunerações*) / optional **SCC** (mandatory **1 Jan 2027**) | Monthly (14 payments/yr; telework code `A27`) | **AT `DMR`:** **10th** next mo. **SS:** **10th** (Aug ext. for Jul; **SCC** confirm **20th**); pay **10th–25th** | AT (`DMR`) · **Segurança Social** (`seg-social.pt`) |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** | Collection from **1 Jan 2026** | First automatic reporting to AT in **2027** | AT |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **IRN / *Portal da Justiça*** (*Registo Comercial* / *Certidão Permanente*) | `https://publicacoes.mj.pt` · `https://justica.gov.pt` | `manual_portal / agent_check` *(public legal-acts notices free; live structured access via paid Certidão Permanente token or public-admin interoperability)* | `NIPC`, legal name, registered office, legal form, status, managers/board, shareholders (Lda.), share capital, corporate acts & accounts deposit, insolvency/liquidation notices. Daily (`publicacoes.mj.pt`). |
| **Tax / VAT Secondary** | **EU VIES REST API** | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `PT` VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | **RCBE** (*Registo Central do Beneficiário Efetivo*, IRN) | `https://rcbe.justica.gov.pt` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, control %, annual confirmation. |

---

## RO — Romania
Source dossier: [`legislation/ro.md`](legislation/ro.md) · Currency: `RON` · Fiscal year: calendar default

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (TVA)** | **`D300`** (`OPANAF 174/2026`; 21% std, 11% red, 9% dwelling trans. to 30 Sep 2026) + **`D394`** (domestic) | M/Q (`RON 395k` reg; `e-TVA` reply repealed 1 Jan 2026). Cash acctg `RON 5M` (2027: `5.5M`) | **`D300`:** **25th** next mo (**21 Dec** for Nov!). **`D394`:** **30th** next mo (end Feb) | **ANAF** (`SPV`, `anaf.ro`) |
| **VAT Ledgers / SAF-T / E-Inv** | **`RO e-Factura`** (`UBL 2.1` **`CIUS-RO:1.0.1`**, Schematron `ro16931-ubl-1.0.9`, `CII 16B`); **`D406 SAF-T`** XML (`DUKIntegrator`); **`RO e-Transport`** (`UIT`) | **e-Factura:** mandatory **B2G, B2B & B2C** (Law 88/2026 exemptions: CNP, farmers, cultural). **`D406`:** mandatory ALL incl. small | **e-Factura:** **5 working days** from issue (15% non-use fine vs monthly late-upload fine). **`D406`:** **last cal day** next mo; **Assets** w/ FS (**31 May**); Stocks on request | ANAF REST API (OAuth2 + SPV cert) |
| **EC Sales List / VIES & Intrastat** | **`D390`** (VIES) · **Intrastat** (INS) | **D390:** monthly. **Intrastat 2026:** **RON 1,000,000** Arrivals / **RON 1,000,000** Dispatches (`2M` planned 2027) | **`D390`:** **25th** of following month. **Intrastat:** **15th** of following month | ANAF (`D390`) · **INS** |
| **Corporate Income Tax** | **`D101`** (16% CIT; or **1% micro** `≤ €100k` — 3% abolished!) + **`D100`** quarterly / **`D100`/`D207`** WHT | Annual `D101` + Q1–Q3 advances/payments (`IMCA` 0.5% 2026, sunset 2027) | **`D100` (Q1–Q3/WHT):** **25th** next mo. **`D101`:** **25 Jun** N+1. **`D207`:** **last day of Feb** | ANAF (SPV) |
| **Annual Accounts & UBO** | **OMFP 1802/2014** / IFRS (audit `> RON 16M BS / 32M rev / 50 FTE` ×2 yrs — unchanged!) | Annual (monthly trial balance required; **5-yr retention** from 1 Jul N+1 incl. payroll if D112/D205 timely) | **31 May** N+1 (unified deadline, OUG 138/2024) | **ANAF / ONRC** (`onrc.ro`) |
| **Payroll & Social Security** | **`D112`** (`OPANAF 605/2026` Jul 2026 schema) · **`REGES-ONLINE`** (replaced REVISAL 1 Jan 2026) | `REGES-ONLINE`: **pre-start** (day prior). `D112` monthly (Q micro-employers) | **`D112`:** **25th** of following month | ANAF (`D112`) · **Inspecția Muncii** (`reges.inspectiamuncii.ro`) |
| **DAC8 / CARF (Crypto)** | **OUG 71/2025** (EU DAC8 / CARF XML) | Collection from **1 Jan 2026** | First CASP filing due **15 Mar 2027** | ANAF |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **ONRC** (*Oficiul Național al Registrului Comerțului*) | `https://www.onrc.ro` · Open Data: `https://data.gov.ro` (CC BY 4.0) | `auto_api (free/public)` bulk / `manual_portal` live *(commercial APIs e.g. `openapi.ro` sync daily)* | `CUI`/`CIF`, unified/legacy `ONRC` (`J...`), legal name, status, registered office, CAEN codes, administrators, shareholders, share capital, insolvency/liquidation. Periodic open data / paid Recom portal. |
| **Tax / VAT Secondary** | **ANAF Public `PlatitorTvaRest` API** + **EU VIES REST API** | `https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` *(keyless POST JSON)* | `RO` VAT status, split/cash accounting flags, fiscal inactivity, **`e-Factura` registry**, address, legal name. **Daily / real-time**. |
| **Beneficial Owners (UBO)** | **ONRC Beneficial Owners Register** | `https://www.onrc.ro` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, control chain. Event-driven (15 days of change). |

---

## SE — Sweden
Source dossier: [`legislation/se.md`](legislation/se.md) · Currency: `SEK` · Fiscal year: calendar or split 12-mo AB FY

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (*Moms*)** | **Skatteverket `eSKD` / `Momsdeklaration` XML** (`ISO-8859-1`, rows `05–49`, whole SEK; threshold **`SEK 120k`**) | `≤ SEK 1M`: A/Q/M. `SEK 1M–40M`: Q/M. `> SEK 40M`: **M mandatory** | **`≤ SEK 40M` (Q/M):** **12th of 2nd mo** (Jan/Aug: **17th**). **`> SEK 40M`:** **26th** next mo (Dec: **27 Dec**) | **Skatteverket** (`skatteverket.se`) |
| **VAT Ledgers / SIE4 / E-Inv** | **`SIE4` (`.se`, `IBM PC8 / CP437` — NOT UTF-8!)**; **Peppol BIS 3.0** (B2G mandatory); certified ***kassaregister*** (`> 4× PBB = SEK 236,800`) | B2G mandatory since 2019; B2B voluntary in 2026. Digital receipts OK (discard paper immediately, 7-yr retention) | SIE4 on accountant handoff / audit; no SAF-T/CTC mandate | Skatteverket / **DIGG** (B2G) |
| **EC Sales List / VIES & Intrastat** | ***Periodisk sammanställning*** (boxes 35/38/39) · **Intrastat** (SCB — replacing legacy `IDEP.web` in 2026) | ESL: M (goods/mixed), Q (svcs only). **Intrastat 2026:** **Arrivals `SEK 15M`**, **Dispatches `SEK 12M`** (rolling 12m) | **ESL:** **25th** electronic (**20th** paper) of following month. **Intrastat:** monthly per SCB | Skatteverket (ESL) · **SCB** (`scb.se`) |
| **Corporate Income Tax** | **`INK2`** (`+INK2R/S/N9`; `20.6%` flat) + ***F-skatt*** monthly preliminary tax | Annual + 12 monthly preliminary instalments | **`F-skatt`:** **12th** monthly (**17th** Jan/Aug; **26th**/27 Dec large). **`INK2`:** **6 mo** paper / **7 mo** digital (FYE 31 Dec 2025 → **1 Jul / 1 Aug 2026**) | Skatteverket |
| **Annual Accounts & UBO** | **K2 / K3 / IFRS** (*digital iXBRL **not yet mandatory**; both digital & paper valid in 2026*); audit-exempt if ≤1 of `3 FTE / SEK 1.5M BS / SEK 3M rev` ×2 yrs | Annual (late filing fees automatic) | **Bolagsverket:** **7 months** post-FYE (**31 Jul** calendar-year AB) | **Bolagsverket** (`bolagsverket.se`) |
| **Payroll & Social Security** | **`AGI`** (*Arbetsgivardeklaration på individnivå*; payee-level gross, tax, employer fees `31.42%` / youth `20.81%` Apr 2026–Sep 2027) | Monthly (no Växa-stöd AGI box since 1 Jan 2026 — separate monthly refund claim) | **`≤ SEK 40M`:** **12th** next mo (**17th** Jan/Aug). **`> SEK 40M`:** **26th** (**27 Dec**) | Skatteverket |
| **DAC8 / CARF (Crypto)** | **OECD CARF / DAC8 XML** | Collection from **1 Jan 2026** | First annual report due **1 Apr 2027** | Skatteverket |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **Bolagsverket** (*Swedish Companies Registration Office*) | `https://bolagsverket.se` · **High-Value Datasets API:** `https://gw.api.bolagsverket.se/vardefulla-datamangder/v1` | `auto_api (keyed/free)` *(free registration key under EU HVD reg; deeper data via paid `Företagsinformation` API)* | 10-digit *organisationsnummer*, legal name, legal form, status, registered office/address, SNI codes, registration/deregistration dates, **annual reports (ZIP packages)**; paid API adds directors/board/insolvency. **Daily / near real-time**. |
| **Tax / VAT Secondary** | **EU VIES REST API** + Skatteverket *F-skatt*/VAT check | `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `SE` (`SE...01`) VAT validity, name & address. Real-time. |
| **Beneficial Owners (UBO)** | ***Register över verkliga huvudmän*** (Bolagsverket) | `https://bolagsverket.se` | `manual_portal / agent_check` *(restricted / portal lookup)* | Beneficial owners, nature/extent of control. Event-driven. |

---

## SI — Slovenia
Source dossier: [`legislation/si.md`](legislation/si.md) · Currency: `EUR` · Fiscal year: calendar or custom

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (DDV)** | **`DDV-O` XML** (prefilled if `KIR`/`KPR` ≥3 work days early; `€60k` / `€66k` tol; VAT groups live 1 Jan 2026) | **Monthly** (first 12 mo, non-res, VAT groups); **Quarterly** (`≤ €210k` prior rev) | **Last working day** next mo (**20th** if `RP-O` required) | **FURS** — **eDavki** (`edavki.durs.si`) |
| **VAT Ledgers / KIR-KPR / E-Inv** | **`KIR` & `KPR` XML/JSON** (mandatory **since 1 Jul 2025**; zipped eDavki CSV converter OK); **`e-SLOG 2.0`** (EN 16931); **`ZDavPR`** POS (`EOR`/`ZOI` + QR) | `KIR`/`KPR` periodic w/ `DDV-O`. **B2G:** `e-SLOG 2.0` via **UJP** (live 2015). **B2B (`ZIERDED`):** **1 Jan 2028** (provider list **1 Oct 2027**, no CTC) | **`KIR`/`KPR`:** same as `DDV-O` (last work day or **20th** if `RP-O`). Retain **10 yrs** (real estate **20 yrs**; FS & payroll **permanent**) | eDavki / **UJP** (`ujp.gov.si`) |
| **EC Sales List / VIES & Intrastat** | **`RP-O` XML** (ESL) · **Intrastat** (FURS Nova Gorica / SURS) | **Intrastat 2026:** **Arrivals `€300,000`**, **Dispatches `€280,000`** | **`RP-O`:** **20th** next mo (pulls `DDV-O` to 20th!). **Intrastat:** **15th** of following month | eDavki (`RP-O`) · **SURS** (`stat.si`) |
| **Corporate Income Tax (DDPO)** | **`DDPO` XML** (`22%` 2024–2028; `19%` 2029) + *akontacija* | Annual + advances (M if prior CIT `> €400`, else Q) | **Filing:** **31 Mar** N+1 (3 mo). **Top-up payment:** **30 Apr** (`ZDavP-2P`). **Advances:** **20th** post-period | eDavki |
| **Annual Accounts & UBO** | **SRS 2024** / IFRS (audit exempt micro/small `≤ €5M BS / €10M rev / 50 FTE` ×2 yrs, `ZGD-1M`; *normiranci* exempt) | Annual | **AJPES stat & un-audited:** **31 Mar** (3 mo; consol. 4 mo; audited pub up to **8 mo**) | **AJPES** (`ajpes.si`) |
| **Payroll & Social Security** | **`M-1`** (pre-start) · **`REK-O` (+ `iREK`) XML** · **`OPSVZ`** (self-employed `s.p.`) | `M-1` before work starts; `REK-O` on payday; `OPSVZ` monthly | **`REK-O`:** **payday** (remit **+5 days**). **`OPSVZ`:** **15th** (pay **20th**) | eDavki / **ZZZS** / **ZPIZ** |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** (spot crypto untaxed; CFDs 25%) | Collection from **1 Jan 2026** | First DAC8 filing due **31 May 2027** | FURS (`fu.gov.si`) |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **AJPES — PRS** (*Poslovni register Slovenije*) + **JOLP** (annual reports) | `https://www.ajpes.si` · **REST API:** `https://www.ajpes.si/restPrsInfo/find` (Swagger) | `auto_api (keyed/paid)` *(portal account + paid query package for live REST)* | 10-digit *Matična številka* (alphanumeric from end-Jun 2027!), *Davčna številka*, legal name, registered office, status, legal form, SKD activity codes, representatives, bank accounts, **JOLP annual reports**, insolvency notices. Daily / real-time. |
| **Tax / VAT Secondary** | **FURS Tax/VAT Registry** + **EU VIES REST API** | `https://www.fu.gov.si` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `SI` VAT ID validity, legal name & address, tax-debtor list. Real-time / daily. |
| **Beneficial Owners (UBO)** | **RDL** (*Register dejanskih lastnikov*, AJPES) | `https://www.ajpes.si` | `manual_portal / agent_check` *(restricted access)* | Beneficial owners, control %, updated within 8 days of change. |

---

## SK — Slovakia
Source dossier: [`legislation/sk.md`](legislation/sk.md) · Currency: `EUR` · Fiscal year: calendar or elected non-calendar

| Requirement | Form / Schema / Format | Cadence & Threshold | Statutory Due Date Rule | Authority / Portal |
| --- | --- | --- | --- | --- |
| **VAT Return (DPH)** | **`DPH` XML** (`23%` std, `19%`, `5%`; `€50k` next Jan 1 / `€62.5k` immediate; 50% car cap § 85n to 30 Jun 2028) | **Monthly** default (1st 12 mo mandatory); **Quarterly** (`< €100k` prior 12m) | **25th** of following month (filing & payment) | **Finančná správa SR** (`financnasprava.sk`) |
| **VAT Ledgers / KV DPH / eFaktúra** | **`KV DPH` XML (`SK_KVDPH_v2021`)** (`A.1–D.2`; *opravný* full / *dodatočný* delta); **`eKasa`** (expanded 2026; cashless `> €1` from 1 May 2026); **`eFaktúra` / IS EFA** (Peppol BIS 3.0 5-corner) | **`KV DPH`:** active all of 2026. **`eFaktúra` (Act 385/2025):** **mandatory 1 Jan 2027** (8 Dec 2026 grace: postman contract **28 Feb 2027**; issue/report penalty grace **1 Jan–30 Jun 2027**; buyer dom. report dropped) | **`KV DPH`:** **25th** of following month. Retain **10 yrs** incl. eFaktúra XML | Finančná správa SR / Accredited *digitálni poštári* |
| **EC Sales List / VIES & Intrastat** | **`SV` XML** (*Súhrnný výkaz*) · **Intrastat-SK** (ŠÚ SR / Colná správa) | SV: M (Q if svcs only `< €50k/qtr`). **Intrastat 2026:** **`€1M` / `€1M`** (agri **`€200k` / `€400k`**) | **`SV`:** **25th** of following month. **Intrastat:** **15th** of following month | Finančná správa SR (`SV`) · **ŠÚ SR** (`slovak.statistics.sk`) |
| **Corporate Income Tax** | **CIT XML** (`10% ≤ €100k` / `21%` / `24% > €5M`; min tax `€340–€11,520`) + **FTT** (`0.4%` cap €40, repealed **1 Jan 2028**) | Annual + advances (none `≤ €5k`; Q `≤ €16.6k`; M `> €16.6k`). **FTT** monthly (`last day` next mo) | **31 Mar** N+1 (**+3 mo = 30 Jun** notice; **+6 mo = 30 Sep** foreign income) | Finančná správa SR |
| **Annual Accounts & UBO** | **Slovak GAAP** / IFRS (**RÚZ** JSON/XML; audit if ≥2 of `€4M BS / €8M rev / 50 FTE` ×2 yrs) | Annual | **RÚZ:** **6 months** post-FYE (**30 Jun**, or matching extended CIT return deadline) | **`RÚZ`** (`registeruz.sk`) · **`ORSR`** (`orsr.sk`) |
| **Payroll & Social Security** | **Sociálna poisťovňa** monthly reports + **Health funds** + **PIT monthly report** (employee annual rec req by 15 Feb) | Monthly (2026 health **5% EE / 11% ER** temp 2026–27; SZČO micro-levy `€131.34` from 1 Jul 2026) | Monthly per payday / employer schedule (within 5–8 days of payday for tax/SS) | **Sociálna poisťovňa** (`socpoist.sk`) · Health funds · FS SR |
| **DAC8 / CARF (Crypto)** | **EU DAC8 / CARF XML** | Collection from **1 Jan 2026** | First reporting to FS SR in **2027** | Finančná správa SR |

| Register Role | Official Name | Public Lookup URL / API Endpoint | API Tier | Fields Published & Publication Frequency |
| --- | --- | --- | --- | --- |
| **Primary Company Register** | **RPO** (*Register of Legal Entities*) + **ORSR** (*Commercial Register*) + **RÚZ** (*Register of Financial Statements*) | `https://www.orsr.sk` · **`RPO` REST:** `https://api.statistics.sk/rpo/v1/search?identifier={ico}` · **`RÚZ` REST:** `https://www.registeruz.sk/cruz-public/api/` | `auto_api (free/public)` *(both RPO & RÚZ are completely free, keyless public JSON REST APIs!)* | `IČO`, legal name (w/ history), structured address, legal form, status, activities, statutory bodies/officers, stakeholders/owners (ORSR), **machine-readable financial statements (`RÚZ`: BS, P&L, notes)**, insolvency/liquidation notices. **Daily / real-time**. |
| **Tax / VAT Secondary** | **FS SR Open Data VAT Lists** + **EU VIES REST API** | `https://www.financnasprava.sk` · `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` | `auto_api (free/public)` | `SK` (`IČ DPH`) validity, name & address, deregistration/bank-account notices. Daily / real-time. |
| **Beneficial Owners (UBO)** | **ORSR UBO data** + **RPVS** (*Register partnerov verejného sektora*) | `https://rpvs.gov.sk` | `auto_api (free/public)` (`RPVS` public for public-contract partners) | Public-sector partners' verified UBOs (`RPVS`, public) & general UBOs in `ORSR` (restricted). Updated upon change / annually. |
