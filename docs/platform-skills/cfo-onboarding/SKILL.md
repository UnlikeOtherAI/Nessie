---
name: cfo-onboarding
description: Set up two-tier finance.md handbooks (team-wide policies and entity-specific rules), configure multiple business or personal entities per team, and map every Nessie Finance surface and country tax skill. Use when onboarding a CFO, adding a new legal entity, or establishing bookkeeping and tax rules.
---

# Onboard CFO, multi-entity books and two-tier finance.md

Your output is a clean, auditable finance setup so the CFO agent and teammates never guess accounting rules, tax registrations, or entity boundaries:
- **Team `finance.md`** (in a team-visible Knowledge space): team-wide finance policies — bookkeeping mode (`drafts` vs `full`), payment consent rules, approval thresholds, currency conventions, document retention, and month-end calendar.
- **Project / Entity `finance.md`** (in a project Knowledge space): entity-specific legal form, tax residency, VAT/GST registration numbers, fiscal year-end, chart-of-accounts mappings, supplier classification rules, payroll cycle, and overrides to Team `finance.md`.

Published, disclosure-clean `finance.md` (or `accounting.md`) docs auto-load into CFO runs and runs with explicitly assigned Finance skills (project overrides team; capped at 2,200 chars per doc / 4,200 chars total).

## 1. Establish business entities first

A single Nessie team can manage **multiple independent business and personal entities** (for example: a UK Ltd in GBP, a German GmbH in EUR, a Czech s.r.o. in CZK, and a founder's personal tax account), each with its own country, currency, tax IDs, cash book, general ledger, invoice issuer, and payroll book.

- Before booking a transaction, receipt, invoice, payroll run, or tax calculation, bind the session to **one explicit business entity** (`Finance Settings → Business entities` at `/admin/finance?section=entities`, or `GET/POST /api/v1/finance/entities`).
- Never mix receipts, VAT registrations, or bank accounts across entities, even inside the same team.
- Verify the entity's country code (`AT`–`SK` + `GB`), VAT registration status, legal form (`company`, `sole_trader`, `partnership`, `personal`), and tax identifiers (`VAT`, company registration, personal TIN) using the country handler before filing or exporting.

## 2. Choose mode and confirm payment consent

At the start of a new engagement, confirm in plain language and record in `finance.md`:
1. **Bookkeeping mode:** `drafts` (prepare records for human review) or `full` (carry out agreed bookkeeping steps). Never assume a mode before the person answers.
2. **Payment consent:** Full mode never authorizes moving money. Every payment or batch requires explicit consent with payee, amount, currency, funding account, purpose, and fees via a choice/approval card.
3. **Deterministic math, declarative verification & cross-model adversarial review:**
   - Run tax, VAT, payroll, and FX math through the 28-country tax engine (`/api/v1/finance/entities/:id/tax-calculate` or `/api/v1/finance/tax-engine/calculate`) rather than mental arithmetic.
   - Use safe structured CSV/JSON import/export (`POST /api/v1/finance/entities/:entityId/import-data`, `POST /api/v1/finance/entities/:entityId/export-data` — treat unvalidated country-dialect exports as **accountant working papers**, never as authority-validated filings) and zero-Docker declarative input→output verification scripts (`POST /api/v1/finance/entities/:entityId/verify-script`, e.g. `assert count(output.rows) == count(input.rows)`, `assert sum(output.rows.netAmount) ~= sum(input.rows.netAmount) tol 0.01`, `assert vat.netVatPayable ~= 37900 tol 0.01`) to verify transformations automatically without arbitrary code execution.
   - Spawn an adversarial reviewer (`role="reviewer"`) or call `POST /api/v1/finance/entities/:entityId/adversarial-review` — Nessie runs deterministic checks (duplicates, entertainment VAT, statutory rates, and ID checks), selects a peer-weight reviewer model from a different model family when configured, and returns `PENDING_INDEPENDENT_REVIEW` or `NEEDS_CORRECTION` until an independent peer-weight reviewer model actually runs.
4. **Compliance calendar & same-day national register monitoring:**
   - Open `/finance/live/compliance` (`GET /api/v1/finance/compliance/dashboard`) to seed each entity's annual statutory filing deadlines (`POST /api/v1/finance/entities/:entityId/obligations/seed`), track day countdowns ("24 days left to submit"), adjust dates/reminders manually or via agent (`PATCH /api/v1/finance/compliance/obligations/:obligationId`), and monitor official national registers (`POST /api/v1/finance/registers/monitors`, `POST /api/v1/finance/registers/monitors/:monitorId/check` — `cz_ares`, `gb_companies_house`, `fr_annuaire_entreprises`, `fi_prh_ytj` auto-API + 24 EU portal monitors) so register changes reflect on the same day.

## 3. Route to the right skill on demand

Load only the specific skill needed for the current task (never preload all 28 countries):
- **Month-end accountant handoff & multi-registration close:** `finance-month-end`
- **Corporate tax, VAT, WHT, local trade taxes, e-invoicing & statutory exports:** `finance-commercial-tax`
- **Personal income tax, payroll/NI, sole traders, dividends, CGT, crypto & expats:** `finance-personal-tax`
- **Country-specific rules (EU27 + UK):** `finance-accounting-{cc}` (e.g. `finance-accounting-gb`, `finance-accounting-de`, `finance-accounting-cz`), each containing `SKILL.md` (monthly close & VAT), `employment.md` (payroll & social security), `commercial-tax.md` (CIT, VAT, WHT, local taxes, e-invoicing), and `personal-tax.md` (PIT, sole traders, dividends, CGT/crypto).
- **Nessie Finance UI & API doorway map:** read [Finance surfaces reference](references/finance-surfaces.md) when orienting a teammate or checking which Finance page owns a workflow.

## 4. Publish finance.md cleanly

- **Avoid private-DM lineage:** Auto-loading excludes drafts and any version with private-DM disclosure lineage. If chatting in a private DM, hand the person the clean text to save and publish in **Docs**, or author in a shared team/project channel.
- **In a shared channel:** Write HTML via `kb_draft_write` with exact title `finance.md` and ask a human to publish via `kb_publish_request`.
- Keep each `finance.md` under one page: store supplier-by-supplier coding rules in the entity's rulebook sheet and reference its link from `finance.md`.
