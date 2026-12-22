# Finance journey with PostgreSQL and FileService

Use a dedicated migrated loopback database named `clients_finance_journey` or
`clients_finance_journey_<run>`. Start both commands from the same worktree with
the same dedicated API and admin ports. The companion starts the real Finance
and ticket route handlers. It issues a short-lived synthetic session through the
normal signed session and UOA admission path. The CRM adapter reads synthetic
records. Draft reads and writes use PostgreSQL, and originals use the ordinary
FileService with a new filesystem directory per run. In Finance settings, open
Access to inspect the employee’s cash and payroll role assignments as the fixture team administrator.
The loopback companion supplies a signed UOA roster for that team. The fixture records the current terms version for both synthetic users in
the disposable database. The terms, business and compliance pages use their
ordinary API handlers. The employee session can open its own desk and receives a refusal on staff payroll routes.

Run `node admin/e2e/finance-journey/payroll-people-import.mjs` with the companion’s admin port in `NESSIE_ADMIN_PORT`. The check imports a new pay number linked to an active team member, verifies the declared payslip name and selected subject, then reopens the receipt from Past imports and undoes it.

On Maxis, the reserved journey ports are 56440 and 56441. Set these
environment variables in both shells and build the workspace prerequisites
before starting the companion.

```powershell
$env:DATABASE_URL = 'postgresql://finance_test@127.0.0.1:56429/clients_finance_journey_20261126'
$env:NESSIE_API_PORT = '56440'
$env:NESSIE_ADMIN_PORT = '56441'
$env:TZ = 'UTC'
pnpm --filter @nessie/api exec prisma migrate deploy --schema prisma/schema.prisma
pnpm --filter @nessie/api prisma:generate
pnpm exec turbo run build --filter='@nessie/api^...' --filter='@nessie/admin^...' --concurrency=1
```

Then run `pnpm --filter @nessie/api dev:finance-journey` in one terminal and
`pnpm --filter @nessie/admin exec vite --host 127.0.0.1 --strictPort` in the
other. The `FINANCE_JOURNEY_READY` line contains the launch URL and retained draft
path. The admin Vite proxy keeps requests same-origin. Use its port for both the
UI and API paths in the browser.

For dictator, reserve a free loopback port and pass it as
`FINANCE_JOURNEY_BROWSER_PORT` when starting the API companion. For example, use
`56442` and run
`ssh -N -R 127.0.0.1:56442:127.0.0.1:56441 dictator@dictator.local` from Maxis.
Open the reported `browserUrl` in an isolated Kelpie partition on dictator. The
fixture uses only synthetic data. Keep its database and `.artifacts/finance-journey` originals for
any failure investigation.

## Page assistant with a local model

Set `FINANCE_JOURNEY_MODEL_ORIGIN=http://127.0.0.1:18080` in the API shell to
add the page assistant. The companion reads the loaded model from `/health` and
registers the production pilot, frame and chat routes with the production
decision client. Sign-in, team admission and Ledger billing are stand-ins.
`FINANCE_JOURNEY_READY` then names the model and a turn log,
`assistant-turns.jsonl`, in the run directory: the context and functions each
turn gave the model, and what it called. The log holds the run's synthetic
data only. Leave the variable unset to check Help when the assistant cannot
connect. `FINANCE_JOURNEY_LANGUAGE` sets the signed-in person's interface
language, for example `cs`. What the pages and the assistant should say is in
[Finance page help](finance-page-help.md).

## Verify the browser flow

At desktop and phone widths, open **Finance → Receipts** and add a synthetic
receipt for 10.05 GBP. Open **Line items** and start a line. Save or discard
the line changes before **Record expense** or **Find an existing expense**
becomes available. Set **Standard VAT**, choose **Including VAT**, and enter
a unit price of 10.05 and rate of 20%. Open the original file while editing,
download it, and close the viewer. Save, reload, and check the 10.05 GBP
line total and 1.68 GBP VAT.

At desktop and phone widths, open Invoice drafts from Finance, resume Harbour
Studio Ltd, and confirm the current Clients record resolves to Harbour Studio.
Open Linked evidence to preview and download `work-acceptance.txt`. Search for
Harbour Studio design notes in the ticket picker, preview `design-notes.txt`
and link it. Remove that additional link. Edit the payment terms, wait for save,
and reload to confirm the saved terms. The draft continues to show the saved
bill-to name alongside the current
CRM name.

The supplementary local Chromium run performs both checks without installing
a mock browser API or intercepting any Finance response. Start the two servers
above, then run `pnpm --filter @nessie/admin test:e2e:finance-journey`. On Maxis,
set `CHROMIUM_PATH` to the local Chrome or Edge executable if Playwright Chromium
is unavailable. Use a fresh fixture run to start with untouched terms.

