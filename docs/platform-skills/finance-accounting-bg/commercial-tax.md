# Commercial and corporate tax — Bulgaria (2026)

Deterministic math: `BgCountryFinanceHandler`. File via NRA with QES receipt. Currency: **EUR** from **1 Jan 2026** (`1 EUR = 1.95583 BGN`, half-up 2 dp; pre-2026 stays BGN).

## Identifiers

| ID | Format |
| --- | --- |
| VAT (`ЗДДС`) | `^BG\d{9,10}$` (EIK or EGN/LNCh; SME `-EX`) |
| EIK / BULSTAT | 9 digits (dual mod-11) or 13 (branch) |
| EGN / LNCh | 10 digits (EGN mod-11; LNCh mod-10) |
| IBAN | `^BG\d{2}[A-Z]{4}\d{4}[0-9A-Z]{10}$` |

## Corporate & local taxes

- **CIT (`ЗКПО`):** **10% flat**; Pillar Two **15%** (≥€750M). ATAD interest cap: max(€3M, 30% EBITDA).
- **Losses:** **5 consecutive yrs**, 100% annual offset.
- **Expense tax (Art. 204):** **10%** final (entertainment, universal perks, mgmt cars); e-food vouchers exempt ≤**€102.26/mo**.
- **Asset personal use (Art. 216(2)):** Separate **3%** (2026) → **7%** (2027, SG 110).
- **Local / transfer:** Property **0.01%-0.45%** (Sofia **0.1875%**, -50% main home); transfer **0.1%-3.0%** (Sofia **3.0%**).

## VAT (`ЗДДС`)

| Rate | Scope |
| --- | --- |
| **20%** | Standard (incl. restaurants/catering) |
| **9%** | Hotels, books/press, baby food & hygiene (Art. 66a) |
| **0%** | Exports, intra-EU supplies, intl transport |

- **Thresholds:** **€51,130** (2026) **calendar-year** (7 days to file). Ramp (SG 110): **€60k** (2027), **€70k** (2028), **€75k** (2029). EU SME **€100k**. Art. 97a reverse charge: no threshold.
- **Intrastat (14th M+1):** 2026 Arrivals **€899,874** / Dispatches **€1,150,407** (2027: **€900k / €1.1M**). FX: **ECB**.

## Outbound WHT

- **Dividends:** **5%** final (indiv./non-EU; 10% draft dropped). **0%** BG-BG & EU/EEA parents (Art. 194(3)).
- **Interest / royalties:** **10%** (**0%** EU IRD ≥25%, ≥2 yrs; DTT).
- **Tech/mgmt services:** **10%** (DTT relief w/ cert & substance). Qtrly return due end of month post-qtr.

## E-invoicing, SAF-T, deadlines & retention

- **E-invoicing / POS:** B2G **EN 16931** (CAIS EPP/Peppol). Mandatory B2B CTC (`NISSEF`) **1 Jul 2028** (SG 110). POS: N-18 EUR fiscal / SUPTO.
- **Exports:** Monthly `VatDek` (`DEKLAR.TXT`, `PRODAGBI.TXT`, `POKUPKI.TXT`) + VIES due **14th M+1**. **SAF-T BG XML** (5 waves 2026-2030; Phase 1 from 1 Jan 2026: large >BGN 300M sales or >BGN 3.5M NRA; monthly **end M+1**, assets **30 Jun**, 6-mo grace).
- **CIT & FS:** CIT/NSI/dormant **30 Jun N+1**; advances exempt ≤€153.4k (qtrly ≤€1.53M, else mo; Art. 88 adj **15 Nov**). `ГФО` due **30 Sep N+1**.
- **Audit (SG 113, eff. 19 Dec 2026):** Small ≥2 of €2.05M/€4.1M/50; all med./large/PIEs.
- **Retention:** **50 yrs** payroll; **10 yrs** registers/FS/tax; **3 yrs** other.
