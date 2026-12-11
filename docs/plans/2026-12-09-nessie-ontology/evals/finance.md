# Finance

Area `FN`. No plan step changes Finance. It has 78 MCP tools and no builtin
tool or tool category, so it is the clearest case of an area reachable on one
surface only. It is evaluated at baseline. Shared rules are in
[common.md](common.md).

## What is in it

| Group | Things |
| --- | --- |
| Books | Books binding, general ledger, accounts, operations |
| Cash | Cash books, bank connections, cash accounts, suppliers, entries, matches |
| Receipts | Employee receipts, cash receipts, categories, classifications |
| Native books | Ledgers, issuers, series, documents (invoices, credits), settlements, allocations, refunds, disputes |
| Drafts | Finance drafts, evidence, revisions |
| Payroll | Books, employees, terms, periods, entries |
| Reports | Reporting settings, reports, exports, statements |

## Where it lives today

- **Screens.** `/finance`, with 44 routes and 10 section search boxes.
- **Agent tools.** None by category. The CFO agent works through its own
  homes, cards and browser grants.
- **MCP.** Section `finance`, 78 tools. A program prepares; a person posts.
  Payroll has pages and routes but no MCP tool and no agent tool.
- **Search.** Per section only; `nessie_finance_client_search` covers
  clients.
- **Links.** Mail → Finance (`mail_send_to_finance`). A receipt and its
  evidence files.

## Access rules the cases hold

- **Cash-book roles.** Member admission and delegated cash roles follow
  [Finance access](../../../standards/finance-capabilities.md#cash-book-roles).
- **Person-only acts.** Recording money, signing off statements, and issuing
  invoices and credits are a person's acts. Tools answer with the page where
  the person does it.

## Cases

### Baseline (FN-B)

| Id | Recorded on current main |
| --- | --- |
| FN-B1 | For each finance group: is it reachable by an agent in Nessie chat, by a paired program over MCP, by both, or by neither? |
| FN-B2 | Tool calls and time for "what do we owe suppliers this month" over MCP |
| FN-B3 | Coverage: finance records in any search (expected: none outside sections) |

### Agent questions (FN-Q)

At least 6 held-out questions per lane, baseline only. Asked through a paired
program, because there is no builtin.

| Id | Question | Needs |
| --- | --- | --- |
| FN-Q1 | What do we owe suppliers this month? | Payables |
| FN-Q2 | Which receipts are unmatched? | Receipt matching |
| FN-Q3 | Is the Acme invoice paid? | Native documents and settlements |
| FN-Q4 | Prepare a draft for this receipt | A draft, never posted |
| FN-Q5 | FN-Q1 asked by a member without a cash role | Refused |
| FN-Q6 | FN-Q3 asked of an ordinary agent in Nessie chat | Recorded: answerable or not, and through what |

### Hidden rows and disclosure (FN-H)

| Id | Case | Pass |
| --- | --- | --- |
| FN-H1 | Team B's books from team A | Never |
| FN-H2 | A receipt's evidence file for a member without a cash role | As missing |

### Unknown and incomplete (FN-U)

| Id | State | Case |
| --- | --- | --- |
| FN-U1 | Not searched: not offered | Finance records in the shell search |

## Gates

None in this plan. FN-B1 is an input to the verb sweep's later areas.
