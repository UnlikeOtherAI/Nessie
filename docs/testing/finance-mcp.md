# Finance through MCP and page WebMCP

What a program can do in live Finance, what it proposes to the person, and how
to check both. A program opens an approval request for every step that posts
money, issues or sends a document, moves a settlement or changes numbering. The
person decides in Finance. The rules are in [paired agents](../standards/paired-agents.md#finance).

## Who can use it

- Remote MCP: `POST /mcp`, section `finance`, called through
  `nessie_tool_run_read`, `_write` or `_delete`.
- The credential needs `finance_read`; preparation also needs `finance_write`.
  Each must be requested by name and approved by the person granting access. Some
  calls also need `clients_read`, `mail_read` or `boards_read`: see the
  [tool inventory](#tool-inventory).
- Every call also needs the person's current selected-team
  membership and Finance Access rules, exactly as the Finance screen does.

## Capability classes

| Class | Meaning |
| --- | --- |
| Program | A tool saves it; the person can see and undo it |
| Proposed | A program opens a saved request. The person reviews its terms, and the program can look up the decision and the resulting record. |
| Handoff | Navigation only: `FINANCE_PERSON_REQUIRED` with the current record and page. Nothing is queued; read the record again to see whether it was done. `nessie_finance_operation_list` returns one for any person step when called with `handoff: true`. |
| Unavailable | No tool and no handoff |

`nessie_finance_operation_list` is the live answer: each step carries
`completedBy` (`program` or `person`), the `tool` that runs it and, for a person
step, the `proposalTool` that opens the request. It is built in
`api/src/mcp/tools/finance-overview.ts`. A pending request answers
`FINANCE_PERSON_REQUIRED` with `handoff: approval`, the proposal and the page
where the person reviews it.

### Which business

The overview and the draft tools take `entityId`. Invoice, credit, settlement
and issuer tools name a `ledgerId`, and each business has its own. The cash,
supplier bill, reporting, report and general ledger tools work on the team's
default business only.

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
| `matchGroup` with `mode: match_group` | Program | Cash link. Saves the exact group on an open bank line. |
| `matchGroup` | Proposed | Cash view and link. The person reviews the bank line, the previous group and the proposed group. An empty group removes the match. |
| `supplier`, `createTemplate`, `editTemplate`, `archiveTemplate` | Program | cash create |
| `renameAccount`, `archiveAccount`, `reactivateAccount` | Program | cash create |
| `schedule`, `editSchedule`, `pauseSchedule`, `resumeSchedule`, `skipSchedule`, `stopSchedule` | Program | cash create |
| `preferences` | Program | cash create |
| `account` (opening balance), `entry`, `transfer`, `reverseEntry` | Proposed | The approving person needs cash view and create. |
| `postReceipt` | Proposed | The approving person needs cash view and create. The proposal keeps the reviewed account, date, amount, revision and file digest. |
| `voidReceipt` with `mode: void_draft` | Program | Cash revoke. An unposted receipt only. |
| `voidReceipt` | Proposed | cash view; the person needs cash revoke to approve |
| `postScheduled` | Proposed | The person approves the current schedule revision and due date before posting. |
| `statementImport` | Proposed (permanent bank evidence) | cash link |
| `import` | Handoff. Legacy normalized-row command | Kept for older signed clients. Live Finance uses `statementImport` and retains the original CSV. |
| `statementClose`, `statementReopen`, `statementCorrect` | Proposed (sign-off) | cash link |

Cash proposals open on Accounts, Transactions, the original transaction,
the receipt, the schedule or Bank reconciliation. They retain the amount, date, account, and known evidence for the
person's decision. A transfer records both account entries and the fee together
in the cash book. A reversal adds the exact opposite saved entries. A posted
receipt void keeps its original file and adds the compensation to the cash
book. A draft receipt void changes the receipt status without posting an entry.
`nessie_finance_proposal_get` returns the approved receipt and its saved record
link. The receipt key matches the proposal ID, and reusing the original request key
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
| Issuer configuration, number series | Proposed | `nessie_finance_document_propose` and the issuer page |
| Issuer setup reconcile | Program (read) | `nessie_finance_issuer_get` (`mode` reconcile) |
| Invoice and credit prepare and issue | Proposed | `nessie_finance_document_propose` and the draft, invoice or preparation page |
| Availability, responsibility and retention evidence | Proposed | `nessie_finance_document_propose` and the preparation page |
| Invoice or credit email send | Proposed | `nessie_finance_document_propose` (`document.mail.send`) and the preparation page |
| Settlement, allocation, allocation reversal, refund | Proposed | `nessie_finance_settlement_propose` and Payments received |
| Dispute record and resolve | Proposed | `nessie_finance_settlement_propose` and the invoice page |
| Client grouping of an issued document | Program or Proposed | `nessie_finance_association_save`, or `nessie_finance_settlement_propose` (`association.remap`) and the document page |
| Dry-run review of an invoice, credit, settlement, grouping or email | Program (read) | `nessie_finance_billing_review` |
| Invoice or credit PDF prepare | Program | `nessie_finance_document_pdf_prepare` |
| Invoice or credit PDF download | Program (read) | `nessie_finance_document_get` (`mode` pdf) |
| Books ownership declaration and retirement | Proposed | Apps → Xero → Overview |
| CRM namespace transition | Unavailable (installation operator route) | |
| General ledger setup, chart accounts, journal postings and reversals, period close | Proposed | `nessie_finance_ledger_propose` and General ledger |
| In-house agents (`finance_native_read`, `finance_native_recover`) | Unavailable: handlers exist, no catalogue entry or runtime adapter | |

## Tool inventory

Policy is the person's `finance_*` Access rule. `r` is `finance_read`, `w` is
`finance_write`, `c` is `clients_read`.

`m`, `b` are `mail_read` and `boards_read`.

| Tool (`nessie_finance_…`) | Effect | Scopes | Policy | Expected answer |
| --- | --- | --- | --- | --- |
| `overview` | read | r | each part's view | businesses, balances, invoice ledger id, admitted views, draft permissions, client source |
| `operation_list` | read | r | the record's view for a handoff | every step with its side, tool and page; `page` links one page; `handoff` returns the current record and page |
| `operation_get` | read | r | cash view, the operation recovery rule, or that resource's view | `mode` change (default): whether your `key` committed. `cash_operation`: a team operation's time and typed reference. `native`: the committed native receipt |
| `proposal_get` | read | r | the record's view | a proposal this connection opened, with its receipt once approved and record links where provided |
| `proposal_cancel` | write | r w | the record's view | the cancelled proposal |
| `cash_list` | read | r | cash view | accounts, transactions, receipts, suppliers, reconciliation, schedules, templates, preferences |
| `cash_save` | write | w; r w for `match_group` and `void_draft`; proposals also need r | cash create, edit, link or revoke for the change, cash view for proposals and cash link for bank proposals | `{ key, resultId }`, or a scoped proposal |
| `receipt_get` | read | r | cash view; edit and link add what you may change | `mode` detail (default): receipt, lines, movement, history. `category`: saved category and suggestion. `matches`: match candidates. `file`: receipt or statement original, no public address |
| `receipt_category_suggest` | write | r w | cash view and edit | the configured model's reading or the reason a suggestion is unavailable. A separate `categoriseReceipt` accepts or changes the category. |
| `statement_review` | read | r | cash view | parsed rows and problems; nothing imported |
| `classification_get` | read | r | cash view | categories, tags, split and history |
| `classification_save` | write | w | cash create | receipt of the change to a category or tag, or to a movement's split |
| `payable_get` | read | r | cash view | `mode` bills (default): supplier bills and balances. `entries`: eligible recorded debits for the exact supplier and bill |
| `payable_propose` | write | r w | cash view to propose and the approver's cash create for the effect | retained proposal for a bill, credit, payment, reversal or void |
| `reporting_get` | read | r | cash view | settings and rates, or with `conversion` the converted amount or missing rate |
| `reporting_save` | write | w | cash create | receipt of the change |
| `report_get` | read | r | cash view; the invoice, credit, settlement and forecast views for the schedule and for exports holding receivables | `mode` report (default): period report or today's balances. `download`: a saved export as CSV or JSON. `receivables_schedule`: four-week due schedule |
| `report_export` | write | r w | cash view, create | frozen export id |
| `ledger_get` | read | r | cash view and any required source policies | chart, statements and their CSV or JSON, pinned account activity and journals, matching payments, source or close review, invoice ledger events |
| `ledger_propose` | write | r w | cash view plus source policies where applicable | frozen proposal, human review address, and receipt address after approval |
| `client_get` | read | r c | CRM access | `mode` capability (default): binding and record types. `search`: permitted clients. `resolve`: one current client |
| `draft_list` | read | r | draft view | drafts and draft permissions |
| `draft_get` | read | r; r b for `ticket_file` | draft view, file access | `mode` draft (default), `receipt` of a save by key, `revision`, `evidence_list`, `file` or `ticket_file` bytes up to 10 MiB |
| `draft_write` | write or delete | w c to save, w to delete | draft create, edit or revoke | committed receipt; replay by key |
| `billing_review` | read | r c; r c m for `mail_attempt` | the document's or settlement's view | the facts and review hash a proposal must carry |
| `document_propose` | write | r w c; r w for `issuer.configure` and `series.create` | the record's view to propose; the approver needs the permission for the step | proposal, its state and the review page |
| `settlement_propose` | write | r w; r w c for `settlement.record` and `association.remap` | the record's view to propose; the approver needs the permission for the step | proposal, its state and the review page |
| `association_save` | write | r w c | invoice or credit view and assign | the new grouping; the debtor and amounts stay fixed |
| `document_list` | read | r | invoice or credit view | recorded documents |
| `document_get` | read | r; r c for `pdf` | invoice or credit view; settlement view too for a balance | `mode` document (default), `balance`, `disputes`, `evidence` or the frozen `pdf` |
| `document_pdf_prepare` | write | r w c | invoice or credit view | the frozen PDF's receipt; it neither issues nor sends |
| `preparation_get` | read | r | invoice or credit view, sources | numbered preparations, or one with its evidence state |
| `settlement_get` | read | r | settlement view; invoice and credit view too for capacity | `mode` list (default), `detail` or `capacity` with allocations and refunds |
| `issuer_get` | read | r | issuer view; issuer admin to reconcile | issuer and series, or the outcome of an original setup command |
| `books_get`, `books_propose` | read, write | r; r w | the books rule | the saved Xero mapping; a saved ownership request |

## Recovery and release

- A `postScheduled` command opens an approval under its `key`: the answer carries
  the exact amounts, accounts and due date, and the schedule page where the
  person approves or declines (`?proposal=<id>`). Approval records the entry only
  if the schedule, revision, amounts and the connection's grant are unchanged.
  Read the decision with `nessie_finance_proposal_get` or repeat the original command and key.
  A completed proposal carries the recorded entry ID and a separate change key
  for `nessie_finance_operation_get`. From the schedule, open the recorded transaction to review it.
- Cash, label, split and reporting changes are idempotent by `key`. After a lost
  answer, call `nessie_finance_operation_get`, or repeat the same command with the
  same key. Draft saves are read back with `nessie_finance_draft_get` and
  `receiptKey`; native operations with `nessie_finance_operation_get` (`mode`
  native).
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
  check original keys using `mode` change.
- Each answer is first written to the audit chain as `finance.paired.read` or
  `finance.paired.saved`: credential, tool and SHA-256 of the arguments and the
  answer, never the content. A read that cannot be recorded returns
  `FINANCE_EVIDENCE_UNAVAILABLE`.
- After that write, the resources and sources the answer used and the live
  credential, scopes, team and person are checked again. A read that no longer
  passes returns the refusal; a saved change returns `FINANCE_RECEIPT_WITHHELD`.

## Page WebMCP

Live Finance pages register one Finance browser tool, `finance_page_help`
(`admin/src/facades/finance-help/model.ts`): it reads Nessie's written help for
the page and returns no records. On `/finance` and `/finance/live/…` the shared
page tools see only the localized Finance title, the route template, the help and
the section links of the Finance navigation (`isPrivateFinanceSiteAgentRoute`,
[the pilot guide](site-agent-pilot.md)). Records, amounts, forms and commands stay
on the person's screen, so a browser agent can navigate between sections, read
the help and nothing else.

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
- `postReceipt` proposal, completion on the person's route, readback;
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
