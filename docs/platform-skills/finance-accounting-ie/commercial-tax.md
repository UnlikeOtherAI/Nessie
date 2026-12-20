# Commercial and corporate tax — Ireland (2026)

## Identifiers & currency
- **Currency:** `EUR`. **Authority:** **Revenue** (ROS/myAccount); **CRO** (CORE); **DSP/NAERSA**. **FX:** **Central Bank of Ireland** selling rate on due-issue date (store rate/date/source/orig. currency).
- **VAT:** `^IE(\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$` (Mod-23). **CRO:** `^[0-9]{4,7}$`. **PPSN:** `^\d{7}[A-W]{1,2}$` (Mod-23). **IBAN:** `^IE\d{2}[A-Z]{4}\d{14}$`.

## Corporation tax (CT) & local taxes
- **Trading:** **12.5%**. **Passive:** **25%**. **Pillar Two:** **15%** QDMTT/IIR/UTPR (≥€750M).
- **Corp. CGT:** **33%** → **31%** (7 Oct 2026); dev land **33%**. **SSE:** 0% (≥5%, 12 mo).
- **R&D credit:** **35%** if return date ≥**23 Sep 2027** (short 2026 APs: **30%**); Yr-1 cap **€87.5k**; 95% time rule. **KDB:** **10%**. **s.486C** & **KEEP** extended. **Part. ex.:** opt-in foreign divs (3-yr look-back).
- **Close co. surcharge (18 mo):** **s.440** passive **20%**; **s.441** prof. svc **15% on 50%** (no 50% safe harbour; €2k de minimis).
- **Prelim tax:** Small ≤**€200k** (2027: **€350k**, Fin. (No. 2) Bill 2026) m11/23rd; large **45%** m6 / **90%** m11 (2027: 80%→100% 4-mo top-up).
- **Stamp duty:** shares **1%**; comm. **7.5%**; res. **1%** ≤1M / **2%** ≤1.5M / **6%** >1.5M (bulk ≥10: **15%**). **LPT (2026–30):** €95–€3,110 (LAF ±15%; 2027: +25%/−15%). **Comm. rates:** ARV × valuation.

## VAT & outbound WHT
- **Rates:** **23%** std (incl. hotel meeting rooms 2026) · **13.5%** construction/hotels/fuel · **9%** **food hosp./hair (1 Jul 2026)**, new apts/student & gas/elec/EV (to 2030) · **4.8%** livestock (farmer flat **4.5%** 2026, **4.8%** 2027) · **0%** staple food, oral meds, kids clothes, books, EU/exports.
- **Thresholds (cal. yr):** **€42.5k** svc, **€85k** goods, **€41k** EU acq., **€10k** OSS, **€100k** EU SME. **Intrastat:** €750k (stat >€5M arr / €34M disp).
- **WHT:** **DWT 25%** (14th; EU/DTA ex.); **Int/Patent roy 20%**; **defensive rules** block ex. to Annex I/0% states. **RCT:** 0/20/35%. **PSWT:** 20% (`F30/F35`).

## E-invoicing, deadlines & handler
- **Exports:** **ROS XML** (`VAT3`, dated `RTD`, `PAYE`, `ERR`, `VIES`, `DWT`, `ePSWT`), **`iXBRL`** (`CT1`), **`CRO B1`**, **`AEPN`**, **B2G Peppol EN 16931**. Domestic B2B mandate: **1 Nov 2028** (large; all receive) / **1 Nov 2029** (EU B2B).
- **Deadlines:** VAT3 bi-mo **19th** (ROS **23rd**); RTD **23 Jan** (1 Jul 2026 9% split); VIES/Intrastat **23rd**; CT1 **m9/23rd**; B1 **ARD+56d**. **Audit ex.:** ≤€15M/€7.5M/50 (S.I. 301/2024). **Retention:** **6 yrs**.
- **Handler:** `IeCountryFinanceHandler` (verified 2026-12-20).
