# Commercial and corporate tax — Hungary (2026)

## Identifiers & currency
- **Currency:** `HUF` (optional `EUR`/`USD` books). **FX:** **MNB** middle rate (or elected **ECB**/bank sell). **Authority:** **NAV**; registry **Cégbíróság** (`e-Beszámoló`). Calendar FY default.
- **EU VAT:** `^HU\d{8}$` (Mod-10). **Adószám:** `^\d{8}-[1-5]-\d{2}$` (`d8` Mod-10 `[9,7,3,1,9,7,3]`; `d9`: `1` exempt, `2` std, `4/5` group). **Personal:** `^8\d{9}$` (days since 1867-01-01, Mod-11). **TAJ:** `^\d{9}$` (`[3,7]` Mod-10). **Company:** `^\d{2}-\d{2}-\d{6}$`.

## CIT (TAO), KIVA & local taxes
- **TAO:** **9%** flat (min base 2% rev, opt-out). **2027 (Act LXXIX/2026):** **15%** for firms ≥**€500M** (~HUF 192.7B @ 385.40) w/ HIPA credit (85% up to 25% TAO; notify 20 Feb 2027).
- **KIVA:** **10%** (replaces TAO + ER SZOCHO). Entry: ≤100 staff & ≤HUF 6B rev or standalone BS. Exit: >200 staff or >HUF 12B rev.
- **Pillar Two:** 15% QDMTT/IIR (≥€750M); HIPA & Innov. Contr. count as covered taxes.
- **Rules:** Losses 5 yrs (50% cap, FIFO). **R&D:** +100% super-ded. or 10% credit (2027: 20%, 3× researcher wages). **Part. ex.:** 0% gain (≥1 yr; 75d notice; 2027 *kiemelt* ≥10% skips notice).
- **HIPA:** ≤**2.0%** (Budapest 2%) on rev − COGS/materials/subcontr./R&D (no payroll). Simplified (≤25M, retail *átalány* ≤120M): base HUF 2.5/6/8.5M.
- **Surtaxes:** Innov. Contr. 0.3% (2027: **0.5%**, med/large). **FTT:** 0.45% (cap HUF 20k; 2027: 30k), cash 0.9%, FX +0.45% (retail ex. 50k; 2027: 150k). **RE duty:** 4% ≤1B / 2% above (cap 200M). **Retail:** 0% ≤1B, 0.15% (2027: 0.45%) 1–50B, 1% 50–150B, 4.5% >150B. **Bank:** 10% ≤20B / 30% above.

## VAT (ÁFA) & WHT
- **Rates:** **27%** std · **18%** dairy/bakery/open-air · **5%** books, OTC meds, pork/poultry/**beef & offal (2026)**, fish, milk, eggs, internet, dine-in, lodging, new homes · **0%** exports, EU, **Rx meds** (Act XL/2026).
- **AAM cap:** **HUF 20M** (2026), **22M** (2027), **24M** (2028); EU SME ≤**€100k**. **Intrastat:** arr 500M / disp 200M.
- **Outbound corp. WHT:** **0%** divs, interest, royalties, services.

## E-invoicing, deadlines & handler
- **Online Számla v3.0 XML:** real-time push (paper: 4d; 1d if VAT ≥500k). **`e-Nyugta` receipts:** from 1 Sep 2026 (3d → 7d in 2027; grace to 31 Dec 2026). **Audit export:** `NAV Audit XML` (`23/2014 NGM §11/A`).
- **Deadlines:** `2665`/`eÁFA` & `26A60` **20th** (ann. 25 Feb; large `eÁFA` mandatory 1 Jul 2027). TAO `2629`, HIPA & `e-Beszámoló` **31 May** (audit ex. ≤HUF 600M & ≤50 staff). **Retention:** 8 yrs (orig. XML, not just NAV receipt).
- **Handler:** `HuCountryFinanceHandler` (verified 2026-12-20).
