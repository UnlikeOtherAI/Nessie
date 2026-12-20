# Commercial and corporate tax — Portugal (2026)

Reviewed 2026-12-20; `PtCountryFinanceHandler` (`PT`, `EUR`; `PT-CONT`, `PT-AC`, `PT-MA`, `PT-MA-CINM`).

## Identifiers

- **NIF/NIPC** `^[1-9]\d{8}$` (incl. `78`): mod-11 `[9..2]`. **EU VAT** `^PT\d{9}$`.
- **NISS** `^[12]\d{10}$`: mod-10 primes `[29..2]`. **IBAN** `^PT50\d{21}$`.
- **ATCUD** XML `^[A-Za-z0-9]{8,}-[1-9]\d*$` (bare; printed adds `ATCUD:`).

## Corporate tax (IRC — Lei 64/2025)

| Region | Std / SME 1st €50k | Derrama (>€1.5/7.5/35M) |
| --- | --- | --- |
| `PT-CONT` | 19% (->18% '27, 17% '28) / 15% (12.5% st.) | 3/5/9% |
| `PT-AC` | 13.30% / 10.50% (PME/st. 8.75% EBF 41-B(5)) | 2.4/4/7.2% |
| `PT-MA` | 13.30% / 10.50% (st. 8.75%) | 2.1/3.5/6.3% |
| `PT-MA-CINM` | 5% (to 2033; Pillar Two) | reduced |

- **Derrama mun.:** <=1.5%. **Part. ex.:** >=10%, >=1y. **SIFIDE II:** 32.5%+50% incr (cap €1.5M, 12y c/f, ANI May). **Telework ded:** <=15% payroll (+10% boost). **Pillar Two:** 15% (>=€750M).
- **Tributações Autónomas (Art. 88):** ICE cars 8/25/32% (<37.5k/45k/>=45k), BEV 0% <=62.5k (10% >), PHEV 2.5/7.5/15%; rep 10%; per diem 5%; undoc 50/70%; bonus 35%; blacklist 35/55% (+10pp loss waived if profit 1/3 prior yrs or startup yrs 1-3).

## VAT (IVA)

| Region | Normal/Int/Red | Intrastat (Arr/Disp) |
| --- | --- | --- |
| `PT-CONT` | 23% / 13% / 6% | €650k / €600k |
| `PT-AC` | 16% / 9% / 4% | €650k / €600k |
| `PT-MA` | 22% / 12% / 4% | €50k / €50k |

Stat value €6.5M, due 15th. **Art. 53:** €15k (tol. €18,750, `M10`); EU SME €100k (DL 35/2025). **VAT groups:** eff. 1 Jul 2026 (Lei 62/2025, >=75% cap, >50% votes). **DP IVA:** m >=€650k (fuel law 65-2026 Jan '27), else q; file **20th**, pay **25th** M+2 (Jun/Q2 -> Sep).

## WHT & property taxes

- **WHT:** div/int 28% res ind, 25% co/NR (0% EU/Part. Ex.), 35% blacklist; royalties 16.5% res / 25% NR; Cat. B 23% (Art. 151) / 11.5% (`1519`), dispensa <=€15k or <€25.
- **IMT:** HPP 0-8% (flat 6/7.5%); **NR housing 7.5% flat** (DL 97/2026); **IMT Jovem <=35** exempt <=€330,539. **IMI:** 0.3-0.45% urb, 0.8% rural, 7.5% blacklist. **AIMI:** >€600k (1.2M joint) 0.7/1/1.5%; co 0.4%. **IS:** 0.8% RE.

## E-invoicing, SAF-T, deadlines & retention

- **Billing SAF-T v1.04_01** (*e-Fatura*): **5th** M+1 (QR + bare `<ATCUD>`). **B2G CIUS-PT:** PME mandatory **1 Jan 2027**.
- **In force (Lei 73-A/2025):** plain PDFs end **31 Dec 2026** (QES 1 Jan '27); Accounting SAF-T = **2027 (first '28)**. *OE 2027 1-yr delays pending promulgation (15 Dec '26).*
- **Deadlines/SNC/retention:** Mod. 22 **31 May**; PPC Jul/Sep/Dec; IES **15 Jul**. Micro <=€450k/€900k; Small <=€5M/€10M; Med <=€25M/€50M (DL 126-B/2025). Retain **10 yrs**.
