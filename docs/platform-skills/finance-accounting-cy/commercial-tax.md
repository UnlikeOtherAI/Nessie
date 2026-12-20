# Commercial and corporate tax — Cyprus (2026)

Use `CyCountryFinanceHandler`; file via Tax For All (TFA) / TAXISnet.

## Statutory identifiers
| ID | Format / regex |
| --- | --- |
| EU VAT / TIC | `^CY\d{8}[A-Z]$` / `^\d{8}[A-Z]$` (new TICs start `6`) |
| HE/AE Co. | `^(HE\|AE)[1-9]\d{0,8}$` (domestic 1–6 digits) |
| SI (EE) / SIS (ER) | `^\d{6}$` / `^\d{1,8}/\d/\d{1,5}$` |
| IBAN | `^CY\d{2}\d{3}\d{5}[0-9A-Z]{16}$` (28 chars) |

## CIT (2026 reform, Law 244(I)/2025) & local taxes
- **Rates / residency:** 15% std (was 12.5%); resident by mgt & control or CY incorp. Losses 7 yrs (was 5); 75% group relief.
- **Incentives:** IP Box 80% → 3.0% eff.; NID ≤80% (ref+5%) → 3.0% floor; R&D 120% (to 2030); ent. cap €30k.
- **Exemptions / special:** Div. received 0% (foreign tax test 7.5%); share gains 0% (except ≥20% CY prop-rich). Crypto Art. 20E 8%. Ex-gratia >€200k 20% (entire sum non-ded., Art. 20ΣΤ). 9% BIK shareholder loans. TP local file: €2.5M / €5M goods / €10M fin.
- **Pillar Two:** 15% (Law 151(I)/2024, ≥€750M). Stamp duty abolished 1 Jan 2026 (Law 239(I)/2025); €350 levy abolished (2024). CGT 20% only CY property / ≥20% prop-rich shares. Transfer fees 1.5%/2.5%/4% (0% if VAT).

## VAT (Law 95(I)/2000)
| Rate | Scope |
| --- | --- |
| 19% | Standard |
| 9% | Hotels, catering, transport, domestic elec., res. PV |
| 5% | Meds, food, renov., prim. res. 130m²/€350k (cliff 190m²/€475k) |
| 3% | Books, press, first-perf. culture, waste |
| 0% | Exports, ICS, intl transport, decrees (exempt: fin., med., edu., res. let) |
- **Thresholds:** Reg. €15,600 (30d); EU SME €100k (`EX`); B2B EU svc €0; IC acq. €10,251.61; OSS €10k. Intrastat: arr. €380k / disp. €75k (10th M+1, TAXISnet).

## Outbound WHT, defensive measures & SDC (Law 245(I)/2025)
- **Outbound (≥50% assoc., DTA overrides):** Std 0% (CY-use royalty 10%/5%). LTJ (<7.5% CIT, 11 states, Circ. 1/2026): Div 5%, int./roy. non-ded. EU BLJ: Div 17%, int. 17%, roy. 10% (Turks & Caicos added 2027).
- **SDC / DDD:** Post-2026 div. 5% dom / 0% non-dom; pre-2026 div. 17% to 31 Dec 2031; disguised div. 10%; DDD abolished post-2025 (70% of 2024 deemed 31 Dec 2026 due 31 Jan 2027; 2025 deemed 31 Dec 2027 due 31 Jan 2028). Rent SDC abolished. Fund redemp. s.4(f) 1 Jan 2031.

## E-invoicing, audit, deadlines & retention
- **B2G:** Mandatory receipt (Law 89(I)/2019, EN 16931 / Peppol BIS 3.0 / ARIADNI); B2B voluntary. Exports: `TFA_MANUAL_EUR_RECON` (tax cents / value whole €), `TFA_XML` (VIES), `TFA_TD7`.
- **IFRS / audit:** Mandatory IFRS, no full waiver. ISRE 2400 review (Law 2(I)/2026, 6 Feb 2026): ≤€300k rev & ≤€500k assets (2 yrs).
- **Deadlines / retention:** VAT qtr 10th M+2; VIES 15th M+1 (nil rule); prov. tax 31 Jul/31 Dec (10% pen. <75%); TD4 31 Jan T+2 (2026→2028-01-31); PAYE/SI end M+1; TD7 31 Mar T+1; HE32 +28d (€20). Retention: 6 yrs from submission (Law 243(I)/2025).
