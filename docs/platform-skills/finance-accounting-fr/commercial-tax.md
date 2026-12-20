# Commercial and corporate tax — France (2026)

Verified 20 Dec 2026 (LF 2026 Loi 2026-103, LFSS 2026 Loi 2025-1403). Handler: `FrCountryFinanceHandler`.

## Identifiers
- SIREN/SIRET: `^\d{9}$` / `^\d{14}$` (Luhn; La Poste exc.)
- TVA: `^FR[0-9A-HJ-NP-Z]{2}\d{9}$` (`(12+3*(SIREN%97))%97`)
- SPI: `^[0-3]\d{12}$` (mod 511)
- NIR: `^[123478]\d{2}(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2[AB])\d{6}\d{2}$` (mod 97)

## CIT (IS) & local taxes
- **Rates:** **25%** std; **15%** SME 1st **€42,500** (`≤€10M` HT, paid up, `≥75%` ind.); **3.3%** surtax on IS `>€763k` (ex. `<€7.63M` & `≥75%` ind.). **2026 surtax (LF 2026):** **20.6%** (`≥€1.5B–3B`, smooth €1.5–1.6B) / **41.2%** (`≥€3B`), 98% adv. 15 Dec.
- **Reliefs:** IP Box 10%; particip. gains 0% / 12% QPFC (3% eff., 2 yrs); parent-sub 95% ex. (1.25% eff., ≥5%/2 yrs); CIR 30% (`≤€100M`)/5% (40% OH); CII SME 20% (cap €400k, to 2027); Pillar Two 15% (`≥€750M`).
- **Losses:** Fwd unlim. (**€1M + 50%** cap); back 1 yr (cap €1M).
- **Local/other:** CFE (15 Dec) + **CVAE** **0.28%** (`>€500k`; 2027: 0.28, 2028: 0.19, 2029: 0.09, 2030: 0%); **CET cap 1.531%** (2026–27). C3S 0.16% (`>€19M`). *Taxe salaires* (`<90%` VAT): 4.25/8.5/13.6% (DOM 2.95/2.55%). DMTO ~5.81% (opt. ~6.32%). DST 3% (`≥€750M`/`€25M`); FTT **0.4%** (`>€1B`).

## VAT (TVA) & territories
- **Metro:** **20/10/5.5/2.1%** | **Corsica:** 20/13/10/2.1/0.9% | **DOM (971/972/974):** 8.5/2.1/1.75/1.05% | **Guyane/Mayotte:** N/A.
- **Franchise en base (2026):** Goods/hosp. **€85k** (enh. €93.5k); services **€37.5k** (€41.25k); reg. authors/lawyers €50k (€55k).
- **CA12 repealed 1 Jan 2027:** final 2026 CA12 due **4 May 2027**; from 2027 CA3 qtr default `≤€1M` HT (mo above). Mandatory import auto-liquidation. FX: BdF/ECB or customs mo rate.

## Outbound WHT (RAS)
Div **25%** corp / **12.8%** ind. (0% EU PSD ≥10%/2 yrs); Roy/182 B **25%** (0% EU IRD ≥25%/2 yrs); Int **0%** (non-NCST); Branch **25%** (0% EU/EEA). NCST: **75%**.

## E-invoicing, FEC, deadlines & retention
- **PA reform:** **1 Sep 2026:** ALL VAT businesses receive; large/ETI issue+e-report. **1 Sep 2027:** SME/micro issue+e-report. Formats: **Factur-X / UBL 2.1 / CII** (keep originals). E-report: 1–10/11–20/21–end (+10d); pay mo (+10d). POS: NF525/LNE or `BOI-LETTRE-000242`.
- **FEC (A.47 A-1 LPF):** `<SIREN>FEC<YYYYMMDD>.txt`, **strictly 18 cols**, `|`/`\t`, `YYYYMMDD`, comma dec., `TestComptaDemat`.
- **Deadlines:** 2571: 15 Mar/Jun/Sep/Dec; 2065-SD: 2nd bus. day post-1 May (+3 mo); 2572-SD: 15 May; CA3: 15–24th M+1 (qtr `<€4k`); État récap/DES: 10th bus. day. Audit (CAC): 2/3 at 1 FYE (`€5M`/`€10M`/`50`; sub €2.5/5M/25); exit 2 yrs below.
- **Retention:** **10 yrs** com.; tax **6→10 yrs** post-1 Jan 2027; payslips 5 yrs.
