# Commercial and corporate tax — Spain (2026)

Common territory (Peninsula/Balearics). Verified 20 Dec 2026. FY: calendar (custom 12-mo IS ok). Handler: `EsCountryFinanceHandler`.

## Identifiers
- DNI: `^[0-9]{8}[TRWAGMYFPDXBNJZSQVHLCKE]$` (mod 23)
- NIE: `^[XYZ][0-9]{7}[TRWAGMYFPDXBNJZSQVHLCKE]$` (`X=0,Y=1,Z=2`, mod 23)
- NIF/CIF: `^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J]$` (odd×2 digit-sum mod 10)
- NIF-IVA: `^ES[A-Z0-9][0-9]{7}[A-Z0-9]$` (VIES/ROI)

## CIT (IS — Ley 27/2014 & 7/2024)
| Category | 2026 | 2027 | 2028 | 2029+ |
|---|---|---|---|---|
| Micro `<€1M` (1st €50k/excess) | 19/21% | 17/20% | 17/20% | 17/20% |
| SME/ERD `€1M–<€10M` | 23% | 22% | 21% | 20% |
| General `≥€10M` / Banks | 25/30% | 25/30% | 25/30% | 25/30% |
| Startup (1st prof. + next yr) | 15% | 15% | 15% | 15% |

- **Min tax:** 15% domestic (`≥€20M`/groups; 10% new, 18% banks); Pillar Two 15% (`≥€750M`).
- **Reliefs:** 95% participation ex. (`≥5%`, 1 yr); cap. reserve 20% (23/26.5/30% headcount; cap 20%/25% micro, 3-yr hold); R&D 25/42% (+17% staff, +8% assets), IT 12% (80% cash-back).
- **Losses (BINs):** Indef., 70% cap (min €1M; 50%/25% `€20M–60M`/`≥€60M`).
- **Local/other:** IAE (exempt ind., yrs 1–2, `<€1M`); IBI 0.4–1.1% urban; ITP 6–11% (MAD 6%); AJD 0.5–1.5% (MAD 0.75%); DST 3% (`>€750M`/`€3M`); FTT 0.2% (`>€1B`).

## VAT (IVA) & territories
- **Rates:** **21%** std, **10%** red. (hosp., transport, food), **4%** super-red. (staples, olive oil perm., books, meds), **0%** exports/EU. **Outside 303:** Canary **IGIC** (7%); Ceuta/Melilla **IPSI** (0.5–10%).
- **Thresholds:** €1 reg. (EU OSS €10k). RDL 43/2026: 2027 vol. annual IVA `≤€85k` (ind./*atrib. rentas*). FX: ECB at *devengo*.

## Outbound WHT (Modelo 216/296)
Div 19% (0% EU PSD `≥5%`/1 yr); Int 0% EU / 19% non-EU; Roy 19% EU / 24% non-EU (0% EU IRD `≥25%`/1 yr). Domestic: 19% div/int/rent (123/115) & roy (123); 15% pro/roy (111; 7% new); dir. 35% (19% `<€100k`).

## E-invoicing, deadlines & retention
- **CTC:** **SII** (`>€6,010,121.04`, REDEME, groups): 4 bus. days (excl. Sat/Sun/nat. hol.; cap `<16th` M+1). **FACe B2G:** Facturae 3.2.2 + DIR3. **Basque:** TicketBAI / Batuz+LROE. **B2B** (RD 238/2026, UBL/CII/Facturae): 6 Oct 2027 (`>€8M`), 6 Oct 2028 (`≤€8M`). **Veri\*Factu:** **6 Oct 2028** unified (RDL 43/2026, pending *convalidación*; SHA-256, QR, event log).
- **Exports:** `sii-xml`, `facturae-3.2.2`, `verifactu-xml`, `modelo-303-csv`, `modelo-349-txt`, `d2-xbrl`.
- **Deadlines:** 303 Q1–3: 20 Apr/Jul/Oct, Q4: 30 Jan (mo: 30th; Jan→end Feb); 390: 30 Jan; 349: 20th (`>€50k` mo); 347: 1 Mar 2027; 200: 1–25 Jul; 202: 20 Apr/Oct/Dec (`5/7×rate` `>€6M`, 23% min `≥€10M`); books 30 Apr; accts 30 Jul. Audit (`2/3×2 yrs`): `>€2.85M` assets/`>€5.7M` rev/`>50` staff.
- **Retention:** 4 yrs tax/time; 6 yrs Com. Code; 10 yrs BIN/AML.
