# Finance through MCP and page WebMCP

What a program can do in live Finance, what it hands to the person, and how to
check both. The rules are in [paired agents](../standards/paired-agents.md#finance).

## Who can use it

- Remote MCP: `POST /mcp`, section `finance`, called through
  `nessie_tool_run_read`, `_write` or `_delete`.
- The credential needs `finance_read`; preparation also needs `finance_write`.
  Each must be requested by name and approved by the person granting access. Client tools and `nessie_finance_draft_write` also need
  `clients_read`.
- Every call also needs the person's current selected-team
  membership and Finance Access rules, exactly as the Finance screen does.

## Capability classes

| Class | Meaning |
| --- | --- |
| Program | A tool saves it; the person can see and undo it |
| Proposed | A program opens a saved request. The person reviews its terms, and the program can look up the decision and the resulting record. |
| Handoff | Navigation only: `FINANCE_PERSON_REQUIRED` with the current record and page. Nothing is queued; read the record again to see whether it was done |
| Unavailable | No tool and no handoff |

### Optional Xero books ownership

Use `nessie_finance_books_get` for a selected team's saved Books mapping. Use
`nessie_finance_books_propose` to request a declaration or retirement at that
mapping version. The decision lives in Apps → Xero → Overview. The signing person
confirms the current provider identity. Recover the correlated outcome with
`nessie_finance_proposal_get`. See [Books ownership](finance-books.md) for
permission, provider and test boundaries.

## Cash commands: preparation and postings

The boundary is `FINANCE_CASH_COMMAND_BOUNDARIES` in
`packages/schemas/src/finance-intents.ts`; a new command fails typecheck until it
chooses a side. `saveFinanceCash` refuses a paired actor's posting itself.

| Command (`nessie_finance_cash_save`) | Class | Policy action |
| --- | --- | --- |
| `receipt`, `editReceipt`, `setReceiptLines` | Program | cash view and edit |
| `categoriseReceipt` | Program | cash view and edit, plus create on a posted expense. The request names the exact linked entry and receipt revision. |
| `matchReceipt`, `detachReceipt` | Program | cash view and link |
| `match` | Program | cash link |
| `matchGroup` | Proposed | Cash view and link. The person reviews the bank line, the previous group and the proposed group. An empty group removes the match. |
| `supplier`, `createTemplate`, `editTemplate`, `archiveTemplate` | Program | cash create |
| `renameAccount`, `archiveAccount`, `reactivateAccount` | Program | cash create |
| `schedule`, `editSchedule`, `pauseSchedule`, `resumeSchedule`, `skipSchedule`, `stopSchedule` | Program | cash create |
| `preferences` | Program | cash create |
| `account` (opening balance), `entry`, `transfer`, `reverseEntry` | Proposed | The approving person needs cash view and create. |
| `postReceipt` | Proposed | The approving person needs cash view and create. The proposal keeps the reviewed account, date, amount, revision and file digest. |
| `voidReceipt` | Proposed | cash view; the person needs cash revoke to approve |
| `postScheduled` | Proposed | The person approves the current schedule revision and due date before posting. |
| `statementImport` | Proposed (permanent bank evidence) | cash link |
| `import` | Legacy normalized-row command | Kept for older signed clients. Live Finance uses `statementImport` and retains the original CSV. |
| `statementClose`, `statementReopen`, `statementCorrect` | Proposed (sign-off) | cash link |

Cash proposals open on Accounts, Transactions, the original transaction,
the receipt, the schedule or Bank reconciliation. They retain the amount, date, account, and known evidence for the
person's decision. A transfer records both account entries and the fee together
in the cash book. A reversal adds the exact opposite saved entries. A posted
receipt void keeps its original file and adds the compensation to the cash
book. A draft receipt void changes the receipt status without posting an entry.
`proposal_get` returns the approved receipt and its saved record link. The
receipt key matches the proposal ID, and reusing the original request key
returns the same proposal. Use `postReceipt` with the receipt revision to
propose a posting backed by a receipt. A `matchGroup` proposal returns the
bank-line URL and its exact current and requested transactions. Approval
records the match or unlink and its history without creating a cash entry.
Use the proposal ID to recover the committed line after approval.

## Other changes

| Operation | Class | Tool or page |
| --- | --- | --- |
| Category or tag create, rename, archive, restore | Program | `nessie_finance_classification_save` |
| Movement split and tags | Program | `nessie_finance_classification_save` |
| Reporting settings, exchange rate | Program | `nessie_finance_reporting_save` |
| Report export | Program | `nessie_finance_report_export` |
| Invoice draft save, delete | Program | `nessie_finance_draft_write` (`action` save or delete) |
| Client create and change | Program, with `clients_write` | the Clients CRM record tools |
| Supplier bill, credit, payment, payment reversal, credit reversal or void | Proposed | `nessie_finance_payable_propose` and the supplier or bill page |
| Issuer configuration, number series, reconcile | Handoff | issuer page |
| Invoice and credit prepare, evidence, retention, issue | Handoff | draft, preparation or document page |
| Settlement, refund, allocation, reversal, association | Handoff | settlement pages |
| Dispute record and resolve | Handoff | invoice page |
| Invoice or credit PDF prepare and download | Handoff | preparation or document page |
| Invoice or credit email send and record | Handoff | preparation page |
| Books ownership declaration and retirement | Proposed | Apps → Xero → Overview |
| CRM namespace transition | Unavailable (installation operator route) | |
| General ledger setup, chart accounts, journal postings and reversals, period close | Proposed | `nessie_finance_ledger_propose` and General ledger |
| In-house agents (`finance_native_read`, `finance_native_recover`) | Unavailable: handlers exist, no catalogue entry or runtime adapter | |

## Tool inventory

Policy is the person's `finance_*` Access rule. `r` is `finance_read`, `w` is
`finance_write`, `c` is `clients_read`.

| Tool (`nessie_finance_…`) | Effect | Scopes | Policy | Expected answer |
| --- | --- | --- | --- | --- |
| `overview` | read | r | each part's view | balances, invoice ledger id, admitted views, draft permissions, client source |
| `operation_list` | read | r | | every operation with its class, tool and page |
| `handoff_get` | read | r | the record's view | handoff with the current record |
| `cash_list` | read | r | cash view | accounts, transactions, receipts, suppliers, reconciliation, schedules, templates, preferences |
| `cash_save` | write | w for preparation, r w for proposals | cash create or link for preparation, cash view for proposals and cash link for bank proposals | `{ key, resultId }`, a scoped proposal, or a link for the person |
| `proposal_get` | read | r | the record's view | a proposal this connection opened, with its receipt once approved and record links where provided |
| `proposal_cancel` | write | r w | the record's view | the cancelled proposal |
| `change_get` | read | r | cash view | whether your `key` committed |
| `cash_operation_get` | read | r | selected team's Finance operation recovery rule and current source view | exact operation's recorded time and typed record reference |
| `receipt_get` | read | r | cash view | receipt, lines, movement, history |
| `receipt_category_get` | read | r | cash view | saved category and current suggestion for the receipt |
| `receipt_category_suggest` | write | r w | cash view and edit | the configured model's reading or the reason a suggestion is unavailable. A separate `categoriseReceipt` accepts or changes the category. |
| `receipt_match_list` | read | r w | cash view, link | match candidates |
| `statement_review` | read | r w | cash view, link | parsed rows and problems; nothing imported |
| `receipt_get` (`mode` file) | read | r | cash view | receipt or statement original; no public address |
| `classification_get` | read | r | cash view | categories, tags, split and history |
| `label_save` | write | w | cash create | receipt of the change |
| `classification_save` | write | w | cash create | receipt of the change |
| `payable_get` | read | r | cash view | supplier bills and balances |
| `payable_propose` | write | r + w | cash view to propose and the approver's cash create for the effect | retained proposal for a bill, credit, payment, reversal or void |
| `payable_entries_list` | read | r | cash view | eligible recorded debits for the exact supplier and bill |
| `reporting_get` | read | r | cash view | settings and rates |
| `reporting_save` | write | w | cash create | receipt of the change |
| `conversion_preview` | read | r | cash view | converted amount or missing rate |
| `report_get` | read | r | cash view | period report or today's balances |
| `report_export` | write | r w | cash view, create | frozen export id |
| `report_download` | read | r w | cash view, create | CSV or JSON |
| `ledger_get` | read | r | cash view and any required source policies | chart, statements, pinned account activity and journals, matching payments, source or close review |
| `ledger_statement_download` | read | r | cash view | the CSV or JSON from Accounting statements for the selected book, period and journal sequence |
| `ledger_propose` | write | r w | cash view plus source policies where applicable | frozen proposal, human review address, and receipt address after approval |
| `client_capability_get` | read | r c | CRM access | binding and record types |
| `client_search` | read | r c | CRM access | permitted clients |
| `client_get` | read | r c | CRM access | one current client |
| `draft_list` | read | r | draft view | drafts and draft permissions |
| `draft_get` | read | r | draft view | draft, or the receipt of a save by key |
| `draft_save` | write | w c | draft create or edit | committed receipt; replay by key |
| `draft_delete` | delete | w | draft revoke | committed receipt |
| `draft_evidence_list` | read | r | draft view, file access | linkable files |
| `draft_file_get` | read | r | draft view, file access | file bytes up to 10 MiB |
| `document_list`, `document_get` | read | r | invoice or credit view | recorded documents |
| `invoice_balance_get` | read | r | invoice, credit, settlement view | outstanding and allocations |
| `dispute_list` | read | r | invoice view | dispute history |
| `ledger_event_list` | read | r | issuer, invoice, credit, settlement view | ledger events |
| `schedule_get` | read | r | the above and forecast view | four-week due schedule |
| `preparation_list`, `preparation_get` | read | r | invoice or credit view, sources | numbered preparations |
| `legal_evidence_list` | read | r | invoice or credit view, files | recorded evidence |
| `settlement_list`, `settlement_get` | read | r | settlement view | recorded settlements |
| `allocation_capacity_get` | read | r | invoice, credit, settlement view | capacity, allocations, refunds |
| `issuer_get` | read | r | issuer view | issuer and series |
| `operation_get` | read | r | that resource's view | committed native receipt or none |

## Recovery and release

- A `postScheduled` command opens an approval under its `key`: the answer carries
  the exact amounts, accounts and due date, and the schedule page where the
  person approves or declines (`?proposal=<id>`). Approval records the entry only
  if the schedule, revision, amounts and the connection's grant are unchanged.
  Read the decision with `proposal_get` or repeat the original command and key.
  A completed proposal carries the recorded entry ID and a separate change key
  for `change_get`. From the schedule, open the recorded transaction to review it.
- Cash, label, split and reporting changes are idempotent by `key`. After a lost
  answer, call `change_get`, or repeat the same command with the same key. Draft
  saves are read back with `draft_get` and `receiptKey`; native operations with
  `operation_get`.
- Cash and supplier bill recovery uses the selected team and the signed-in
  person's own operation key. A separately paired connection for that same
  person needs its own live Finance read permission. A frozen export receipt
  also requires current access to any saved receivables. An absent result
  leaves the outcome unknown. Keep the original key.
- To let a successor check a key, add a selected-team **Finance operation
  recovery → View** rule in **Access rules**. The successor also needs **Team
  cash book → View**, access to any protected report sources, and a live
  `finance_read` permission for a paired program. In Finance, open
  **Transactions → Look up a Finance operation**. For a program, call
  `nessie_finance_operation_get` (`mode` cash_operation) with the exact original key. It returns
  the recorded time and a typed reference, without commands, documents,
  original files or contents. For legacy cash keys with no typed target, an
  ambiguous key, a different team or denied access, it gives the same
  unavailable result. The writer or their own paired connection can still
  check original keys using `change_get`.
- Each answer is first written to the audit chain as `finance.paired.read` or
  `finance.paired.saved`: credential, tool and SHA-256 of the arguments and the
  answer, never the content. A read that cannot be recorded returns
  `FINANCE_EVIDENCE_UNAVAILABLE`.
- After that write, the resources and sources the answer used and the live
  credential, scopes, team and person are checked again. A read that no longer
  passes returns the refusal; a saved change returns `FINANCE_RECEIPT_WITHHELD`.

## Page WebMCP

Live Finance pages register no Finance-specific browser tools. On `/finance` and
`/finance/live/…` the shared page tools see only the localized Finance title,
the route template and the section links of the Finance navigation
(`isPrivateFinanceSiteAgentRoute`, [the pilot guide](site-agent-pilot.md)).
Records, amounts, forms and commands stay on the person's screen, so a browser
agent can navigate between sections and nothing else. The Finance demo
(`/finance/:screen`) holds fictional records and uses the ordinary page tools.

## Verification

Use an exclusive loopback database named `clients_finance_journey_<run>` with the
current migrations, `TZ=UTC` and the hosted test encryption ring.

```powershell
pnpm exec turbo run test:finance-mcp --filter=@nessie/schemas --filter=@nessie/api --filter=@nessie/admin --concurrency=1
```

`api/test/mcp-finance-db.test.ts` starts `openFinanceMcpFixture()` and drives
`/mcp` with the official MCP SDK client over loopback HTTP. The fixture uses the
production authentication hook, MCP endpoint, Finance routes and credential
writer against PostgreSQL; the CRM and UnlikeOtherAI answers are synthetic, and
invoices, the credit, the settlement and the allocation are seeded records.
Covered operations:

- discovery and schemas, overview, operation list;
- receipt capture, replay, conflict, duplicate, original, lines;
- category, template, schedule, pause, exchange rate, conversion;
- `postReceipt` handoff, completion on the person's route, readback;
- split, statement review, import and close proposals approved by the person,
  changed review, retry, decline, cancel, match and grouped match, statement file;
- report, export, download; person's supplier bill, readback and payment handoff;
- client binding, search, read; draft save, replay, receipt, preview, evidence,
  file, prepare handoff, delete;
- every native read tool and a settlement handoff;
- missing scopes, sibling team, route refusal for the token, policy deny,
  ordinary team-member access, service-level person refusals, evidence rows, access ended
  while an answer is held, revoked and unknown tokens.

`pnpm --filter @nessie/api dev:finance-mcp` (with `NESSIE_API_PORT`) runs the same
companion for a separate client. It writes the tokens to an owner-only file under
`.artifacts/finance-mcp/` and prints only that file's path.

Run `pnpm exec turbo run test:finance-schedule-approval --filter=@nessie/api`
with a dedicated migrated `clients_finance_journey` database. The SDK and signed
routes verify grant checks, stale revisions, refusal and withdrawal, and recovery
after a dropped approval response and API restart. The entry advances the schedule once,
reduces the live balance, and preserves the older JSON and CSV export bytes.

It proves no live DeepCRM, UnlikeOtherAI, mail or hosted deployment, and no
third-party MCP client's sign-in flow.
