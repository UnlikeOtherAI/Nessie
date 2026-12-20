# Commercial and corporate tax — Luxembourg (2026)

## Identifiers & currency
- **Currency:** `EUR`. **FX:** **ECB** ref. rate (TVA payable in EUR). **Authorities:** **ACD** (direct), **AED** (TVA/FAIA), **CCSS**, **RCS/LBR**, **STATEC**.
- **EU VAT:** `^LU\d{8}$` (Mod-89: `d[6..7]=d[0..5]%89`). **Entity Mat.:** `^\d{11}$` (Mod-11 `[5,4,3,2,7,6,5,4,3,2]`, `r=1` inv.). **Person Mat.:** `^\d{13}$` (Luhn+Verhoeff). **RCS:** `^[ABEFGHJL]\d+$` (comm. `B`). **IBAN:** 20 ch.

## IRC, ICC, NWT & local taxes
- **IRC (2026 → 2027 Bill 8800):** lower **14%** ≤€175k → **13%** ≤€200k; smoothing €24.5k+**30%** → €26k+**23%**; std **16%** >€200k → **15%** >€250k (+7% sol. = **17.12% → 16.05%**).
- **ICC (Lux City 225%):** **6.75%** (3%×2.25; €17.5k corp all.). **Combined top:** **23.87% → 22.80%**.
- **Regimes:** **Pillar Two** 15% (≥€750M). **Part. ex. (166):** 100% div (≥10%/€1.2M) & gain (≥10%/€6M), 12m. **IP Box:** 80% ex. (~4.77%). **Losses:** 17y → **indef.** in 2027 (post-1990). **ATAD int.:** max(30% EBITDA, €3M). **Unity:** ≥95%. **Green/dig. credit:** 18% (2027: **21%**).
- **NWT (IF, corp.):** **0.50%** ≤€500M / **0.05%** above (5× res. cut). **Min NWT (prior BS):** **€535** ≤€350k · **€1,605** ≤€2M · **€4,815** >€2M (offset by prior IRC+sol.).
- **Local/tx:** **RE transfer:** **7%** (Lux City comm. **10%**); *Bëllegen Akt* **€45k** (16 Jul 2026). **Sub. tax:** 0.05%/0.01%.

## VAT (TVA) & outbound WHT
- **Rates:** **17%** std (EU lowest) · **14%** (wine, fuel, custody) · **8%** (energy, repairs, hair) · **3%** (food, dining ex-alc, pharma, books, home) · **0%** (exports, EU goods).
- **Franchise:** **€50k** (tol. **€55k**); EU SME **€100k**. **eCDF:** >€620k mo (15th; ann. 1 May) · €112–620k qtr (15th; 1 May) · ≤€112k ann. (1 Mar). **ECSL:** **25th**.
- **Intrastat (STATEC):** arr `<€250k`/`<€375k`/`<€4M`/`≥€4M`; disp `<€200k`/`<€375k`/`<€8M`/`≥€8M` (16th work day).
- **WHT:** Divs **15%** (0% PSD ≥10%/€1.2M×12m; Form 900 in 8d). **Int/Roy/Liq:** **0%**. **Dir. fees:** **20%** (Form 510).

## E-invoicing, FAIA, deadlines & handler
- **Exports:** **FAIA XML (SAF-T LU v2.01)** on demand (ex. ≤€112k/~500 chains; **PCN 2020**). **B2G:** Peppol/MyGuichet EN 16931. B2B vol. 2026.
- **Deadlines:** **Form 500** **31 Dec Y+1** (adv Mar/Jun/Sep/Dec; NWT Feb/May/Aug/Nov). **Accounts (eCDF/LBR):** **7m max** (6m+1m). **Audit:** small ex. (≤€15M/€7.5M/50; **no micro**). **Retention:** **10 yrs**.
- **Handler:** `LuCountryFinanceHandler` (verified 2026-12-20).
