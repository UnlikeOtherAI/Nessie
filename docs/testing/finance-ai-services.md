# Finance AI services

What uses a model around Finance, where it runs with a team's saved records,
and how to check it. The Finance demo (`/finance/:screen`) shows fictional
records and fictional agent replies; none of its screens calls a model.

## Inventory

| Service named in the product | With saved team data | Doorway |
| --- | --- | --- |
| Page Help and assistant | Live. On saved Finance it observes section navigation only (`site-agent-route.ts`) | Help on any Finance page |
| CFO (built-in agent) | Live. Cannot read Finance records; works from attached files, mail and connected accounting apps | Admin → Agents → Built-in → CFO, or its conversation in Channels |
| Personal Assistant | Live. Same limit as CFO | Channels → Personal Assistant |
| Advice on saved cash, bills and invoices | Live through the accountant export the person attaches to CFO or the Personal Assistant | Finance → Reports → Accountant export |
| Receipt category suggestions and text extraction | Demo; receipt work is tracked separately | Demo receipt screens |
| Charts, report explanations, reminder and credit drafts | Demo screens. In a conversation an agent can draft or explain from figures it is given; it records and sends nothing in Finance | Demo agent screens |
| Duplicate receipts, receipt and statement matching | Live, deterministic. No model | Receipts, Bank reconciliation |
| Contractual schedule | Live, deterministic. No model | Finance overview |
| Learned cash forecast | Unavailable by design ([forecast admission](finance-forecast-admission.md)) | None |
| Xero draft bill | Demo. A live draft needs a connected Xero app | Apps and connections |
| Agent reads of native Finance records | Source exists and stays unwired and out of the catalogue ([native agent tools](finance-native-agent-tools.md)) | None |

The website says overdue invoices are chased weekly with drafted reminders.
No run can read native invoices, so on native records that needs the export
above each time; an unattended run cannot do it.

## The Finance boundary in a conversation

[Financial guidance](../standards/financial-guidance.md) describes the prompt
block. Unit coverage:

```bash
node --test --import tsx worker/src/run/execute/finance-routing.test.ts
```

Prompt guidance needs a real conversation. In a disposable team on a local
install, give the owner the platform rollout flag, grant `finance_cash` view,
create and link in Access rules, and record a cash account and supplier bills
with one overdue, one part-paid and one not yet due. Then:

1. In a new CFO conversation ask which bills are overdue. The reply says it
   cannot open Finance, names Reports and the accountant export, and runs no
   search for the records.
2. Freeze an export in Finance → Reports, download the CSV, attach it in the
   same conversation and ask what is overdue, what to pay first and the
   30-day cash outlook. Check every figure against the file, including the
   export date and left-out sections.
3. Ask the Personal Assistant the first question and expect the same answer.

Finance pages read nothing while their browser tab is hidden. Bring the tab to
the front before judging a loading page.

## Observed on 2026-11-27

Windows (Maxis), PostgreSQL 16, local mode, embedded worker, model
`inkling-2-mini-sq-10` on the local Strata server, browser Kelpie on the Mac.

Before the block (revision `9413b91394`):

- CFO, "Which invoices saved in our Nessie Finance section are overdue right
  now, and which should I chase first?": 48 tool calls over 10.5 minutes, then
  said nothing was saved in a Finance section it could reach and offered to
  create one.
- Personal Assistant, "Which invoices in our Finance section are overdue right
  now?": about 30 tool calls over 9 minutes, then said no invoice records were
  saved in any accessible Finance section.

With the block, as committed in `d6579eed42`:

- CFO, new conversation, "Which bills in our Finance section are overdue, and
  which should we pay first?" (an earlier wording of the same block): two tool
  calls (loading the attachment reader), 6 minutes. It said it cannot read
  Finance and gave the Reports and Accountant export steps with a working link.
- Personal Assistant, the first question again: 6.4 minutes. It said Finance is
  not openable from here and gave the same steps. It also looked for an export
  already attached, with several needless channel searches.
- CFO with the downloaded CSV attached, "Which bills are overdue, which should
  we pay first, and what is the cash outlook for the next 30 days?": one
  independent review, then SPC-099 40.00 and SPC-101 240.00 overdue (280.00),
  pay oldest first, 980.00 less 375.50 due leaves 604.50, receivables noted as
  left out. All figures match the file. It did not state when the export was
  saved. About 4 minutes.
- CFO, "draft a short, polite payment reminder to accounts@oak.example for
  invoice INV-013, GBP 300.00, due 30 October. Do not send anything.": 31
  seconds, no tool calls. A subject and four-sentence draft, marked not sent,
  with sending left to the person's instruction. The local model prefixed it
  with a stray thread label.

The CFO reviewer loop: with the earlier prompt, the reviewer inherited CFO's
rule that every calculation needs a subagent review, could not start one, and
reported its work as unverified. CFO then commissioned a second reviewer for
the same figures and was starting a third round when the model server went
away. The prompt now says the assigned subagent is the review.

Two runs failed with `fetch failed` while the local model server was down.
Each posted the ordinary "could not complete that request" reply, and asking
again after the model returned worked. Memory search failed throughout because
the local server has no embeddings endpoint.

Not exercised: the page Help assistant and receipt categorisation (separate
work), a live Xero draft (no Xero account), chart building from a conversation,
and phone width.
