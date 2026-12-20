# Commercial and corporate tax — Belgium (2026)

Use `BeCountryFinanceHandler`; file via Biztax, Intervat, MyMinfin.

## Statutory identifiers
| ID | Format / validation |
| --- | --- |
| VAT / KBO-BCE | `BE[01]\d{9}` / `[01]\d{9}` (Mod-97: `97-(d[1..8]%97)`) |
| Est. unit / OGM | `[2-8]\d{9}` (Mod-97) / 12 digits (`%97`, `0→97`) |
| NISS / BIS | 11 digits (Mod-97; ≥2000 prepend `2`; BIS mo `20-32`/`40-52`) |
| IBAN | `BE\d{14}` (16 chars) |

## CIT (VenB/ISoc, AY 2027) & local taxes
- **Rates:** 25% std; SME 20% first €100k (Art. 1:24 WVV; dir. pay ≥€51,000 AY 2027, Law 15 Jul 2026; BIK ≤20% of *granted* pay; startup exempt FY 1–4; employee excess BIK 7.5%).
- **DRD / Groups:** 100% DRD (1 yr, ≥10% or €2.5M; large co. <10% must be financial fixed asset); DBI-bevek gains 5% sep. tax. Group contrib ≥90%/5 yrs; Cayman tax.
- **Incentives:** IID 85% (eff. 3.75%; Pillar Two 15% QDMTT/IIR/UTPR ≥€750M). Inv. ded.: SME 10%/20% digital; thematic 40% (large AY 2026: 30%); tech 13.5%/20.5% spread (+R&D credit), unlimited SME carry-fwd.
- **Losses / prepay:** Unlimited carry-fwd (€1M+70% basket). Surcharge 6.75% (exempt 3 yrs); VA1–4: 10 Apr/10 Jul/12 Oct/21 Dec (9%/7.5%/6%/4.5%).
- **Local/tx:** Reg. duty FL 12% (2% prim.), WAL 12.5% (3%), BXL 12.5% (€200k abat.). TOB 0.12% (€1.3k)/0.35% (€1.6k)/1.32% (€4k). ATSA 0.30% >€1M (Jun 2026).

## VAT (BTW/TVA, 1 Mar 2026 reform)
| Rate | Scope |
| --- | --- |
| 21% | Std, catering soft drinks, phytopharm. (1 Mar 2026) |
| 12% | Restaurant food, short-term accom. (6%→12% 1 Mar 2026), social housing |
| 6% | Basic food, meds, books, transport, res. energy/renov. (takeaway/culture withdrawn) |
| 0% | Daily press, ICS/exports, recycling (Art. 44 exempt: health, edu., fin., res. let) |
- **Thresholds:** €25k BE / €100k EU SME (`EX`); Provision Acct 1 May 2026.

## Outbound WHT (RV/PM)
- **Std:** 30% (0% EU PSD/IRD). **VVPRbis:** 15% (≤30 Jun 2026) → 18% (≥1 Jul 2026; legacy 20% abolished).
- **Liquidation reserve** (10% upfront; 3-yr wait): FYE ≤30 Dec 2025: 5% (5y, 13.64%) or 6.5% (3y, 15%); FYE ≥31 Dec 2025: 9.8% (3y, 18.00%) / 30% early (36.36%); pre-2026 <5y 20%. Anti-Phoenix 3-yr rule.

## E-invoicing, deadlines & retention
- **Peppol / GKS:** Domestic B2B mandatory 1 Jan 2026 (EN 16931 / Peppol BIS 3.0 UBL 2.1; €1.5k–€5k pen., 3-mo spacing; self-billing tol. 30 Jun 2026; 2028 e-reporting). GKS 2.0 hosp. ≥€25k (new 1 Jul 2026).
- **Exports:** `INTERVAT_XML`, `MAR_PCMN_CSV`, `NBB_XBRL_BE_GAAP`, `PEPPOL_BIS_3.0_UBL`, `BELCOTAX_281_XML`, `DMFA_XML`.
- **Deadlines:** VAT 20th (mo) / 25th (qtr, no post-deadline corr.); client list >€250 31 Mar; Biztax 7m (275.1); NBB XBRL 7m (MIC €67/ABR €89.40/F €379.50; audit >1: €6M BS, €11.25M rev, 50 FTE). Pillar Two 15m (18m trans.).
- **Retention:** 7 yrs (Law 18 Dec 2025); 15/25 yrs real estate VAT.
