# EU27 + UK 2026 Commercial & Personal Tax Legislation Research

This directory holds 28 standalone, source-verified 2026/2027 commercial and personal tax legislation dossiers covering every EU member state (`EU27`) plus the United Kingdom (`GB`), prepared for Nessie CFO skills and the injectable 28-country finance handler engine (`api/src/services/finance-country/`).

## Verification Methodology

1. **Primary Research:** Each country dossier was independently researched in its own dedicated Gemini Helium pass (`2026-12-20`) against official finance-ministry, tax-authority, social-security, and gazette sources, cross-checked with existing `docs/platform-skills/finance-accounting-{cc}/SKILL.md` and `employment.md`, and paired with a Python-verified worked end-to-end company + employee + dividend/personal tax demo.
2. **Independent Adversarial Review (Grok 4.7):** Every single one of the 28 dossiers was independently audited by **Grok 4.7** (`grok-4.7`, high reasoning) against primary 2026/2027 statutory texts, check-digit algorithms, filing calendars, and worked-demo arithmetic. All valid corrections and statutory additions from all 28 reviews were integrated and re-verified in Python, with a `## Independent Grok 4.7 Review Verification (2026-12-20)` ledger appended to each dossier.
3. **Navigable Skill Distillation:** Each dossier feeds concise `commercial-tax.md` and `personal-tax.md` references inside `docs/platform-skills/finance-accounting-{cc}/` (fitting strictly inside the 24,000-byte single content check) plus the top-level `cfo-onboarding`, `finance-commercial-tax`, and `finance-personal-tax` skills.
4. **Executable Implementation:** Every jurisdiction is backed by an injectable subclass of `BaseCountryFinanceHandler` in `api/src/services/finance-country/`, registered in `CountryFinanceRegistry` with `.override()` / `.fork()` support and verified across all 28 countries by automated end-to-end demo data, receipts, payroll, tax, and statutory export tests (`api/test/finance-country-28-proof.test.ts`).

## EU27 + UK Master Summary & Grok 4.7 Verification Ledger

