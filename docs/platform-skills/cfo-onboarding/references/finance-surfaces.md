# Nessie Finance surfaces and doorways

Use this map when guiding a teammate to the owning screen or selecting the right endpoint. Never claim a screen exists unless it is listed here or verified in the running app.

## Owning UI surfaces

| Workflow | Path | Notes |
| --- | --- | --- |
| Finance home | `/finance` | Overview, active business entities strip, cash to-dos, invoice/receipt shortcuts |
| Business entities & multi-entity setup | `/admin/finance?section=entities` | Create, edit, and switch business/personal entities per team (country, currency, VAT/company/TIN IDs, tax engine preview) |
| Cash accounts, movements & receipts | `/finance/live/cash/accounts`, `/finance/live/cash/receipts` | Receipts with linked originals, classification, and posting state |
| Bank reconciliation & statements | `/finance/live/cash/reconciliation` | Bank feed lines, statement originals, and matching |
| Unpaid supplier bills | `/finance/live/payables` | Payables aging and due dates |
| Issued invoices & credit notes | `/finance/live/invoices`, `/finance/live/drafts` | Native invoice drafts, issued documents, and settlements |
| General ledger & trial balance | `/finance/live/general-ledger` | Accounts, journals, source review, and period close |
| Cash reports & accountant export | `/finance/live/cash/reports`, `/finance/live/month-end` | Frozen CSV/JSON exports and monthly accountant packages |
| Compliance calendar & national registers | `/finance/live/compliance` | 28-country statutory export deadlines, countdowns, adjustable reminders, and same-day national register monitor diffs |
| Finance settings | `/admin/finance` | Tabs: `entities`, `banks`, `reporting`, `labels`, `issuer`, `ledger`, `access`, `employers`, `payroll` |
| Employee own desk & payslips | `/finance/live/me` | Employee-scoped receipts and payslips |

## Multi-entity & 28-country tax engine API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/finance/entities` | List all business and personal entities in the selected team (`?includeArchived=true\|false`) |
| `GET /api/v1/finance/entities/:id` | Read one business or personal entity in the selected team |
| `POST /api/v1/finance/entities` | Create a new entity (provisions isolated cash, GL, native ledger, and payroll books) |
| `PATCH /api/v1/finance/entities/:id` | Update entity metadata, tax IDs, VAT registration, or default status |
| `GET /api/v1/finance/jurisdictions` | List all 28 supported EU27 + UK country handlers and their export dialects |
| `POST /api/v1/finance/tax-engine/calculate` | Stateless 28-country VAT, CIT, local trade tax, payroll, PIT, dividend, CGT, and sole-trader calculation + identifier validation |
| `POST /api/v1/finance/entities/:id/tax-calculate` | Run the entity's country tax suite using its registered jurisdiction and IDs |
| `GET /api/v1/finance/compliance/catalogue` | Full 28-country (EU27 + UK) statutory export & official national register catalogue (`?countryCode=...`) |
| `GET /api/v1/finance/compliance/dashboard` | Compliance calendar obligations with day countdowns, national register monitors, and recent register change diffs (`?entityId=...&countryCode=...`) |
| `POST /api/v1/finance/entities/:entityId/obligations/seed` | Generate a calendar year of statutory obligations (with weekend rolling) and register monitor for an entity |
| `POST /api/v1/finance/compliance/obligations` | Create a custom compliance deadline or reminder |
| `PATCH /api/v1/finance/compliance/obligations/:obligationId` | Manually or agent-adjust due dates, reminder days, and submission status |
| `POST /api/v1/finance/registers/monitors` | Create or update a national register monitor for an entity |
| `POST /api/v1/finance/registers/monitors/:monitorId/check` | Run a same-day national register check (live API or manual/agent portal snapshot) and optionally apply diffs |
| `POST /api/v1/finance/registers/changes/:eventId/acknowledge` | Acknowledge a recorded national register change event |
| `POST /api/v1/finance/entities/:entityId/import-data` | Safe CSV/JSON import (500-row cap, strict schema validation) |
| `POST /api/v1/finance/entities/:entityId/export-data` | Formula-injection-neutralized CSV/JSON and country-dialect **working-paper** exports (unvalidated dialects are accountant working papers, not authority-validated statutory filings) |
| `POST /api/v1/finance/entities/:entityId/verify-script` | Zero-Docker declarative input→output transformation assertion checker for an entity (`assert count/sum/round/abs/min/max`) |
| `POST /api/v1/finance/tax-engine/verify-script` | Stateless declarative input→output transformation assertion checker |
| `POST /api/v1/finance/entities/:entityId/adversarial-review` | Deterministic cross-check and peer-weight reviewer brief for an entity; returns `PENDING_INDEPENDENT_REVIEW` or `NEEDS_CORRECTION` until an independent peer-weight reviewer model actually runs |
| `POST /api/v1/finance/tax-engine/adversarial-review` | Stateless deterministic cross-check and peer-weight reviewer brief (`PENDING_INDEPENDENT_REVIEW` / `NEEDS_CORRECTION` until an independent reviewer model runs) |

## Boundaries to remember

- **Selected team is the hard boundary:** Entities, books, and `finance.md` never cross teams inside an organisation.
- **No silent cross-entity mixing:** Always state which entity name, country, and currency a figure belongs to.
- **Human-exported figures in chat:** Ordinary chat runs do not read native Finance books directly; ask the teammate to freeze/download the export or use authorised Finance MCP tools where granted.
