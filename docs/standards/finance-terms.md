# Finance & CFO Terms & Legal Disclaimer Gate

Every human user who opens the Finance section (`/finance/*`, `/admin/finance`), calls Finance
entity/compliance HTTP endpoints, or invokes the CFO agent or `finance_*` tools must explicitly
review and accept the active versioned **Finance & CFO Agent Terms and Legal Disclaimer** before
proceeding.

## Legal basis (United Kingdom & Czech Republic)

1. **Software & AI tool only (non-regulated status).**
   - Nessie / UnlikeOtherAI is a software and AI workflow tool only — never a financial services
     firm, financial advisor, accounting/audit firm, or tax advisor.
   - **United Kingdom:** Not authorised or regulated by the **Financial Conduct Authority (FCA)**
     under the **Financial Services and Markets Act 2000 (FSMA 2000, s.19)**.
   - **Czech Republic:** Not a registered tax advisor (*daňový poradce* under **Act No. 523/1992 Sb.**
     / KDP ČR), not a statutory auditor (*auditor* under **Act No. 93/2009 Sb.**), not an accounting
     firm under the Trade Licensing Act (*živnostenský zákon*, **Act No. 455/1991 Sb.**), and not
     supervised by the **Czech National Bank (ČNB)**.
2. **Sole final user responsibility.**
   - The user — together with their business, statutory body (*statutární orgán*), or appointed
     qualified accountant/tax advisor — remains solely and finally responsible for verifying every
     figure, ledger entry, invoice, receipt, payroll calculation, and tax return, and for submitting
     filings and payments to **HMRC**, **Companies House**, **Finanční správa ČR**, **ČSSZ**, health
     insurers, or any other authority.
3. **Prominent AI mistake & competent-human review warning.**
   - Displayed in an un-dismissible warning banner before acceptance: AI agents can and do make
     mistakes; every output, number, and draft must be verified by a competent human before reliance
     or filing.
4. **Limitation of liability with mandatory statutory carve-outs.**
   - Excludes liability to the fullest extent permitted by law while preserving non-excludable
     statutory liabilities so the clause remains enforceable in both jurisdictions:
     - **UK:** Fraud, fraudulent misrepresentation, and death or personal injury caused by
       negligence under the **Unfair Contract Terms Act 1977 (UCTA 1977, s.2)**, subject to the
       requirement of reasonableness under **UCTA 1977 s.2(2)** and without affecting mandatory
       statutory rights under the **Consumer Rights Act 2015 (including s.57)** or applicable
       **Scots law**.
     - **CZ:** Harm caused intentionally, by gross negligence, or to natural rights, and any
       non-waivable protection afforded to a **weaker party (*slabší strana*)**, under
       **Section 2898 of the Czech Civil Code (Act No. 89/2012 Sb.)**.
   - Explicit opt-out: *"If you do not agree with these terms, do not use Finance or the CFO agent."*
5. **Privacy & audit log notice (GDPR / UK GDPR Art. 5, 7, 13).**
   - Discloses purpose, lawful basis (**Art. 6(1)(c)** legal obligation and **Art. 6(1)(f)**
     legitimate interest in evidencing contractual disclaimers and establishing, exercising, or
     defending legal claims), minimal recorded browser/device metadata scope, and statutory
     limitation/audit retention in an append-only store.

## Immutable evidentiary audit log

Acceptances are stored in the PostgreSQL table `finance_terms_acceptances`
(`FinanceTermsAcceptance` in `api/prisma/schema.prisma`), protected at the database storage layer by
the `BEFORE UPDATE OR DELETE` trigger `finance_terms_acceptances_no_update_delete` calling
`finance_terms_acceptances_immutable()` (migration `20261220160000_finance_terms_append_only`),
which raises an exception on any `UPDATE` or `DELETE`:

- **Who:** `organization_id`, nullable `team_id`, `user_id`, authoritative server-read `user_email`,
  `user_display_name`, and `uoa_sub`.
- **What:** `terms_version`, `terms_content_sha256` (SHA-256 of canonical clauses), and all four
  required boolean acknowledgements in `acknowledgements_json`.
- **When:** `accepted_at` — **server UTC timestamp only** (never client-supplied).
- **Network & client evidence:** `ip_address` (from `request.ip`), `forwarded_for`, `user_agent`,
  `accept_language`, `ui_locale`, `client_timezone`, `surface` (`web_admin | cfo_agent | api`),
  `page_url`, `client_metadata_json`, and server-computed `browser_signature_hash`.
