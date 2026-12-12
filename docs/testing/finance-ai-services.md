# Finance AI services

What uses a model around Finance, where it runs with a team's saved records,
and how to check it. The Finance demo (`/finance/:screen`) shows fictional
records and fictional agent replies; none of its screens calls a model.

## Inventory

| Service named in the product | With saved team data | Doorway |
| --- | --- | --- |
| Page Help and assistant | Page Help explains the current screen. When enabled, the page assistant can use that guide and its navigation context. Balances, identifiers, row values and original bytes remain in Finance. | **Help** on a Finance page |
| CFO and Personal Assistant | Give advice from figures you share, an attachment the agent can read, or a separately authorized accounting connector. Native Finance records need an export for chat. | **Channels** → your conversation with the CFO or Personal Assistant |
| Advice on saved cash, bills and invoices | An authorized person freezes and downloads the accountant export, then chooses which conversation to attach it to. The CSV describes its date and coverage. | **Finance** → **Reports** → **Accountant export** |
| Receipt category suggestions and text extraction | **Read receipt details** reads a selected original into editable fields before saving. A person chooses **Suggest category** under current cash access. A text-only model receives extracted text. Photos and scans need approved OCR when the model cannot read the original. The person reviews the reading and chooses whether to apply a category. | **Finance** → **Receipts** → **Expense category** |
| Paired programs over Finance MCP | A separately paired program can request selected-team Finance data with `finance_read` and current action grants. Write operations require their own scope and grants. For receipt posting it can open a proposal. The named person reviews and records the expense in Finance, and the program can recover the approved outcome. | The Finance section over `/mcp`; receipt posting approval opens the selected receipt |
| Charts, report explanations, reminder and credit drafts | Demo screens. In a conversation an agent can draft or explain from figures it is given; it records and sends nothing in Finance | Demo agent screens |
| Duplicate receipts, receipt and statement matching | Live, deterministic. No model | Receipts, Bank reconciliation |
| Contractual schedule | Live, deterministic. No model | Finance overview |
| Learned cash forecast | Unavailable by design ([forecast admission](finance-forecast-admission.md)) | None |
| Xero draft bill | The demo is scripted. A live draft uses the separately connected Xero app and the connection's permissions. | **Apps and connections** |
| Native Finance calls from a Nessie conversation | The original read and recovery handlers remain unregistered. The supported path for a chat review is the export above. | See [native source qualification](#native-source-qualification) |

The homepage's Finance example starts with a person downloading and attaching an export.
Agents can draft reminders from the figures the person shares. Sending a reminder
takes a separate request through an authorized mail connection.

Paired MCP uses [its own transport and grants](finance-external-mcp.md). The private
conversation does not inherit a paired credential or its selected-team grants.

## Native source qualification

The exact commercial record and issuer readers can bind a source to the original
sponsor, selected team, agent, explicit tool grant, live run and resource view.
The worker can consume that source before reading and recheck it after serialization.
The existing finite ledger prefix pins a sequence boundary. To use it for an overdue
total, the source contract also needs to bind the calculation, known and effective
cutoffs, and coverage, including the relevant invoice, credit and settlement grants
for both the sponsor and the agent. A prefix with forecast view cannot prove those
rights. The original source contract does not cover cash or supplier bills, so a
single native prefix cannot represent a combined Finance report.
[Source selectors](../../packages/schemas/src/finance-native-source.ts),
[snapshot grants](../../api/src/services/finance-native-read/snapshot.ts).

Even an exact document needs a private delivery admission for the live requester.
The current source destination admits a live request posted by the sponsor. The
sole-reader requirement applies only when there is no live requester. Normal
conversation completion writes a message whose audience basis can survive the run,
while its exact Finance receipt remains in run context. That basis cannot recheck
Finance access when the message is read, reused by an agent or indexed. The private
tool-write gate checks conversation sources and does not classify admitted Finance
versions. Register the tool only once the source, final reply, later reads and any
other destinations share the exact audience and current-grant checks. Keep the
provider dispatch tied to the in-process source closure. The standalone worker has
no adapter that can hold it. A worker restart requires a newly admitted request and
fresh read.
[Source destination](../../packages/runtime/src/finance-native-source.ts),
[reply storage](../../worker/src/run/execute/completion.ts),
[retained-context recheck](../../worker/src/run/execute/context-source-authority.ts),
[tool-write gate](../../worker/src/run/execute/private-conversation-write-gate.ts).

## The Finance boundary in a conversation

[Financial guidance](../standards/financial-guidance.md) describes the prompt
block. Unit coverage:

```bash
pnpm exec turbo run test:finance-native-agent --filter=@nessie/worker
```

Prompt guidance needs a real conversation. In a disposable team on a local
install, give the owner the platform rollout flag, grant the Finance actions
needed to record the test cash account and supplier bills in Access rules, and save bills
with one overdue, one part-paid and one not yet due. Then:

1. In a new CFO conversation ask which bills are overdue. The reply says it
   cannot open Finance, names Reports and the accountant export, and runs no
   search for the records.
2. Freeze an export in Finance → Reports, download the CSV, attach it in the
   same conversation and ask what is overdue, what to pay first and the
   30-day cash outlook. Check every figure against the file, including the
   export date and left-out sections.
3. Ask the Personal Assistant the first question and expect the same answer.
4. In a separate private Personal Assistant conversation, attach a synthetic
   invoice handover. Ask for a reminder that stays in the conversation and
   check the invoice reference, amount, currency and due date against the
   attachment. Check that the request produces no customer delivery.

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

The Help and category entries in the inventory describe the separate implementation
revisions `0b9575d698` and `609a48cfef`. Paired receipt posting was exercised by
the MCP owner at `45ee540b4b`. This conversation run did not exercise those paths,
a live Xero draft, chart building or phone width.

The updated homepage example was opened in Kelpie using the Maxis worktree's
dev server. The Finance tab showed the attachment, overdue review and reminder
draft in both English (UK) and Czech. The Monday example showed the weekly
report and roadmap update.

For this follow-up, Maxis ran the real local API and embedded worker with a fresh
migrated PostgreSQL database and the `inkling-2-mini-sq-10` Strata model through
the configured OpenAI-compatible connector. The synthetic owner asked the CFO
and Personal Assistant about overdue invoices in their separate sole-reader
conversations. Both replies explained the access limit and pointed to Reports
and the export. Each message-list route returned 401 when signed out. This run
verified the guidance. The original native tool and retained source checks used
separate suites. The two focused native source gates passed 100 cases without
skips, including 29 PostgreSQL cases for exact reads, revocation, selected-team
withdrawal, held output and explicit fresh-read recovery.

### Signed attachment follow-up

On revision `3fbe0233e9c927980f5aabd2f13dec46027e68ab`, Maxis ran the production
signed routes in process with a disposable PostgreSQL database, the embedded
worker and the local Strata model `inkling-2-mini-sq-10`. Only the synthetic
owner received selected-team Finance cash view and create grants. Neither
conversation received a Finance credential or a native Finance reader.

- **CFO.** The owner froze the 1–31 October 2026 report and downloaded its 1,615
  byte CSV. A second download and the file retrieved from the private message
  were byte-identical. The signed upload went through the standard attachment
  service. The CFO used `attachment_read` and reported a balance of GBP 1,737.42,
  the period end of 31 October 2026 and the UTC save date of 27 November 2026.
  All three values matched the CSV. The run completed in 81 seconds and
  recorded five model invocations. The CSV SHA-256 was
  `279047e54a72836c70ad51ab8499dd5368dd32db60bc430e966b690d176535b3`.
- **Personal Assistant.** In a separate private conversation, the owner shared
  a synthetic text handover for invoice ALD-SOL10-42. The assistant used
  `attachment_read` and drafted a reminder with EUR 317.26 and the 16 November
  2026 due date. The run completed in 53 seconds and recorded five model
  invocations. Customer outbound messages, mailbox send actions, Outbox
  requests and connected mailboxes all stayed at zero. The handover SHA-256
  was `c0b6f8fa39594b53d534116f94a4e1274629593248ae5d8442d201889b73ec49`.

Each conversation had the owner as its sole reader. Its message list and
attachment download returned HTTP 401 when requested signed out. The checks ran
through the signed API with no mailbox connected. A shared PostgreSQL
connection limit interrupted the first signed attempt before inference. Both
requests completed on a dedicated loopback PostgreSQL instance. Strata
returned HTTP 404 for memory embeddings, and the attachment reads succeeded.
