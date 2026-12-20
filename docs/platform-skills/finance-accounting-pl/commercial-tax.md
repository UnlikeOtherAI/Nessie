# Commercial and corporate tax — Poland (2026)

Reviewed 2026-12-20; `PlCountryFinanceHandler` (`PL`, `PLN`, NBP Table A FX).

## Identifiers

- **NIP** `^\d{10}$`: mod-11 `[6,5,7,2,3,4,5,6,7]`, reject 10. **EU/SME VAT** `^PL\d{10}(-EX)?$`.
- **REGON** 9/14 digits (mod-11, 10->0). **KRS** `^\d{10}$`. **PESEL** `^\d{11}$` (date+mod-10). **IBAN** `^PL\d{26}$`.

## Corporate tax (CIT)

- **Rates:** 19% std (capital gains always 19%); **9%** small/startup (prior gross <=€2M = PLN 8,517,000 [2027: 8,754,000]; current net <=€2M = PLN 8,431,000, pro-rated if !=12m).
- **Estonian CIT:** 10% small / 20% std on distribution (eff. 20%/25% w/ 90%/70% PIT credit). Art. 28j: >=3 non-owner FTEs/300d or >=PLN 26,563.83/mo civil (yr-1 small 1 FTE; startup yrs 1-3 exempt; 2027 mixed).
- **Minimum / anti-avoidance:** 10% min CIT (loss or <=2% margin; small/startups exempt). PSH: 95% div / 100% share gain. Art. 15c debt cap max(PLN 3M, 30% EBITDA). 19% diverted profits; Pillar Two 15% (>=€750M). Losses 5 yrs (50%/yr or PLN 5M once).
- **Incentives:** IP Box 5%; R&D (`B+R`) 200% labor / 100% other.

## VAT (PTU)

- **Rates:** 23% / 8% / 5% / 0% / `zw`. **Threshold:** PLN 240,000 (from 1 Jan 2026); EU SME €100k.
- **MPP & White List (>PLN 15k gross):** Annex 15 MPP mandatory. 2026 White List PIT/CIT denial repealed 2027 for bank transfers; cash >PLN 15k, ZAW-NR (7d), joint VAT & 30% MPP penalty stay.
- **FX:** NBP Table A, last biz day pre-tax point/invoice.

## Outbound WHT & local taxes

- **WHT:** 19% div, 20% int/royalties/intangible svc, 10% transport; 0% EU Dir/DTT. Pay & Refund >PLN 2M/yr related passive (opinion/WH-OSC). CIT-10Z (M+1), IFT-2R (M+3). RE cos: 19% share WHT, CIT-N1/PIT-N1, TPR.
- **PCC / local:** PCC 0.5% cap/loan, 2% RE (0% 1st home; 6% 6th+ VAT unit), 2%/1% movables (exempt <=PLN 3k from 3 Nov 2026). RE max 2026: res 1.25 / bus 35.53 PLN/m², 2% structures (DN-1 31 Jan). Retail 0.8%/1.4% >PLN 17M/170M/mo.

## E-invoicing, JPK, deadlines & retention

- **KSeF 2.0 `FA(3)`:** recv & >PLN 200M 1 Feb 2026; all B2B 1 Apr 2026; <=PLN 10k/mo gross opt-out ends 31 Dec 2026. Fines (100% VAT / 18.7% total) deferred to 1 Jan 2028. B2C cash reg >PLN 20k.
- **JPK:** `JPK_V7M(3)` (`.../14090/`) / `V7K(3)` (`.../14089/`, monthly) due 25th w/ KSeF/`OFF`/`BFK`/`DI` + deposit-return; VAT-UE 25th. On-demand: `JPK_FA`/`MAG`/`WB`. `JPK_KR_PD`: Ph1 31 Jul 2026, Ph2 (2026 monthly VAT) **2 Aug 2027**, Ph3 31 Jul 2028 (`JPK_ST_KR` exempt 2026-28).
- **Annual / thresholds:** CIT-8/8E M+3 (31 Mar 2027); e-Sprawozdania 3m/6m/RDF +15d. Full books €2.5M (10,646,500). Audit 2/3: €3.125M assets (13,208,437.50) / €6.25M sales (26,416,875) / 50 FTE.
- **Retention:** books 5 yrs; KSeF 10 yrs; HR 10 yrs (50 legacy).
