# Finance & CFO Terms & Legal Disclaimer Gate

Every human user who opens the Finance section (`/finance/*`, `/admin/finance`) or invokes the CFO
agent or `finance_*` tools must explicitly review and accept the active versioned **Finance & CFO
Agent Terms and Legal Disclaimer** before proceeding.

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
       negligence under the **Unfair Contract Terms Act 1977 (UCTA 1977, s.2)**.
     - **CZ:** Harm caused intentionally, by gross negligence, or to natural rights under
       **Section 2898 of the Czech Civil Code (Act No. 89/2012 Sb.)**.
   - Explicit opt-out: users who disagree must not access Finance or use the CFO agent.

## Immutable evidentiary audit log

Acceptances are stored in the append-only PostgreSQL table `finance_terms_acceptances`
(`FinanceTermsAcceptance` in `api/prisma/schema.prisma`):

- **Who:** `organization_id`, nullable `team_id`, `user_id`, authoritative server-read `user_email`,
  `user_display_name`, and `uoa_sub`.
- **What:** `terms_version`, `terms_content_sha256` (SHA-256 of canonical clauses), and all four
  required boolean acknowledgements in `acknowledgements_json`.
- **When:** `accepted_at` — **server UTC timestamp only** (never client-supplied).
- **Network & client evidence:** `ip_address` (from `request.ip`), `forwarded_for`, `user_agent`,
  `accept_language`, `ui_locale`, `client_timezone`, `surface` (`web_admin | cfo_agent | api`),
  `page_url`, `client_metadata_json`, and server-computed `browser_signature_hash`.
- **Tamper-evident digest:** `acceptance_digest_sha256` computed server-side as SHA-256 over the
  pipe-delimited concatenation of `userId`, `userEmail`, `organizationId`, `termsVersion`,
  `termsContentSha256`, `acceptedAtIso`, `ipAddress`, `userAgent`, and `browserSignatureHash`.

Org owners, admins, and platform super-admins can inspect acceptance records for their organisation
via `GET /api/v1/finance/terms/acceptances`. Rows are append-only and never mutated or deleted by
application code.

## Enforcement surfaces

- **API (`api/src/routes/finance-terms.ts`):**
  - `GET /api/v1/finance/terms/status` — authenticated human user (no `finance_cash` permission
    required so any entering user can review and accept terms).
  - `POST /api/v1/finance/terms/accept` — validates version and all four checkboxes, records the
    immutable row, and returns HTTP `201 { data }`.
  - `GET /api/v1/finance/terms/acceptances` — org admin/owner/super-admin audit listing.
- **Worker (`worker/src/run/execute/finance-terms-gate.ts`):**
  - `checkUserFinanceTermsGate(prisma, { organizationId, userId })` fails closed unless a record
    exists for `CURRENT_FINANCE_TERMS_VERSION`.
  - Wired into `claimed-run-execution.ts` (blocks direct CFO agent runs before inference) and
    `run-tool-confinement.ts` (blocks any `finance_*` / `mcp_finance_*` tool call or CFO tool call
    acting for an unaccepted human user).
- **Admin UI (`admin/src/components/features/finance/terms/FinanceTermsGate.tsx`):**
  - Wraps `FinancePage`, `FinanceSettingsPage`, `StaffPayrollPage`, `PayrollTimePage`, and
    `PayrollImportPage`, preventing Finance data from flashing or fetching until accepted.

## Bumping the terms version

When legal wording changes materially:

1. Update `CURRENT_FINANCE_TERMS_VERSION` in `packages/schemas/src/finance-terms.ts` (e.g.
   `2027-01-15.v1`).
2. Update the canonical clauses and `CURRENT_FINANCE_TERMS_EFFECTIVE_DATE` in
   `api/src/services/finance-terms/content.ts` (this automatically updates
   `CURRENT_FINANCE_TERMS_SHA256`).
3. Update all seven locale files in `admin/src/i18n/locales/*/finance.json`.
4. Existing rows remain preserved untouched; every user is prompted once to accept the new version.
