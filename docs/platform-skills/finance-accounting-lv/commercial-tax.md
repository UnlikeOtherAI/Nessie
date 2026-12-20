# Commercial and corporate tax — Latvia (2026)

## Identifiers & currency
- **Currency:** `EUR`. **FX:** **ECB** ref. rate at start of tx day. **Authorities:** **VID** (EDS + Single Tax Account, pay **23rd**), **VSAA**, **UR**, **CSP** (`e-Pārskats`).
- **PVN:** `^LV\d{11}$` (`-EX` EU SME). **UR No.:** `^\d{11}$` (SIA/AS `^[45]\d{10}$`). **Personas kods:** `^(?:[0-3]\d[01]\d{3}|32\d{4})-?\d{5}$` (`32`-prefix post-Jul 2017).

## CIT (UIN — distributed profit)
- **Retained profits:** **0%**. **Standard (20/80):** divs & deemed dist. (non-biz, excess rep. >5% wages) = **`Net÷0.80×0.20`** (**25%** of net); **0% PIT** (unless >€200k total → +3%).
- **NEW 2026 Alt. Dividend Regime (15%+6%):** Opt-in, **100% ind. owners, divs only** (deemed dist. stay 20/80). UIN = **`Gross÷0.85×0.15`** + **6% PIT** withheld (DTT-creditable). Combined: **20.10%**.
- **Thin cap:** 4:1 & max(30% EBITDA, €3M). **Pillar Two:** Art. 50 deferral to **31 Dec 2029** (no QDMTT; notify ≥€750M).

## Local, property & sector taxes
- **NĪN:** **0.2–3%** cadastral (std 0.2/0.4/0.6% res., 1.5% land/comm., 3% neglected). **Land Reg.:** 1.5% ind. / 2% corp (cap **€50k**; gifts 0.5/3%; 1.5× late).
- **Bank solidarity (2025–27):** **60%** NII >50% over 2018–22 avg (cap **33%** pre-tax; up to 100% lending rebate).
- **UVTN (car/mo):** **€15** EV, **€25** PHEV, **€60** non-kW, kW **€33** (≤110) / **€0.30–0.70/kW**. **DRN:** packaging/emissions.

## VAT (PVN) & outbound WHT
- **Rates (§42):** **21%** std (now non-LV/Latgalian/Livonian/EU/EEA/CH/OECD books) · **12%** (meds, transit, hotels, heating, LV veg; **pilot 1 Jul 2026–30 Jun 2027:** bread, milk, fresh poultry, eggs) · **5%** (allowed-lang. books/press — Const. Ct. May 2026) · **0%** (exports, EU goods).
- **Thresholds (cal. yr):** **€50k** (defer to **€55k**); non-res **€0**; EU acq./OSS **€10k**; EU SME **€100k** (`-EX`). **Intrastat:** arr **€380k** (`1B` >€5.5M), disp **€220k** (`2B` >€7.5M).
- **WHT:** **0%** divs/int/roy (6% PIT alt.). **20%** blacklists & mgmt (0% DTT). **3%** RE gross sale; **5%** RE rent (entity).

## E-invoicing, deadlines & handler
- **EN 16931 / Peppol BIS 3.0:** **B2G mandatory** (send to VID ≤**5 work days** from 1 Jan 2026). **B2B postponed to 1 Jan 2028.** Export: **`lv_vid_eds_xml`** (`PVN`, `1-I/II/III`, `2/3`, `UIN`, `DDZ`).
- **Deadlines:** `PVN`/`UIN` **20th** (pay **23rd**). **Accounts (EDS→UR):** micro/small **5m** (31 May); med/large **7m** (31 Jul). **Rev./audit:** 2 of €500k/€1M/25 (ltd) / €1M/€2M/50 (full). **Retention:** **5y** source; **10y** reg./payroll post-1999 (75y pre-1999).
- **Handler:** `LvCountryFinanceHandler` (verified 2026-12-20).
