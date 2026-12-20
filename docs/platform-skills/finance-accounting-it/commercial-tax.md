# Commercial and corporate tax — Italy (2026)

## Identifiers & territory
- **Currency:** `EUR`. **FX:** **ECB** daily rate. **Authorities:** **AdE**, **ADM** (Intrastat), **Registro delle Imprese**.
- **Outside EU VAT/customs:** **Livigno**, **Campione d'Italia**, Lake Lugano (IT waters).
- **Partita IVA:** `^(IT)?\d{11}$` (Mod-10; `-EX` EU SME). **CF:** entity `^\d{11}$` (Mod-10) / ind. 16-ch (*omocodia*, Mod-26). **SdI:** `^[A-Z0-9]{7}$` (`0000000`=PEC/B2C, `XXXXXXX`=foreign); B2G IPA 6-ch. **REA:** `^[A-Z]{2}-\d{1,8}$`.

## IRES, IRAP & transaction taxes
- **IRES:** **24.0%** (FY 2025 20% *premiale* expired). **Banks/fin.:** **27.5%**. **Pillar Two:** **15%** QDMTT/IIR/UTPR (≥€750M).
- **IRAP:** **3.9%** base (Lombardy 3.9%, Veneto **4.08%**/4.55%, Lazio/Puglia 4.82%, Campania/Molise 4.97%). **2026 surcharges:** banks **6.65%**, insurers **7.90%** (2026–28, L.199/2025); annexed ATECO **5.90%** (2026–27, D.L.21/2026). Indef.-term staff **100% ded.**
- **Rules:** Losses **80%** indef. (100% yrs 1–3). **PEX:** 95% ex. (1.2% eff.). **ROL:** 30% EBITDA. **Patent Box:** +**110%**. **Cars:** 20% IRES / 40% VAT. **S.r.l. reserve:** 5% to 20% capital (art. 2478-bis c.c.).
- **Local/tx:** **IMU** 0.86% base (0–1.06%; `rendita×1.05×160`; 16 Jun/16 Dec; primary non-lux ex.). **Bollo:** **€2** (>€77.47 non-VAT). **DST:** **3%** (≥€750M; €5.5M IT cap gone; 30% adv 30 Nov). **Tobin Tax (doubled 2026):** **0.2%** reg. / **0.4%** OTC / **0.04%** HFT (≥€500M cap).

## IVA (VAT) & outbound WHT
- **Rates:** **22%** std · **10%** (hotels/dining/renov.) · **5%** (co-ops/spec.) · **4%** (staple food, books/e-books ISBN, 1st home) · `N1–N7` ex./out-of-scope.
- **Schemes:** **Forfettario** ≤**€85k** (imm. exit >€100k; `N2.2`). **Cash VAT (`RF17`):** ≤€2M. **EU SME:** €100k EU / €85k IT (`-EX`). **Split Payment:** FTSE MIB off 1 Jul 2025; PA ext. to **30 Jun 2029**.
- **Intrastat (ADM 84415/2026, qtr):** `1-bis/1-quater` >€50k; **`2-bis` >€2M/qtr** (was €350k); `2-quater` >€100k. Due **25th**.
- **WHT:** Divs **26%** (**1.2%** EU/EEA corp; **0%** PSD ≥10%/1y). Int **26%** (12.5% govt; 0% IRD). Royalties **22.5%** (30%×75%; 0% IRD). Dom. B2B prof. **20%** (ex. forfettario).

## E-invoicing, deadlines & handler
- **SdI/FatturaPA:** **`v1.2.3`** (**`v1.2.4`+`RF21` 11 Jan 2027**). Universal B2G/B2B/B2C incl. forfettari (`FPR12/FPA12`, `RF01/17/19`). `TD01` 12d, `TD24` 15th, Esterometro `TD16–21/28` **15th**. **POS–RT link** (eff. 1 Jan 2026; init. 20 Apr 2026).
- **Deadlines:** VAT **16th** (qtr +1% ≤€500k svc/€800k gds; adv **27 Dec**); **LIPE** May/Sep/Nov/Feb; Ann. IVA **1 Feb–30 Apr**; F24 **30 Jun** (40%) / **30 Nov** (60%); `Redditi SC`/IRAP **31 Oct**; XBRL +30d AGM. **S.r.l. audit:** 1 of €4M/€4M/20 (2 yrs). **Retention:** **10 yrs** + *conservazione sostitutiva* (+3m post-return).
- **Handler:** `ItCountryFinanceHandler` (verified 2026-12-20; 2027 Bill pending).
