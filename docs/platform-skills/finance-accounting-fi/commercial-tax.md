# Commercial and corporate tax — Finland (2026)

Verified 20 Dec 2026. Tax yr = calendar yr when FY **ends**. Handler: `FiCountryFinanceHandler`.

## Identifiers
- *Y-tunnus*: `^\d{7}-\d$` (Mod-11 `[7,9,10,5,8,4,2]`; rem `1` invalid)
- *ALV-numero*: `^FI\d{8}$` (`FI` + *Y-tunnus* digits)
- *HETU*: `^\d{6}[-+ABCDEFYXWVU]\d{3}[\dA-Z]$` (date + Mod-31; 2023+ markers)
- Peppol/OVT: `0216:0037<8-digit Y-tunnus>`

## CIT (*Yhteisövero*)
- **Rate:** **20.0%** (2026) → **18.0% FYs ending 2027+** (HE 151/2026; `Jul 2026–Jun 2027` = 18%).
- **Losses:** **25 yrs** from TY 2026 for companies/partnerships (pre-2026 & *toiminimi*/agri/forestry stay **10 yrs**); no carryback; >50% ownership bar.
- **Reliefs:** R&D **50%** extra (€5k–€500k) + **45%** incremental (cap €500k); temp. 150% sub-contract to 2027. Group contrib. (`≥90%`, same FYE). ATAD int. cap 25% EBITD (€500k de min.; €3M 3rd-party). Pillar Two 15% (`≥€750M`).
- **Local/transfer:** Transfer tax **3.0%** RE, **1.5%** housing/RE co. & unlisted shares (buyer, 2 mo sec./6 mo RE). Property tax: gen. 1.3–2.0%, res. 0.41–1.0%, unbuilt 2–6%.

## VAT (ALV) & Åland (`AX`)
| Rate | 2026 supplies (eff. 1 Jan) |
|---|---|
| **25.5%** | Standard (incl. restaurant alcohol/tobacco) |
| **13.5%** | Cut from 14%; food, catering, books, meds, transport, hotels, **Yle**, sanitary/diapers, sports, performers |
| **10.0%** | **Newspapers & magazines only** |
| **0%/Ex.** | Exports (incl. Åland goods), EU / health, finance, edu. |

- **Thresholds:** **€20k**/cal. yr (*alarajahuojennus* repealed 2025; reg. from crossing). EU SME €100k. Cash acct `≤€500k`. **Intrastat arrivals ended 2026**; disp. `>€800k`. FX: ECB/bank (Tulli imports).
- **Åland (`AX`):** Outside EU VAT/excise (Art. 6(1)(d)) — fiscal tax border (0% export + Tulli import decl.).

## Outbound WHT (*Lähdevero*)
| Type | 2026 | 2027 | Relief |
|---|---|---|---|
| Div. corp / inv. sh. | 20/15% | **18/13.5%** | 0% EU PSD `≥10%` |
| Div. ind. / nominee | 30/35% | 30/35% | DTT ~15% / Trace |
| Royalties (corp/ind.) | 20/30% | **18**/30% | 0% EU IRD `≥25%` |
| Interest (non-ex. corp) | 0% (20%) | 0% (**18%**) | Most exempt |

## E-invoicing, deadlines & retention
- **E-inv. (Act 241/2019):** B2G mand.; B2B demand right `>€10k` (EN 16931). Dialects: **Finvoice 3.0**, **TEAPPSXML 3.0**, **Peppol BIS 3.0**. Exports: **Ilmoitin** XML / `;` CSV, `tulorekisteri-xml`.
- **Deadlines:** VAT mo/qtr (`≤€100k`) **12th M+2**; ann. (`≤€30k`) end Feb Y+1. EU recap **20th M+1**. Form 6B: **4 mo** post-FYE mo. PRH accts: **8 mo** post-FYE (€150/300/600 late). Audit ex. (≤1 of 3, 2 yrs): €100k assets/€200k rev/3 staff.
- **Retention:** **10 yrs** books/statements/CoA (from FYE); **6 yrs** vouchers (cal. yr-end).
