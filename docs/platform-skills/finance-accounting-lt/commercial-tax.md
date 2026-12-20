# Commercial and corporate tax — Lithuania (2026)

## Identifiers & currency
- **Currency:** `EUR`. **FX:** **ECB** daily rate (or BoL) at tax point. **Authorities:** **VMI** (Mano VMI/EDS/`i.MAS`), **Sodra** (EDAS), **Registrų centras** (JAR).
- **EU VAT:** `^LT(\d{9}|\d{12})$` (2-pass Mod-11; `d8=1` or `d11=1`; `-EX` SVS). **JAR:** `^\d{9}$` (Mod-11). **Personal:** `^[1-69]\d{10}$` (DOB + Mod-11).

## CIT (PMĮ, Law XV-285)
- **Standard:** **17.0%** (2025: 16%). **Banks >€2M:** **22.0%**.
- **SME (≤€300k rev):** **7.0%** (10-staff cap gone). **Startup:** **0%** first **2 periods** (≤€300k, ind. owners). **IP Box/agri:** **7.0%**. **FEZ:** 0% × 10y, 50% × 6y.
- **Deductions:** **R&D 300%**. **2026 instant depr.:** **100%** write-off (3y hold; no stack w/ Inv. Relief). **Losses:** indef. **70%** cap (7% SME ex.; sec. 5y; group ≥2/3 × 2y at yr-end).
- **Pillar Two:** Art. 50 deferral to **31 Dec 2029** (no QDMTT; notify ≥€750M).

## Local, property, insurance & excise
- **NTM (XV-344):** Comm. **0.5–3% + 0.2%** def. add-on (neglected **1–5% + 0.2%**). `KIT711` due **15 Feb**. Land: 0.01–4% (15 Nov).
- **Security levy (XV-283):** **10%** non-life ins. premiums (ind. non-biz MTPL ex.; `KIT725` qtr **15th**).
- **Sugar excise (XV-286):** **€7.40/hl** (`>2.5–<8g` or sweeteners) / **€21/hl** (≥8g).

## VAT (PVM) & outbound WHT
- **Rates (9% repealed, XV-287):** **21%** std (now heating/hot water/firewood) · **12%** (hotels, transit, culture) · **5%** (books/non-periodicals, pharma/press) · **0%** (exports, EU goods).
- **Thresholds (cal. yr):** **€45k** LT; **€100k** EU SME **SVS** (`-EX`, `PVM101`, no `i.SAF`); **€14k** EU acq.; **€10k** OSS. **Intrastat (`UPS-01/02`, 10th work day):** disp. **€400k** (stat €10M), arr. **€600k** (2027: **€3M**; stat €7M).
- **WHT:** Divs **17%** (**0%** ≥10% × 12m); Int/Roy **10%** (**0%** EEA/DTT or IRD); LT RE/mgmt **17%**.

## E-invoicing, `i.MAS` & handler
- **Exports:** **`i.SAF` (`iSAF1.2` XML)** mo **20th** (12% = `PVM58/59/60`, not `PVM4`; `PVM5` ex.; `PVM12` export; `PVM13` EU; `PVM25` dom. RC; preserve 9% on 2025 CNs). **`i.SAF-T` v2.01** on demand. `i.VAZ`, `i.EKA`, **B2G `SABIS`** (Peppol BIS 3.0).
- **Deadlines:** `FR0600` (qtr <€300k)/`PVM101`/`FR0564` **25th**. `PLN204` **15 Jun** (`PLN203` >€300k). **Accounts (XV-386):** **5 mo** (FYs ending ≥1 Jul 2026; **31 May**). **Audit:** 2 of €3.5M/€1.8M/50. **Retention:** **10 yrs** (payroll up to 50y).
- **Handler:** `LtCountryFinanceHandler` (verified 2026-12-20).
