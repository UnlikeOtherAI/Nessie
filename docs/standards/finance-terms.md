# Finance & CFO Terms, Legal Disclaimer & Acceptance Audit Record

Every user accessing the Finance section (`/finance*`, `/admin/finance*`, Finance entity/compliance/sandbox APIs) or invoking the CFO agent / Finance tools must explicitly review and accept the active **Finance & CFO Terms and Legal Disclaimer** (`CURRENT_FINANCE_TERMS_VERSION = 2026-12-20.v2`).

## Authoritative Legal Scope (UK & Czech Republic + EU27)

Authoritative bilingual canonical texts (`en` and `cs`) live in [finance-terms.ts](../../packages/schemas/src/finance-terms.ts). Both API and Worker compute identical SHA-256 digests directly from `FINANCE_TERMS_CANONICAL_PAYLOADS` (`en` and `cs`).

1. **Clause 1 — Limitation of liability and mandatory statutory carve-outs (prominent, first clause):**
   - Preserves liability for fraud, fraudulent misrepresentation, death/personal injury caused by negligence, intentional/gross-negligence harm, harm to natural rights, and any liability that cannot lawfully be excluded.
   - Explicitly disapplies liability limits for consumers (UK Consumer Rights Act 2015 ss.47, 49, 57, 62, 65, 68; Czech Civil Code §§ 419, 1814(1)(a), 1815) and Czech weaker parties (*slabší strana*, §§ 433, 2898).
   - Caps B2B (non-weaker-party) aggregate liability in any 12-month period at the fees paid for Nessie in the preceding 12 months (subject to reasonableness under UCTA 1977 ss.2, 3, 11 and Part II ss.16, 17, 24 for Scotland, and Misrepresentation Act 1967 s.3), with severability (Civil Code § 576).
2. **Clause 2 — AI disclosure (EU AI Act Art. 50(1)) & human review:** Discloses interaction with an AI system, warns that AI systems, built-in tax calculations, statutory rates, deadlines, and document extraction make mistakes, requires competent human verification before reliance or filing, and forbids individual creditworthiness scoring.
3. **Clause 3 — Software tool only across all supported jurisdictions:** Disclaims financial/investment/tax/accounting/audit firm status.
4. **Clause 4 — United Kingdom regulatory scope:** Not an authorised person under FSMA 2000 Part 4A, no s.22 regulated activity, outputs are not personal recommendations or s.21 financial promotions, not an HMRC agent, not an external accountant or tax adviser under MLR 2017 regs. 8(2)(c) and 11(c)–(d); supplied strictly as software under Finance Act 2026 Part 7 & Schedule 20 para 1(1)(a).
5. **Clause 5 — Czech Republic regulatory scope:** Not a *daňový poradce* or *daňově poradenská společnost* (Act No. 523/1992 Sb.), not an *auditor* or *auditorská společnost* (Act No. 93/2009 Sb.), does not carry out the bound bookkeeping trade (Act No. 455/1991 Sb. Annex 2), no investment services (Act No. 256/2004 Sb. § 4) or payment services (Act No. 370/2017 Sb. § 3). Accounting unit (*účetní jednotka*) retains statutory responsibility under Act No. 563/1991 Sb. § 5(2), and taxpayer (*daňový subjekt*) under Act No. 280/2009 Sb. (acceptance does not appoint a *zástupce*).
6. **Clause 6 — Third-party data & no professional privilege:** Disclaims third-party register/bank/accounting feeds (ARES, *obchodní rejstřík*, Companies House, HMRC, Finanční správa, Xero, bank providers), changing laws, and legal/professional secrecy (*mlčenlivost*).
7. **Clause 7 — Precedence, governing law, language, authority, and opt-out:** Supplements Nessie Terms (prevails for Finance/CFO), Czech law for B2B preserving mandatory consumer/statutory protections (Rome I Art. 6), Czech text prevails for Czech customers/residents and English otherwise.
8. **Clause 8 — Acceptance record & privacy notice (GDPR / UK GDPR Arts. 5, 6, 13, 17, 21):**
   - Controller: UnlikeOtherAI s.r.o. (full particulars published at `/privacy`).
   - Lawful basis: **Art. 6(1)(f)** legitimate interest (evidencing agreed terms & handling legal claims) and **Art. 6(1)(b)** where contracting personally. Explicitly NOT Art. 6(1)(c) and NOT bundled consent.
   - **No device fingerprinting:** Terminal-equipment fingerprinting attributes (CPU cores, screen/viewport dimensions, colour depth, pixel ratio, touch points, cookie state) are NOT collected (UK PECR reg. 6 / Sch. A1, Czech Act No. 127/2005 Sb. § 89(3), GDPR Art. 5(1)(c)).
   - Stores minimal acceptance metadata (user ID, email, display name, UOA sub, org/team IDs, role snapshot, server UTC time, terms version/language/SHA-256, UI locale, timezone, pathname only without query params, acknowledgements, tamper-evident digest) plus standard HTTP security headers (`ipAddress`, `userAgent`, `acceptLanguage` — redacted from non-super-admin org acceptance listings).
   - Retention: 6 years after Finance use ends (Limitation Act 1980 s.5), extended only while a specific claim is pending; security headers retained for 12 months. Rights under Arts. 15–21 including Art. 21 right to object; complaints to ICO (`ico.org.uk`) and ÚOOÚ (`uoou.gov.cz`).

## Modal Clickwrap UX

[FinanceTermsGate.tsx](../../admin/src/components/features/finance/terms/FinanceTermsGate.tsx) renders an accessible modal (`role="dialog"`, `aria-modal="true"`):
- Fixed top header + prominent **first summary paragraph** stating the AI/software boundary and Clause 1 liability cap.
- Keyboard-focusable, labelled **scrolling T&Cs container** (`text-sm`, all 8 clauses in the user's locale starting with Clause 1).
- Four explicit unticked checkboxes (unbundled from privacy notice).
- Equal-weight **Decline & leave** (also triggered by Escape / backdrop click) and **Accept & continue** (enabled only after scrolling to the end and ticking all four checkboxes).

The statements follow the last clause in the scrolling region. The scroll
check uses the end of the clauses. Both actions stay visible on narrow screens.
The shared modal handles keyboard focus, Escape, Back and backdrop dismissal.
In split layouts, the Finance menu observes the page's terms check and starts
its own permission reads only after the gate opens.

> **Note:** External UK solicitor and Czech *advokát* sign-off on the final legal wording, contracting entity particulars, and insured B2B liability cap remains required prior to production launch.
