# Commercial and corporate tax — Sweden (2026)

Reviewed 2026-12-20 for `SeCountryFinanceHandler` (`SE`, `SEK`; PBB `59,200`, IBB26 `83,400`, IBB25 `80,600`, SLR `2.55%` [2027: `2.88%`]).

## Identifiers

| ID | Regex | Check |
| --- | --- | --- |
| Org.nr | `^\d{2}[2-9]\d{3}-?\d{4}$` | Luhn (digits 3–4 ≥20) |
| Momsreg.nr | `^SE\d{10}01$` | Luhn on 10 digits |
| Personnr | `^(?:19\|20)?\d{6}[-+]?\d{4}$` | date + 10-digit Luhn |
| Samordn.nr | day `+60` (`61–91`) | date−60 + Luhn |

## Corporate tax (Bolagsskatt)

- **Rate:** **20.6%** flat. **Periodiseringsfond:** defer up to 25% for 6 yrs (imputed 2.55% × 20.6% = 0.5253%/yr).
- **Interest cap:** 30% tax EBITDA; safe harbour stays **SEK 5M** (proposed 25M not enacted). **Losses:** indefinite c/f (200% ownership-change cap).
- **Consolidation / relief:** >90% group contributions (*koncernbidrag*); participation exemption 100% (unlisted or ≥10% listed + 1 yr); **Pillar Two 15%** (≥€750M).

## VAT (Moms — ML 2023:200)

- **Rates:** **25%** std | **12%** dine-in/hotel/repairs | **6%** books/transport/culture. **Temp 1 Apr 2026–31 Dec 2027:** retail food, takeaway & *folköl* (≤3.5% ABV) cut **12%→6%** (>3.5% ABV 25%, dine-in 12%).
- **Thresholds:** reg **SEK 120,000** (3-yr test); EU SME **€100k**. Cash basis ≤SEK 3M.
- **Periods / due:** ≤1M ann/q/m; 1–40M q/m (**12th M+2**, Aug 17; small m Jan 17); >40M m (**26th M+1**, Dec 27). EC Sales List **25th** e / 20th p. Intrastat: **SEK 15M arr / 12M disp**. FX: Riksbank/ECB at chargeable event.

## Outbound WHT & property taxes

- **WHT:** dividends **30%** (0% EEA/PSD/DTT); interest **0%**; royalties **0% WHT** (20.6% PE CIT unless DTT/Dir).
- **Property / stamp:** res fee 0.75% cap **SEK 10,425**; comm 1.0% / ind 0.5%. *Lagfart* **4.25%** corp / 1.5% ind; *pantbrev* **2.0%**.

## Exports, e-invoicing, deadlines & retention

- **B2G e-invoice:** Peppol BIS 3.0 (B2B voluntary). **Cash reg:** >4×PBB (**SEK 236,800** incl. VAT).
- **Exports:** **SIE4 (`.se`, CP437 / IBM PC8)** w/ `#VER`/`#TRANS` & BAS accounts; **eSKD Momsdeklaration XML (`ISO-8859-1`, integer SEK)**.
- **Deadlines:** `INK2` **6m** paper / **7m** digital (legacy e-service retires 29 Dec 2026); F-skatt 12th (Jan/Aug 17th). **Bolagsverket:** 7m post-FYE (digital iXBRL **not mandatory yet**; paper valid).
- **Audit / retention:** optional if ≤2 of (>3 emp / >SEK 1.5M BS / >SEK 3M TO ×2 yrs). Retain **7 yrs**; paper receipts discardable after compliant digitisation.