- **Tamper-evident full-field digest:** `acceptance_digest_sha256` computed server-side as SHA-256
  over a canonical sorted-key JSON payload containing all 20 recorded evidentiary fields (`userId`,
  `userEmail`, `userDisplayName`, `uoaSub`, `organizationId`, `teamId`, `termsVersion`,
  `termsContentSha256`, `acceptedAt` ISO, `ipAddress`, `forwardedFor`, `userAgent`,
  `acceptLanguage`, `uiLocale`, `clientTimezone`, `surface`, `pageUrl`, `browserSignatureHash`,
  `clientMetadataJson`, and `acknowledgementsJson`). Any persisted row or receipt can be
  independently verified with `verifyFinanceTermsAcceptanceDigest(record)`.

Org owners, admins, and platform super-admins can inspect acceptance records for their organisation
via `GET /api/v1/finance/terms/acceptances`.

## Shared contract & enforcement surfaces

- **Single canonical contract (`packages/schemas/src/finance-terms.ts`):**
  - Defines `CURRENT_FINANCE_TERMS_VERSION`, `CURRENT_FINANCE_TERMS_EFFECTIVE_DATE`,
    `FINANCE_TERMS_CLAUSES`, `FINANCE_TERMS_DOCUMENT`, and `FINANCE_TERMS_CANONICAL_PAYLOAD`.
  - Both `api/src/services/finance-terms/content.ts` and
    `worker/src/run/execute/finance-terms-gate.ts` hash `FINANCE_TERMS_CANONICAL_PAYLOAD` via
    `node:crypto` SHA-256 to derive the exact same `CURRENT_FINANCE_TERMS_SHA256`.
- **API (`api/src/routes/finance-terms.ts`, `finance-entities.ts`, `finance-compliance.ts`):**
  - `GET /api/v1/finance/terms/status` — authenticated human user; returns acceptance status and the
    server-authoritative `document: { version, effectiveDate, contentSha256, clauses }`.
  - `POST /api/v1/finance/terms/accept` — validates version and all four checkboxes, records the
    immutable row, and returns HTTP `201 { data }`.
  - `GET /api/v1/finance/terms/acceptances` — org admin/owner/super-admin audit listing.
  - `requireFinanceTermsAccepted(prisma, { organizationId, userId })` enforces acceptance of both
    `CURRENT_FINANCE_TERMS_VERSION` and `CURRENT_FINANCE_TERMS_SHA256` on human requests to
    `/api/v1/finance/entities*`, `/api/v1/finance/jurisdictions`, `/api/v1/finance/tax-engine/*`,
    `/api/v1/finance/compliance/*`, and `/api/v1/finance/registers/*`, returning HTTP `403` with
    `{ error: { code: 'FINANCE_TERMS_REQUIRED', message } }` when unaccepted.
- **Worker (`worker/src/run/execute/finance-terms-gate.ts`):**
  - `checkUserFinanceTermsGate(prisma, { organizationId, userId })` fails closed unless a record
    exists matching BOTH `CURRENT_FINANCE_TERMS_VERSION` AND `CURRENT_FINANCE_TERMS_SHA256`.
  - Wired into `claimed-run-execution.ts` (blocks direct CFO agent runs before inference) and
    `run-tool-confinement.ts` (blocks any `finance_*` / `mcp_finance_*` tool call or CFO tool call
    acting for an unaccepted human user).
- **Admin UI (`admin/src/components/features/finance/terms/FinanceTermsGate.tsx`):**
  - Wraps `FinancePage`, `FinanceSettingsPage`, `StaffPayrollPage`, `PayrollTimePage`, and
    `PayrollImportPage`, preventing Finance data from flashing or fetching until accepted.
  - Renders the localized summary, the four mandatory checkboxes, AND the exact server-authoritative
    clauses from `GET /api/v1/finance/terms/status` verbatim inside the visible/collapsible
    **"Authoritative legal terms (exact accepted text)"** block regardless of UI locale.

## Bumping the terms version

When legal wording changes materially:

1. Update `CURRENT_FINANCE_TERMS_VERSION`, `CURRENT_FINANCE_TERMS_EFFECTIVE_DATE`, and
   `FINANCE_TERMS_CLAUSES` in `packages/schemas/src/finance-terms.ts` (this automatically updates
   `CURRENT_FINANCE_TERMS_SHA256` in both API and Worker).
2. Update all seven locale files in `admin/src/i18n/locales/*/finance.json`.
3. Existing rows remain preserved untouched (append-only); every user is prompted once to accept
   the new version.
