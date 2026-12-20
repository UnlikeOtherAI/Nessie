# Commercial and corporate tax — Czechia (2026)

Deterministic math: `CzCountryFinanceHandler`. File via MOJE daně / Data Box. Currency: `CZK` (books allow `EUR/USD/GBP`; VAT strictly `CZK`).

## Identifiers

| ID | Format |
| --- | --- |
| `DIČ` (VAT) | `^CZ\d{8,10}$` |
| `IČO` | 8 digits (mod-11 `8,7,6,5,4,3,2`) |
| `RČ` | `YYMMDD/XXXX` (mod-11 ≥1954; +50 mo F) |
| Data Box / IBAN | `^[a-z0-9]{7}$` / `^CZ\d{22}$` |

## Corporate (`DPPO`) & local taxes

- **CIT:** **21%** (inv. funds **5%**, pension **0%**); base floored to CZK 1,000. Pillar Two: **15%** (≥€750M).
- **Losses:** **5 yrs** fwd; **2 yrs** back (cap **CZK 30M**). Part. exemption: ≥10%, ≥12 mo.
- **R&D (§34, Act 360/2025):** **150%** extra (250% total) ≤**CZK 50M** per group, **100%** above; 5-yr fwd.
- **Interest / TP:** max(30% EBITDA, **CZK 80M**); thin cap 4:1 (6:1 banks). TP ≥25%; CFC & exit tax.
- **Local:** Property ~1.8× × coeff. (1-5; pay **1 Jun / 30 Nov**). Road tax: `N2/N3/O3/O4` **≥12 t** only. **No** transfer/wealth/FTT tax.

## VAT (`DPH`)

| Rate | Scope |
| --- | --- |
| **21%** | Standard (catering non-alc drinks **→12% in 2027**) |
| **12%** | Food, water, meds, transit, hotels, catering, soc. housing |
| **0%** | Print & e-books, exports, intra-EU supplies |

- **Thresholds (cal. yr):** **CZK 2M** → 1 Jan N+1; **CZK 2,536,500** → **next day** (10 work days). *Ident. osoba* >CZK 326k EU goods / B2B svc (15 days). EU SME **€100k** (`-EX`); OSS **€10k**.
- **2026→2027 (Act 180/2026):** M1 car cap **CZK 420k** (repealed 2027); §74b clawback **6→3 mo**; §46(1)(i) bad debt **10k/6 mo/20k** → **20k/3 mo/100k** (no yr-end wait). Claim limit: **2 yrs**.
- **Intrastat:** **CZK 15M** each flow (12th work day M+1). FX: **ČNB** daily rate.

## Outbound WHT (§36 ZDP)

- **Dividends / interest / royalties:** **15%** dom./EU/treaty (**35%** non-treaty/non-coop).
- **EU exemptions:** **0%** div. (PSD ≥10%, 12 mo); **0%** int./roy. (IRD ≥25%, 24 mo).

## E-invoicing, exports, deadlines & retention

- **Formats:** B2G **`ISDOC` 6.0.2** / EN 16931 (no B2B mandate 2026; **EET 2.0** in 2027). Exports: `DPHDP3`, `DPHKH1` (`>10k` line `A.4/B.2`, else `A.5/B.3`), `DPHSHV`, `DPPDP`, `Pohoda`/Money S3 XML, `;`-CSV UTF-8.
- **Deadlines:** VAT/KH/SH **25th M+1** (qtr VAT ≤15M, KH mo for corps); *následné* KH 5 work days. DPPO: **1 Apr** / **4 May 2026** (e-file) / **1 Jul** (advisor/audit). Adv.: >30k 40%×2; >150k 25%×4.
- **Audit (Act 316/2025):** Micro & **Small (≤120M/240M/50)** exempt from **2026**. `Sbírka listin` 12 mo.
- **Retention:** **5 yrs** vouchers/books; **10 yrs** FS & VAT; **45 yrs** payroll (10 yrs pensioners).
