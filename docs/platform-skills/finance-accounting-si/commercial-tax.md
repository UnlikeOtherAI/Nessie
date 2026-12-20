# Commercial and corporate tax — Slovenia (2026)

Reviewed 2026-12-20 for `SiCountryFinanceHandler` (`SI`, `EUR`; `eDavki` / `FURS` / `AJPES`).

## Identifiers

| ID | Regex | Check |
| --- | --- | --- |
| VAT / Tax no | `^SI\d{8}$` / `^\d{8}$` | mod-11 `[8..2]`, `R∈{0,1}→0` |
| Matična | `^\d{10}$` | mod-11 `[7..2]`, `R=1→0` (`R=0` invalid)* |
| EMŠO | `^\d{13}$` | mod-11 (reject `R=1`) |
| IBAN | `^SI\d{17}$` | ISO mod-97 |

*\*AJPES alphanumeric format (no check digit) from end-June 2027.*

## Corporate tax (DDPO — ZDDPO-2)

- **Rate:** **22%** temp (2024–2028 flood levy `ZORZFS`; reverts **19%** 1 Jan 2029).
- **Exemptions / losses:** 95% div / 50% share gain (≥8%, 6m, ≥1 emp). Losses: **5 yrs, 50% cap** (`ZDDPO-2U`; pre-2025 usable **2025–2029**).
- **Reliefs:** R&D **100%**, digital/green **40%**, investment **40%**; **combined cap 63%** (min eff. 8.14%).
- **Interest / Pillar Two:** **4:1 thin cap repealed 2025**; ATAD **max(30% EBITDA, €3M)**. Pillar Two **15%** (≥€750M; `GloBE-ODPD` 15m, `OPD` +30d).
- **Bank levy (2024–2028):** **0.2%** assets (cap 30% ordinary profit pre-levy).

## VAT (DDV — ZDDV-1)

- **Rates:** **22%** / **9.5%** / **5%** / **0%**.
- **Thresholds:** **€60,000** (next Jan 1) / **€66,000** current-yr tol. (immediate); EU SME €60k SI / €100k EU. Input credit **5 yrs** (pre-2025 to 2030).
- **Groups / cadence:** **VAT groups live 1 Jan 2026** (monthly mandatory). Quarterly option ≤€210k.
- **Returns:** `DDV-O` + **`KIR`/`KPR`** due **last working day M+1** (**20th** if `RP-O`); ≥3 working days early triggers prefill. Intrastat: **€300k arr / €280k disp** (15th). FX: ECB/BS tax point.

## Outbound WHT & local taxes

- **WHT (`ODO-1`):** **15%** dividends, interest, royalties, SI rent, low-tax (<12.5%) services; 0% EU Dir/DTT.
- **Local / txn:** `DPN` **2%** RE transfer (VAT-exempt, 15d); `NUSZ` municipal; `DFS` **8.5%** financial svc; `DPZP` **8.5%** non-life ins.

## E-invoicing, exports, deadlines & retention

- **Exports / CTC:** **`KIR`/`KPR` XML or JSON** (or official eDavki CSV ZIP). B2G: **`e-SLOG 2.0`** via UJP. B2C: `ZDavPR` fiscal (`EOR`/`ZOI`).
- **B2B e-invoicing (`ZIERDED`):** mandatory **1 Jan 2028** (`e-SLOG 2.0` / EN 16931 / Peppol; no clearance; providers open 1 Apr 2027, UJP list **1 Oct 2027**).
- **Deadlines / audit:** `DDPO` **31 Mar** (**top-up pay 30 Apr**; advances **20th**, m if >€400 else q). AJPES **31 Mar**. `ZGD-1M` audit (2/3 ×2y): >€10M TO / €5M BS / 50 FTE.
- **Retention:** books/VAT **10 yrs** (RE **20 yrs**); financial statements & payroll **permanent**.