| Code | Country | Currency | 2026 Headline CIT (+ Local) | 2026 VAT Standard (Reduced) | Primary Statutory Export | Dossier | Grok 4.7 Audit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AT` | Austria | `EUR` | 23% KöSt (min €500 GmbH) | 20% (13% / 10% / 4.9% Jul 2026) | SAF-T AT XML / FinanzOnline | [at.md](at.md) | Reviewed & Patched |
| `BE` | Belgium | `EUR` | 25% (20% SME ≤€100k, €51k dir.) | 21% (12% / 6% / 0%) | Peppol BIS 3.0 / Intervat XML | [be.md](be.md) | Reviewed & Patched |
| `BG` | Bulgaria | `EUR` | 10% CIT (Eurozone from 1 Jan 2026) | 20% (9% / 0%) | NRA SAF-T BG XML | [bg.md](bg.md) | Reviewed & Patched |
| `CY` | Cyprus | `EUR` | 15% CIT (eff. 1 Jan 2026; 5% dom. SDC) | 19% (9% / 5% / 3% / 0%) | TAXISnet / TFA XML | [cy.md](cy.md) | Reviewed & Patched |
| `CZ` | Czechia | `CZK` | 21% DPPO | 21% (12% / 0%) | EPO2 KH / DPHDP3 XML | [cz.md](cz.md) | Reviewed & Patched |
| `DE` | Germany | `EUR` | 15.825% KSt+SolZ + GewSt (~30.2% Berlin) | 19% (7% / 0%) | DATEV EXTF v700 CSV | [de.md](de.md) | Reviewed & Patched |
| `DK` | Denmark | `DKK` | 22% Selskabsskat | 25% (0%) | Bogføringsloven SAF-T DK XML | [dk.md](dk.md) | Reviewed & Patched |
| `EE` | Estonia | `EUR` | 0% retained / 22/78 distributed | 24% (13% / 9% / 0%) | EMTA TSD XBRL GL XML / KMD | [ee.md](ee.md) | Reviewed & Patched |
| `ES` | Spain | `EUR` | 25% (23% ERD; 19%/21% micro) | 21% (10% / 4% / 0%) | AEAT SII / Facturae / Veri*Factu XML | [es.md](es.md) | Reviewed & Patched |
| `FI` | Finland | `EUR` | 20% (18% FY ending in 2027) | 25.5% (13.5% / 10% / 0%) | Finvoice 3.0 / Vero XML | [fi.md](fi.md) | Reviewed & Patched |
| `FR` | France | `EUR` | 25% IS (15% SME ≤€42.5k) + CFE/CVAE | 20% (10% / 5.5% / 2.1%) | 18-column Pipe FEC (`.txt`) | [fr.md](fr.md) | Reviewed & Patched |
| `GB` | United Kingdom | `GBP` | 25% (19% ≤£50k, marginal £50k–£250k) | 20% (5% / 0%) | HMRC MTD 9-Box JSON / iXBRL | [gb.md](gb.md) | Reviewed & Patched |
| `GR` | Greece | `EUR` | 22% CIT (+ 50% excess-margin rule N/A; IKE 5% res.) | 24% (13% / 6% / 4%; islands −30%) | AADE myDATA XML | [gr.md](gr.md) | Reviewed & Patched |
| `HR` | Croatia | `EUR` | 10% ≤€1M / 18% >€1M (+ 50% excess-margin) | 25% (13% / 5% / 0%) | Fiskalizacija 2.0 / JOPPD XML | [hr.md](hr.md) | Reviewed & Patched |
| `HU` | Hungary | `HUF` | 9% TAO (+ 2% HIPA; KIVA 10%) | 27% (18% / 5% / 0%) | NAV Online Számla v3 XML | [hu.md](hu.md) | Reviewed & Patched |
| `IE` | Ireland | `EUR` | 12.5% trading (25% passive; 15% P2) | 23% (13.5% / 9% / 4.8% / 0%) | Revenue ROS VAT3 / CT1 XML | [ie.md](ie.md) | Reviewed & Patched |
| `IT` | Italy | `EUR` | 24% IRES + 3.9% IRAP (+ surcharges) | 22% (10% / 5% / 4%) | FatturaPA v1.2.3 SdI XML | [it.md](it.md) | Reviewed & Patched |
| `LT` | Lithuania | `EUR` | 17% (7% ≤€300k; 0% yrs 1–2) | 21% (12% / 5% / 0%) | VMI i.SAF / i.SAF-T XML | [lt.md](lt.md) | Reviewed & Patched |
| `LU` | Luxembourg | `EUR` | 17.12% IRC+Sol + 6.75% ICC (23.87%) + NWT | 17% (14% / 8% / 3%) | AED FAIA SAF-T LU XML | [lu.md](lu.md) | Reviewed & Patched |
| `LV` | Latvia | `EUR` | 0% retained / 20/80 dist. (opt. 15/85 + 6%) | 21% (12% / 5% / 0%) | VID EDS PVN / UIN XML | [lv.md](lv.md) | Reviewed & Patched |
| `MT` | Malta | `EUR` | 35% full imputation (6/7ths = 5% eff.) / 15% FITWI | 18% (12% / 7% / 5% / 0%) | MTCA CFS / VAT XML | [mt.md](mt.md) | Reviewed & Patched |
| `NL` | Netherlands | `EUR` | 19% ≤€200k / 25.8% >€200k Vpb | 21% (9% / 0%) | Belastingdienst XAF / SBR XML | [nl.md](nl.md) | Reviewed & Patched |
| `PL` | Poland | `PLN` | 19% (9% ≤€2M; Estonian CIT 10%/20%) | 23% (8% / 5% / 0%) | JPK_V7M(3) XML / KSeF FA(3) | [pl.md](pl.md) | Reviewed & Patched |
| `PT` | Portugal | `EUR` | 19% (15% PME ≤€50k; Madeira/Azores −30%) + Derrama | 23% (13% / 6%; Madeira/Azores lower) | AT SAF-T(PT) XML / ATCUD | [pt.md](pt.md) | Reviewed & Patched |
| `RO` | Romania | `RON` | 16% CIT (1% micro ≤€100k; 0.5% IMCA) | 21% (11% / 9% trans. / 0%) | ANAF SAF-T D406 / RO e-Factura XML | [ro.md](ro.md) | Reviewed & Patched |
| `SE` | Sweden | `SEK` | 20.6% Bolagsskatt | 25% (12% / 6% temp food Apr 2026) | SIE4 (`.se`) / Skatteverket eSKD | [se.md](se.md) | Reviewed & Patched |
| `SI` | Slovenia | `EUR` | 22% DDPO (ATAD 30% EBITDA / €3M) | 22% (9.5% / 5% / 0%) | FURS KIR/KPR / eDavki XML | [si.md](si.md) | Reviewed & Patched |
| `SK` | Slovakia | `EUR` | 10% ≤€100k / 21% / 24% >€5M + FTT | 23% (19% / 5% / 0%) | Finančná správa KV DPH XML | [sk.md](sk.md) | Reviewed & Patched |

## Cross-Reference

- **External Agent-Skills Benchmark (22 repos/skills):** [../agent-skills-benchmark.md](../agent-skills-benchmark.md)
- **Platform Skills Index:** [../../platform-skills/README.md](../../platform-skills/README.md)
- **Finance Docs & Multi-Entity Standard:** [../../standards/finance-docs.md](../../standards/finance-docs.md)
