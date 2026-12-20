# Commercial and corporate tax — Malta (2026)

Use `MtCountryFinanceHandler`; file via MTCA (`mtca.gov.mt`), MBR, DSS.

## Statutory identifiers
| ID | Format / regex |
| --- | --- |
| EU VAT | `^MT[1-9]\d{7}$` (mod-37; EU SME adds `EX`) |
| TIN / MBR | `^\d{9}$` (or ID card) / `^C\d{1,6}$` (gen. `^[A-Z]\d{1,6}$`) |
| ID / SSN | `^\d{7}[A-Za-z]$` (`M/L/G/H`=TIN+SSN; `A`/expats DSS) |
| IBAN | `^MT\d{2}[A-Z]{4}\d{5}[A-Z0-9]{18}$` (31 chars) |

## CIT (dual-track) & transaction taxes
- **Full imputation (35% headline; FTA/IPA/FIA/MTA/UA):** Refunds 6/7ths trading (5% eff.), 5/7ths passive (10%), 2/3rds treaty (≤11.67%), 100% PH (0%; ≥5% or €1.164M/183d). Fiscal Unit (≥95%, 2/3 tests): net 5% direct.
- **FITWI (LN 188/2025):** Opt. 15% flat final (FTA, no refunds, 5-yr lock-in, higher-of safeguard).
- **Incentives / limits:** NID (20y MGS+5%, cap 90%). R&D&I 175% (Act III/2026). Losses indefinite (no carry-back); ATAD 30% EBITDA/€3M. Pillar Two Art. 50 deferred to 2029, no QDMTT (LN 48/2026 cond. relief).
- **DDT / PTT (no annual prop. tax):** DDT prop. 5% (sole res. 3.5% €200k; FTB 0% €200k; UCA 0% €750k & family 1.5% sunset 31 Dec 2026; inh. res. 3.5% €400k); shares 2%/5% prop-rich. PTT (Art. 5A): 8% std / 10% pre-2004 / 5% <5y / 2% sole res. <3y / 0% ≥3y / 7% promise. Gaming tax (LN 84/2026): T1 15%, T2/3 10%.

## VAT (Cap. 406) & outbound WHT
| Rate | Scope |
| --- | --- |
| 18% | Standard |
| 12% | Custody/credit mgmt, short yacht hire (≤5 wk) |
| 7% | Licensed tourist accom., sport facilities |
| 5% | Elec., books, conf., culture, minor repairs, care |
| 0% | Exports, ICS, basic food, pharma, commercial vessels |
- **Exempt / gambling:** Fin., med., edu., res. let; LN 86/2026 (1 Oct 2026) narrows gambling exempt. to approved low-risk/occasional/on-site sports.
- **Thresholds:** Art. 10 mandatory 30d unless Art. 11 ≤€35k; Art. 11A/B EU SME €100k (`EX`); Art. 12/OSS €10k; Intrastat €700/yr arr./disp. (10th bd M+1, NSO).
- **Outbound WHT:** Div./int./roy./tech fees 0% (EU blacklist anti-abuse & PE/MT-control rules).

## E-invoicing, audit, deadlines & retention
- **Peppol / exports:** B2G mandatory receipt (Peppol BIS 3.0 / EN 16931); B2B voluntary (ViDA 2030). Dialects: `mtca-vat-portal-csv-xml`, `mtca-fss-fs5-fs3-fs7`, `mtca-carf-xml-ln162-2026`.
- **Audit (LN 139/2025):** BS ≤€46.6k / rev ≤€93k / FTE ≤2 → 2/3 ISRE 2400 review, 3/3 exempt (2-yr startup waiver ≤€80k). EU size (LN 61/2026, ≥20 Mar 2026): micro €450k/€900k/10, small €5M/€10M/50, med €25M/€50M/250; CSRD LN 39/2026.
- **Deadlines:** VAT qtr 15th/22nd e-file M+2 (Art. 11 15 Feb/22 Mar); VIES 15th M+1; CIT max(FYE+9m, 31 Mar T+1); prov. 30 Apr/31 Aug/21 Dec (20/30/50%); MBR 10m+42d (pub. 7m+42d); FS5 end M+1; FS3/FS7 15 Feb T+1.
- **Retention:** 10 yrs co. records & dist. sales; 6 yrs VAT (11/26 yrs cap. goods).
