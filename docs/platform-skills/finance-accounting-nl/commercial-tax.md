# Commercial and corporate tax — Netherlands (2026)

## Identifiers & territory
- **Currency:** `EUR` (**EU NL only**; BES uses `USD`/ABB, non-EU VAT). **Authorities:** **Belastingdienst**, **KVK**, **CBS**, **RVO**, **UWV**.
- **Privacy:** Sole traders publish **`btw-id`**, NEVER **`ob-nummer`** (embeds BSN).
- **`btw-id`:** `^NL\d{9}B\d{2}$` (corp RSIN mod-11; sole trader **ISO 7064 mod-97**, `N=23,L=21,B=11`, rem `1`). **`ob-nummer`:** `^\d{9}B\d{2}$` (internal!). **RSIN/BSN:** `^\d{9}$` (*elfproef*). **KVK:** `^\d{8}$` (req. on invoices).

## Corporate tax (Vpb) & local taxes
- **Rates (2026 & 2027):** **19.0%** ≤**€200k** (max €38k) · **25.8%** >€200k.
- **Losses:** 1y back / indef. CF, cap **€1M + 50%** excess. **EBITDA (Art. 15b):** max(**24.5%**, €1M).
- **Incentives:** **Innov. Box 9%** (2027 mkb €25k→**€100k**). **WBSO:** **36%** (startups **50%**) to €391,020, **16%** above. **EIA:** **40%** (2027: **45%**); KIA/MIA/Vamil.
- **Intl/group:** **Part. ex. (13):** ≥5%. **Unity (15):** ≥95%. **CFC (13ab):** <9%/>50%. **TP (8b):** ≥€50M; CbCR ≥€750M. **Pillar Two:** 15% (≥€750M).
- **Transfer tax:** starter 18–34 **0%** ≤**€555k** (2027: €615k) · primary **2%** · other res. **8%** (2027: **7%**) · comm. **10.4%**. **OZB:** municipal on WOZ (res. tenants 0%).

## VAT (BTW) & outbound WHT
- **Rates:** **21%** std (**lodging 9%→21% eff. 2026; camping stays 9%**) · **9%** (food, meds, books, transit, culture) · **0%** (exports, EU goods) · exempt.
- **Schemes:** **KOR €20k** (4w notice; exit bar rest+next yr; non-KVK ≤€2.2k). **EU-KOR €100k**. **BTW unity** (Art. 7(4)).
- **Corrections:** ≤**€1k** next return; >€1k **`Suppletie btw`** ≤**8 wks**. **Intrastat (`IDEP+`):** notice-based (~€800k arr / €1M disp; 10th work day).
- **WHT:** **Div 15%** (0% PSD/DTT). **Cond. WHT (2021):** **25.8%** (int/roy/div to <9% or blacklist).

## E-invoicing, XAF, deadlines & handler
- **Exports:** **XAF 3.2** w/ RGS (**XAF 4.0 mandatory 1 Jan 2027**). **B2G:** Peppol **NLCIUS/SI-UBL 2.0** (OIN). **SBR/XBRL**. Emit `nl-icp-customer-invoice-evidence.json` & credit CSV.
- **Deadlines:** BTW mo/qtr **last day next mo** (ann. 2026: **31 Mar 2027**; foreign +2m). **ICP** mo if goods >€50k/qtr. **Vpb** **1 Jun Y+1** (Becon ext.). **KVK:** 8d post-adopt (max **12m**). **Audit:** small ex. (≤€15M/€7.5M/<50 FTE). **Retention:** **7y** gen/payroll; **10y** RE & OSS/IOSS.
- **Handler:** `NlCountryFinanceHandler` (verified 2026-12-20; Belastingplan 2027 adopted 15 Dec).
