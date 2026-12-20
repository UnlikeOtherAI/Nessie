# Commercial and corporate tax — Slovakia (2026)

Reviewed 2026-12-20 for `SkCountryFinanceHandler` (`SK`, `EUR`; `FS SR` / `RÚZ`).

## Identifiers

| ID | Regex | Check |
| --- | --- | --- |
| `IČ DPH` / `DIČ` | `^SK\d{10}$` / `^\d{10}$` | ÷11 (`IČ DPH`) |
| `IČO` | `^\d{8}$` | mod-11 `[8..2]` |
| `RČ` | `^\d{6}/?\d{3,4}$` | ÷11, F month `+50` |
| IBAN / eKasa | `^SK\d{22}$` / `^\d{17}$` | ISO mod-97 / none |

## Corporate tax (DPPO — Act 595/2003)

- **Cliff rates (by annual taxable revenue, whole profit base):** **10%** ≤€100k | **21%** €100k–€5M | **24%** >€5M.
- **Min tax (*daňová licencia*, 5 tiers):** **€340** (≤50k) | **€960** (≤250k) | **€1,920** (≤500k) | **€3,840** (≤5M) | **€11,520** (>5M); 3-yr credit c/f; yr 1 exempt.
- **Micro ≤€60k:** 100% loss c/f (std **50%**, 5 yrs). **R&D:** +100% extra. **ATAD:** max(€3M, 30% EBITDA). **Pillar Two:** 15% (≥€750M). **Advances:** ≤5k none, ≤16.6k q, >16.6k m. *(8 Dec 2026: 6-yr emp-housing dep.)*

## Financial Transaction Tax (DFT — Act 279/2024)

- **Scope:** **corporates only** (**SZČO exempt 1 Jan 2026**). **Full repeal 1 Jan 2028** *(approved Dec 2026)*.
- **Rates:** **0.4%** bank transfer (cap **€40/tx**); **0.8%** cash withdrawal (uncapped); **€2/yr** card. Tax/social/own same-bank exempt; CIT-deductible. Due last day M+1.

## VAT (DPH — Act 222/2004)

- **Rates:** **23%** std (incl. high-sugar/salt foods 2026) | **19%** elec / non-alc restaurant drinks | **5%** basic food / meds / books / hotels / restaurant meals.
- **Thresholds:** **€50k** (next Jan 1) / **€62.5k** immediate; EU SME **€100k**. Quarterly <€100k after >12m.
- **Cars (§ 85n, 2026–30 Jun 2028):** **50%** flat input VAT on mixed `M1/L1e/L3e` (exempt: taxi/rental/demo/≤30d; disallowed non-CIT-ded).
- **Filings:** DPH + `KV DPH` + `SV` due **25th**. Intrastat: **€1M/€1M** (agri 200k/400k, **15th**). FX: ECB/NBS prior day.

## Outbound WHT & local taxes

- **Dividends (by profit year!):** **7%** (2017–23 & **2025+**), **10%** (2024 only), 0% (2004–16 & EU corp), **35%** non-coop.
- **Interest / royalties:** **19%** (0% EU/DTT; 35% non-coop). **Local:** RE tax (31 Jan); Motor Vehicle (1 Feb 2027).

## E-invoicing, exports, deadlines & retention

- **eKasa (Act 384/2025):** expanded 1 Jan 2026; **cashless >€1** mandatory 1 May 2026. **`KV DPH` XML:** `A.1/A.2/B.1/B.2/B.3.1/B.3.2/C/D`.
- **`eFaktúra` (EN 16931 / Peppol BIS 3.0, 5-corner):** mandatory **1 Jan 2027** B2B/B2G. *8 Dec 2026 grace (pending):* postman contract **28 Feb 2027** (chosen 31 Dec '26); penalties **1 Jan–30 Jun 2027**; buyer reporting dropped; pre-2027 paper corr. to **30 Jun 2030**.
- **Deadlines / audit / retention:** `DPPO` **31 Mar** (+3m/+6m); `RÚZ` 6m. Audit (2/3 ×2y): >€4M BS / €8M TO / 50 FTE. Retain **10 yrs**.
