# Commercial and corporate tax — Romania (2026)

Reviewed 2026-12-20; `RoCountryFinanceHandler` (`RO`, `RON`, BNR `5.0985` close / `5.0415` avg).

## Identifiers

- **CUI / EU VAT** `^(RO)?\d{2,10}$`: mod-11 `[7,5,3,2,1,7,5,3,2]`.
- **CNP** `^[1-9]\d{12}$`: mod-11 `[2,7,9,1,4,6,3,5,8,2,7,9]`.
- **ONRC** `^[JFC]\d{13}$` (new) / `^[JFC]\d{1,2}/\d+/\d{4}$` (old). **IBAN** `^RO\d{2}[A-Z]{4}[A-Z0-9]{16}$`.

## Corporate tax (CIT) & micro

- **Standard CIT:** **16%** (Q1-Q3 D100 25th; **D101** due **25 Jun**). Loss c/f 5 yrs, **70%** cap.
- **IMCA (>€50M):** **0.5%** x `(VT-Vs-I-A)` (OUG 89/2025; **repealed 1 Jan 2027**).
- **Micro (OUG 89/2025):** unified **1%** (3% abolished); cap **€100k** (~RON 509,850); **>=1 FT emp** (90d grace). Aggregates linked (>25%) + owner PFA/II/IF rev; breach -> 16% from **quarter of crossing**.
- **SRL rules (Law 239/2025):** min cap **RON 500** new / **5,000** if prior TO >400k (20% reserve cap = 1,000). Div gates: net assets >=50%, no owner loans w/ qtrly div (fine 10k-200k). Mandatory RO bank acct + electronic POS.
- **Pillar Two:** 15% (>=€750M, 15m).

## VAT (TVA — Law 141/2025 & OG 22/2025)

- **Rates:** **21%** std / **11%** reduced (replaces 9%/5%); temp **9%** dwelling (<=120m², <=RON 600k, pre-Aug '25 advance) to **30 Sep 2026** (Law 161/2026).
- **Thresholds:** reg **RON 395,000** (EU SME €100k). Cash-VAT **RON 5M** (Mar '26) -> **5.5M** ('27). Intrastat **RON 1M/1M** ('27: 2M), 15th.
- **Returns:** **D300/D390** 25th (**Nov D300: 21 Dec**); **D394** 30th. **RO e-TVA** 20d reply/fines **repealed 1 Jan 2026** (cash-VAT paused to 30 Sep '26). FX: BNR prior banking day.

## Outbound WHT & local taxes

- **WHT:** **16%** div (from 1 Jan '26), int, royalties, svc; 0% EU Dir/DTT; **50%** uncoop. artificial. **D100** 25th / **D207** 28 Feb.
- **Local:** Building tax raised (Law 239/2025; 31 Mar/30 Sep). **Special constructions:** **0.5%** priv / 0.25% state (D100 25 May; pay 30 Jun/31 Oct; **repealed 1 Jan 2027**).

## E-invoicing, SAF-T, deadlines & retention

- **RO e-Factura:** mandatory **B2G/B2B/B2C** (Law 88/2026 exempts CNP-only/farmers/cultural). `UBL 2.1 CIUS-RO:1.0.1` (`ro16931-ubl-1.0.9`) / `CII 16B`. **5 working days** SLA. Fines (Art. 13²): **15%** non-use; late monthly RON 5k-10k / 2.5k-5k / 1k-2.5k.
- **D406 SAF-T:** all taxpayers, last day M+1 (Assets 31 May). **e-Transport:** UIT+GPS.
- **Accounts/audit/retention:** monthly trial balance; statements **31 May**. Audit **unchanged** (>16M assets / 32M TO / 50 FTE, 2/3 x2y). Retain books + payroll sheets **5 yrs** from 1 Jul yr+1 (if D112/D205 filed).
