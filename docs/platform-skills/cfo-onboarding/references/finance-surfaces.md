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
| `GET /api/v1/finance/entities` | List all business and personal entities in the selected team |
| `POST /api/v1/finance/entities` | Create a new entity (provisions isolated cash, GL, native ledger, and payroll books) |
| `PATCH /api/v1/finance/entities/:entityId` | Update entity metadata, tax IDs, VAT registration, or default status |
| `GET /api/v1/finance/tax-engine/countries` | List all 28 supported EU27 + UK country handlers and their export dialects |
| `POST /api/v1/finance/tax-engine/calculate` | Stateless 28-country VAT, CIT, local trade tax, payroll, PIT, dividend, CGT, and sole-trader calculation + identifier validation |
| `POST /api/v1/finance/entities/:entityId/tax-calculate` | Run the entity's country tax suite using its registered jurisdiction and IDs |
| `POST /api/v1/finance/entities/:entityId/tax-export` | Generate the entity's country-specific statutory export file (DATEV EXTF, FEC, SIE4, SAF-T, JPK, FatturaPA, SII, MTD JSON, etc.) |
| `GET /api/v1/finance/compliance/dashboard` | Compliance calendar obligations with day countdowns, national register monitors, and recent register change diffs |
| `GET /api/v1/finance/compliance/catalogue` | Full 28-country (EU27 + UK) statutory export & official national register catalogue |
| `POST /api/v1/finance/compliance/entities/:entityId/obligations/seed` | Generate a calendar year of statutory obligations (with weekend rolling) and register monitor for an entity |
| `POST /api/v1/finance/compliance/obligations` / `PATCH .../:obligationId` | Create custom deadlines or manually / agent-adjust due dates, reminder days, and submission status |
| `PUT /api/v1/finance/compliance/monitors` / `POST .../:monitorId/check` | Configure and run same-day national register checks (live API or manual/agent portal snapshot) and apply diffs |
| `POST /api/v1/finance/entities/:entityId/import-data` / `export-data` | Safe CSV/JSON import (500-row cap, schema validation) and formula-injection-neutralized CSV/JSON/statutory export |
| `POST /api/v1/finance/entities/:entityId/verify-script` | Zero-Docker declarative input→output transformation assertion checker (`assert count/sum/round/abs/min/max`) |
| `POST /api/v1/finance/entities/:entityId/adversarial-review` | Cross-model peer-weight adversarial finance review (`APPROVED` / `NEEDS_CORRECTION` + discrepancy report) |

## Boundaries to remember

- **Selected team is the hard boundary:** Entities, books, and `finance.md` never cross teams inside an organisation.
- **No silent cross-entity mixing:** Always state which entity name, country, and currency a figure belongs to.
- **Human-exported figures in chat:** Ordinary chat runs do not read native Finance books directly; ask the teammate to freeze/download the export or use authorised Finance MCP tools where granted.
