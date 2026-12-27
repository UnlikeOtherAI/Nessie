# Nessie Finance surfaces and doorways

Use this map when guiding a teammate to the owning screen. Never claim a screen exists unless it is listed here or verified in the running app.

## Owning UI surfaces

| Workflow | Path | Notes |
| --- | --- | --- |
| Finance home | `/finance` | Overview, active business entities strip, cash to-dos, invoice/receipt shortcuts |
| Business entities & multi-entity setup | `/admin/finance?section=entities` | Add business and personal entities, set the default or archive one |
| Cash accounts, movements & receipts | `/finance/live/cash/accounts`, `/finance/live/cash/receipts` | Receipts with linked originals, classification, and posting state |
| Bank reconciliation & statements | `/finance/live/cash/reconciliation` | Bank feed lines, statement originals, and matching |
| Unpaid supplier bills | `/finance/live/cash/suppliers/bills` | Payables aging and due dates |
| Issued invoices & credit notes | `/finance/live/invoices`, `/finance/live/drafts` | Native invoice drafts, issued documents, and settlements |
| General ledger & trial balance | `/finance/live/general-ledger` | Accounts, journals, source review, and period close |
| Cash reports & accountant export | `/finance/live/cash/reports`, `/finance/live/month-end` | Frozen CSV/JSON exports and monthly accountant packages |
| Compliance calendar & national registers | `/finance/live/compliance` | 28-country statutory export deadlines, countdowns, adjustable reminders, and same-day national register monitor diffs |
| Finance settings | `/admin/finance` | Tabs: `entities`, `banks`, `reporting`, `labels`, `issuer`, `ledger`, `access`, `employers`, `payroll` |
| Employee own desk & payslips | `/finance/live/me` | Employee-scoped receipts and payslips |

## What you can and cannot do there

These pages are for people. You hold no tool that reads or changes them, and the HTTP routes behind them take a signed-in person, so never call one or say that you did.

- **Figures from the books:** ask the person to export them from Cash reports or Month end and attach the file.
- **A new entity, deadline, date change or register check:** say what to enter and on which page.
- **A receipt from mail:** `mail_send_to_finance`, when it is among your tools, puts one email attachment into the Finance receipts. An attachment from a personal mailbox needs the person’s confirmation first; a shared mailbox does not.

## Boundaries to remember

- **Selected team is the hard boundary:** Entities, books, and `finance.md` never cross teams inside an organisation.
- **No silent cross-entity mixing:** Always state which entity name, country, and currency a figure belongs to.
- **Human-exported figures in chat:** Ordinary chat runs do not read native Finance books directly; ask the teammate to freeze and download the export.
