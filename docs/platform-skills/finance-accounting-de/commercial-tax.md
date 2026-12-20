# Commercial and corporate tax — Germany (2026)

Deterministic math: `DeCountryFinanceHandler`. File via ELSTER (`Mein ELSTER` / ERiC) with receipt.

## Identifiers

| ID | Format |
| --- | --- |
| `USt-IdNr.` / `W-IdNr.` | `^DE\d{9}$` (Mod 11,10) / `^DE\d{9}-\d{5}$` |
| `Steuernummer` | 10-11 display; **13 digits** ELSTER |
| `Steuer-ID` (`IdNr.`) | `^[1-9]\d{10}$` (Mod 11,10) |
| `Handelsregister` | `^(HRA|HRB|GnR|GsR|PR|VR)\s?\d{1,6}\s?[A-Z]?$` |
| `Betriebsnummer` | `^\d{8}$` |

## Corporate (`KSt`/`GewSt`) & local taxes

- **KSt + SolZ:** **15%** + 5.5% = **15.825%**. Cut enacted: **2028→14%**, 29→13%, 30→12%, 31→11%, **2032→10%**. Pillar Two: **15%** (≥€750M).
- **Trade tax (*GewSt*):** `profit × 3.5% × Hebesatz` (min **200%**; **280%** 2027). Samples: Berlin **410%** (**30.175%** total), Munich **490%** (**32.975%**), Frankfurt **460%**, Hamburg **470%**.
- **Losses:** Carryback **€1M**/2 yrs (KSt/ESt). Carryfwd: **€1M + 70%** (2024-27; **60%** 2028+); GewSt **€1M + 60%**.
- **Limits & R&D:** *Zinsschranke* 30% EBITDA w/ **€3M cliff**. §8b gains **95%** exempt (divs ≥10% KSt / ≥15% GewSt). ***Forschungszulage*:** **€12M** base (**25%/35%** SME; **20%** OH inside cap, excl. *Eigenl.*; €100/hr). AfA **3×/30%** (to Dec 2027); EV **75/10/5/5/3/2%**.
- **Property / transfer:** *Grundsteuer* reformed 2025 (11 federal, 5 state). **GrESt:** **3.5%-6.5%**; share deal **≥90%** / 10 yrs.

## VAT (`USt`)

| Rate | Scope |
| --- | --- |
| **19%** | Standard (incl. **beverages** excl. ≥75% milk-mix) |
| **7%** | Food, books/e-books, transit, hotels, **restaurant food** (perm. 2026) |
| **0%** | Solar PV ≤30 kWp, exports, intra-EU B2B |

- **Territorial exclusions (§1(2)):** **Büsingen** & **Helgoland** (outside VAT territory).
- **Thresholds:** *Kleinunternehmer* **≤€25k** prior **& ≤€100k** current net; EU SME **€100k** (`-EX`). *Ist-Versteuerung*: ≤**€800k**. Intrastat: **€3M** arr. / **€1M** disp. (10th work day M+1). FX: BMF monthly avg.

## Outbound WHT

- **Dividends (*KapESt*):** **26.375%** (incl. SolZ); **0%** EU PSD (≥10%, 12 mo, BZSt cert).
- **Interest:** **0%** non-bank corp. loans; **26.375%** bank/profit-linked.
- **Royalties (§50a):** **15.825%** (boards **31.65%**); **0%** EU IRD (≥25%) / DTT. Construction: **15%**.

## E-invoicing, exports, deadlines & retention

- **B2B e-inv.:** Recv **1 Jan 2025**; issue **1 Jan 2027** (>€800k), **1 Jan 2028** (all; excl. Kleinunt., ≤€250). **XRechnung** / **ZUGFeRD** (EN16931+; not `BASIC`). POS: TSE + **DSFinV-K** + §146a(4).
- **Exports:** **DATEV EXTF** v700 (`;`, `CP1252`, `,`, `DDMM`, SKR03/04); **E-Bilanz** 6.9 (6.10 opt.); GoBD Z3.
- **Deadlines:** UStVA **10th** (mo >€9k; qtr €2-9k; +1 mo *Dauerfrist*); ZM 25th; KSt/GewSt **2 Aug 2027** / **29 Feb 2028** (advisor). *Unternehmensreg.* **12 mo**.
- **Retention (BEG IV):** **10 yrs** books/FS; **8 yrs** vouchers/VAT inv.; **6 yrs** letters/wage accts.
