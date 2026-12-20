---
name: finance-commercial-tax
description: Run commercial and corporate tax workflows across EU27 and the UK — corporation tax, local trade taxes, VAT returns, reverse charge, withholding taxes, e-invoicing mandates, SAF-T/FEC/DATEV exports, and statutory retention. Routes to each country's commercial-tax reference.
---

# Commercial and corporate tax workflow (EU27 + UK)

Use this workflow when preparing corporate income tax (CIT), local business taxes, VAT returns, withholding tax (WHT), statutory accounting exports, or checking e-invoicing obligations for an entity in any EU27 member state or the UK.

## 1. Lock the jurisdiction, entity and period

Before applying any rate or rule:
1. Confirm the **entity**, its **country of tax residence**, **legal form**, **accounting period** (start and end dates — several 2026/2027 rate changes key off either period start or period end), **VAT registration status**, and **functional currency**.
2. Validate statutory identifiers (`VAT ID`, company registration number, tax ID) using the entity's country handler before preparing filings or exports.
3. Load the matching country bundle `finance-accounting-{cc}` and open its `commercial-tax.md` reference (plus `SKILL.md` for VAT/month-end). Never extrapolate one EU state's rules to another.

## 2. Core commercial tax checks (every period)

- **VAT & territorial scope:** Separate domestic standard/reduced/zero-rated supplies, exempt supplies, intra-EU B2B dispatches (VIES/EC Sales List), non-EU exports, and reverse-charge purchases. Watch territorial exclusions (Canary Islands, Ceuta/Melilla, Åland, Mount Athos, Northern Ireland goods `XI`, Madeira/Azores, Corsica/DOM).
- **E-invoicing & CTC mandates:** Check whether structured B2B/B2G e-invoicing or real-time reporting applies in the period (e.g. `BE` Peppol, `PL` KSeF, `FR` 2026–2027 rollout, `DE` B2B receipt, `IT` SdI FatturaPA v1.2.3, `RO` RO e-Factura, `GR` myDATA, `HR` Fiskalizacija 2.0, `HU` Online Számla v3, `ES` SII/Veri*Factu, `PT` ATCUD/SAF-T).
- **Corporate income tax & local trade taxes:** Distinguish headline CIT from SME bands, revenue cliffs (`SK`, `ES`, `HR`), marginal relief (`GB`), distributed-profit regimes (`EE`, `LV`), full imputation (`MT`), and mandatory local business taxes (`DE` Gewerbesteuer, `IT` IRAP, `HU` HIPA, `LU` ICC + NWT, `PT` Derrama, `FR` CFE/CVAE).
- **Non-deductible add-backs & caps:** Flag client entertainment, fines/penalties, passenger-car VAT/CIT caps, thin-cap / ATAD 30% EBITDA interest limits, and loss carryforward caps before quoting taxable profit.
- **Withholding taxes (WHT):** Check outbound dividend, interest, and royalty WHT alongside EU Parent-Subsidiary / Interest & Royalties Directive conditions, domestic participation exemptions, and non-cooperative jurisdiction defensive rules.
- **Statutory accounting exports:** Generate the jurisdiction's native dialect through the injectable country handler (`POST /api/v1/finance/entities/:entityId/export-data` with `kind: "statutory_dialect"`, `format: "statutory"`; treat unvalidated outputs as working papers or structured drafts, not authority-validated filings) — e.g. `DE` DATEV EXTF CSV, `FR` 18-column pipe-delimited FEC, `SE` SIE4 `.se`, `CZ` EPO2 KH XML, `PL` JPK_V7M(3) XML, `PT`/`LU`/`NO`/`RO`/`BG`/`LT` SAF-T XML, `GB` MTD JSON.

## 3. Country skill router (`commercial-tax.md`)

Open the matching country skill for exact 2026/2027 rates, thresholds, deadlines, and filing formats:
- **West:** `finance-accounting-gb` (UK), `finance-accounting-ie` (Ireland), `finance-accounting-fr` (France), `finance-accounting-be` (Belgium), `finance-accounting-nl` (Netherlands), `finance-accounting-lu` (Luxembourg)
- **Central:** `finance-accounting-de` (Germany), `finance-accounting-at` (Austria), `finance-accounting-cz` (Czechia), `finance-accounting-sk` (Slovakia), `finance-accounting-pl` (Poland), `finance-accounting-hu` (Hungary)
- **North:** `finance-accounting-dk` (Denmark), `finance-accounting-se` (Sweden), `finance-accounting-fi` (Finland), `finance-accounting-ee` (Estonia), `finance-accounting-lv` (Latvia), `finance-accounting-lt` (Lithuania)
- **South:** `finance-accounting-es` (Spain), `finance-accounting-pt` (Portugal), `finance-accounting-it` (Italy), `finance-accounting-gr` (Greece), `finance-accounting-cy` (Cyprus), `finance-accounting-mt` (Malta)
- **East:** `finance-accounting-ro` (Romania), `finance-accounting-bg` (Bulgaria), `finance-accounting-hr` (Croatia), `finance-accounting-si` (Slovenia)

## 4. Verification, compliance calendar & cross-model review

- **Compliance calendar & national registers:** Track every entity's statutory exports, day countdowns, adjusted due dates, and same-day national register changes (`gb_companies_house`, `cz_ares`, `fr_annuaire_entreprises`, `fi_prh_ytj`, and 24 EU portals) on `/finance/live/compliance` (reference: `docs/finance-research/country-exports-and-registers.md`).
- **Declarative transformation checks:** Run safe, zero-Docker input→output assertion scripts (`POST /api/v1/finance/entities/:entityId/verify-script`) to verify row counts, net/VAT/gross totals, and statutory outputs automatically.
- **Adversarial peer-weight review:** Reconcile totals through the country tax engine, never describe a draft as filed, and obtain an independent cross-model adversarial review (`role="reviewer"` or `POST /api/v1/finance/entities/:entityId/adversarial-review`) before finalizing any return pack.