For a read-only desktop and phone keyboard pass, run
`node admin/e2e/finance-journey/assistive-controls.mjs` with the same ports and
browser executable. It checks forward and reverse tab navigation from the receipt file input
and cancels the upload. In Reports it opens Filters, applies a reporting period,
and checks focus and the assistant query parameter. It checks the Freeze export
action, opens Month end, changes the native month field with the keyboard and
checks that the monthly ZIP download is reachable. The runner blocks and reports any Finance write attempt.

## Employee and payroll checks

Open `/api/finance-journey/employee` on the same browser origin in a second,
isolated Kelpie partition. The synthetic employee belongs to the same
team as the operator and has no bookkeeping or payroll management grants.
Open **Finance → My pay and expenses**. Submit a synthetic receipt and record its
description. In the operator partition, open **Finance → Receipts → Receipts
to check**, return that receipt with a reason, and check that the employee
can read the reason and resubmit. The signed browser regression edits the returned description, reloads
the employee page and resends the correction. On both accounts, check the new description and open
**Previous submissions** to compare the original description and return reason. Accept the edited submission as the
operator and check the latest state in both partitions.

Open **Payslips** in the employee partition. The companion seeds an issued
October payslip for that employee so the tab is present. The initial screen
requires identity verification before it shows any period or amount. After
verifying, select a pay period to see **Pay received**, employer, pay number,
dates and the lines. The download uses the pay-period dates in its filename.
The fixture does not contact external UOA. To exercise the real verification
route with a synthetic sign-in service, start a fresh isolated companion with
`FINANCE_JOURNEY_SYNTHETIC_VERIFICATION=1` and `NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_MAX=8`.
The two browser sessions make six challenge requests for the same employee,
which exceeds the default account limit of five. The IP counter persists across
fixture restarts. If reusing the test database for repeated runs, allow the IP
window to expire or set `NESSIE_RATE_LIMIT_STEP_UP_IP_MAX=24` on that companion. Run
`node admin/e2e/finance-journey/payslip-verification.mjs` from the repository root
with the same `DATABASE_URL` and `NESSIE_ADMIN_PORT`. Use only the dedicated
fixture database. The journey covers wrong codes, the optional authenticator,
two distinct employee sessions, document and download readback, audit entries,
expiry and a verified operator's refused cross-subject access. It captures the
verified synthetic document at desktop and phone widths.

The operator can inspect the issued run through **Finance → Payroll → Pay
runs**. Open a worker's entry and choose **See the payslip**. An authorised
operator can read another person's issued slip within their payroll remit.
When the operator opens their own slip, **Open my payslip** takes them to the
same identity check used by **My pay and expenses**.

## Prepare, deliver and allocate

The seeded UK issuer has an invoice series prefixed `J/` and a credit-note
series prefixed `C/`. The retained draft has 100 GBP net, 20 GBP VAT and 120 GBP
gross. Use today's UTC date for the completed domestic business service, tax
point, issue and planned availability. Use ordinary standard VAT, an agreed due
date, a recorded electronic-document agreement, no discount and no earlier
invoice or payment. Use the last day of the issue month for the VAT period end,
and 31 December for the accounting period end.

Review the retained draft and prepare the numbered document. Open its protected
PDF, then send to `recipient@finance.fixture.invalid` from the seeded
`accounts@finance.fixture.invalid` team mailbox. The SMTP adapter connects only
to the companion's loopback sink. The sink saves the accepted MIME as an EML
original in the run directory. Check the document's retained delivery outcome
and finalize with the available evidence.

Record 35 GBP as a received payment with a manual observation and allocate it
to the invoice. Prepare a credit note against the original invoice for 10 GBP
net and 2 GBP VAT. Finalize it with admissible evidence, then allocate its
12 GBP to the invoice. Inspect the resulting 73 GBP outstanding and the
separate payment and credit records.

## Independent ticket evidence

In the companion's interactive terminal, paste a single JSON line matching
`FinanceNativeLegalStatementSchema` after preparing a document. Use the
prepared document's exact target, PDF artifact identity and hash, and the
synthetic external observation. The companion writes the submitted statement as
a JSON original, creates its ticket, and attaches it through the ordinary
ticket writer. `FINANCE_JOURNEY_EVIDENCE` reports the ticket ID, attachment ID and
SHA-256. Select that ticket and original in the Finance evidence form and
complete the actual product action through the browser. When supplying lines
over a private pipe, pass `--evidence-stdin` to the companion.

The signed employee receipt journey checks that acceptance reduces the reviewer’s pending count and links to the resulting cash receipt after reload. It also checks that an employee cannot read the team review count or follow that bookkeeping link from their submission.
