# Receivables operations under agent control

This is the plan for binding native receivables to the typed Finance proposal
service (`api/src/services/finance-proposals.ts`, first published at
`8ca0b9f5d3` on `t3/finance-mcp-parity-review`). For received money,
`nessie_finance_billing_review` (`mode` settlement) captures the exact debtor and payer source
versions. `nessie_finance_settlement_propose` accepts `settlement.record` with the
same command key and reviewed facts. In Finance, open **Recorded receipts**
to find pending proposals, or follow the link to the exact proposal. The
approver reviews the amount, date, payer, original debtor and statement
reference. Confirmation records one settlement and returns its ledger receipt
under the command key. The recorded receipt can then be allocated in Finance.

`nessie_finance_document_propose` takes an `issuer.configure` or `series.create`
intent using the original operation key. The person reviews it in **Finance →
Issuer and numbering**. Saving creates an issuer version. Creating a series
records the first unused number without assigning it to a document. Use
`proposal_get` to recover the decision and `issuer_get` to check the saved
version or series. The original paired grant and the approver's current issuer
administration permission both apply at commit.

Read the saved draft hash with `nessie_finance_draft_get` (`mode` revision). Use
`nessie_finance_billing_review` (`mode` invoice) to resolve the draft's exact sources or
`nessie_finance_billing_review` (`mode` credit) to read the original invoice and prior credits.
`nessie_finance_document_propose` opens `invoice.prepare`, `credit.prepare`,
`invoice.issue` and `credit.issue` proposals. The preparation doorway is the
saved draft for an invoice and the original invoice for a credit. The numbered
preparation is the doorway for the separate finalization decision. Recover
each receipt by proposal ID and check the result against the real document or
preparation. `nessie_finance_document_get` (`mode` pdf) returns the retained PDF and
SHA-256 under current Finance, Clients, and original file authority.

Use `nessie_finance_settlement_propose` with `allocation.create`,
`allocation.reverse` or `refund.record`. Read the original source capacity or
invoice balance for the current ledger sequence first. The proposal retains
the source and original debtor, the transaction amount and date, and the
invoice number and balance when applicable. A reversal identifies the exact
original allocation and restores its full amount. A refund includes the
original observation and draws on the money remaining on the source. Find
these pending decisions in **Recorded receipts** or follow the returned link.
If the ledger changes after review, read the current capacity and submit a
fresh proposal. Approval never sends money to a bank.

On an issued invoice, use `nessie_finance_document_get` (`mode` disputes) for its recorded
dispute history and current ledger sequence. Use
`nessie_finance_settlement_propose` to propose recording dated component
amounts or resolving an exact retained dispute. The approver reviews the
original debtor, amounts, date and reported source on the invoice.

For reviewed client grouping on an issued invoice or credit note, use
`nessie_finance_billing_review` (`mode` association) and keep its review hash with the
current association revision when calling `nessie_finance_settlement_propose`.
The owning document shows both the previous and proposed grouping. The
original debtor, document evidence and recorded balance remain tied to the
issued document. If the ledger or reviewed Clients record changes, a fresh
proposal is required. Use the original key to recover accepted changes.

## Classification

| Operation | Canonical writer | Class |
| --- | --- | --- |
| Draft list, read, create, save, delete | `finance-drafts/service.ts` | Direct. No legal or money effect. |
| Evidence link and unlink on a draft | Draft save | Direct. Original file access still applies. |
| Invoice and credit source review | `prepareFinanceNativeInvoice` review path | Direct. No effect. |
| Frozen PDF preparation and read | `finance-native-artifacts` | The person freezes the file. Paired reads return the exact stored PDF under current source grants. |
| Document, preparation, balance, schedule, history and operation reads | `finance-native-read` | Direct. |
| Issuer configure, series create | `finance-native-core/issuer.ts` | Bound to human approval on the issuer page. |
| Invoice prepare (reserves a number), invoice finalize | `finance-native-issue`, `finance-native-legal/finalization.ts` | Separate signed approvals and operation receipts. |
| Credit prepare, credit finalize | `finance-native-credit`, legal finalization | Separate signed approvals and operation receipts. |
| Legal evidence record | `finance-native-legal/record.ts` | Approval-bound. |
| Settlement record | `finance-native-settlement` | Bound to human approval. Records money already received. |
| Refund record | `finance-native-allocation` | Bound to human approval. Records money already refunded. |
| Allocation create and reverse | `finance-native-allocation` | Bound to human approval. |
| Dispute record and resolve | `finance-native-disputes/commands.ts` | Bound to human approval on the issued invoice. |
| Client association remap | `finance-native-association` | Bound to human approval on the issued invoice or credit. |
| Invoice and credit mail send | `finance-native-delivery/service.ts` | Signed approval, original delivery attempt, and observed SMTP acceptance or uncertain outcome. |
| Czech responsibility signature | Named responsible person | Person only. |
| Mailbox connection and provider consent | Comms connections | Outside program scope. |
| Client creation | CRM create path | Outside Finance. |
| Supplier bills, payments, credits | Accounts payable service | Bound by the payable owner. |

## Binding shape

Every native effect except mail send passes through
`executeFinanceNativeMutation` in `finance-native-core/transaction.ts`. One
optional hook there covers them all:

- `check(tx, replaying)` runs after the original-operation lookup, with the
  ledger lock and authority fences held, before a replay returns and before the
  writer prepares anything. An independently committed key with a pending
  proposal refuses.
- `complete(tx, receipt)` runs after the receipt exists and before the final
  authority consume, only for a new operation.

Each registration supplies the existing transport command schema,
`FinanceNativeReceiptSchema` as its receipt, the matching view requirement and
`keyOf(command)` so the proposal key equals the command's own key. The reviewed
projection must be stable: observation times and read points are left out, and
immutable source identities and hashes are kept. Client and file source capture
stays outside the effect transaction, in the existing reviewed composition.

The native writer transaction allows 15 seconds. Proposal-bound calls re-read
the review inside it, so they need up to 30 seconds.

## Mail send

`nessie_finance_billing_review` (`mode` mail) reads the recipient and eligible team
mailboxes for the chosen frozen PDF. `nessie_finance_document_propose`
retains the exact sender, recipient, subject, message and attachment. The
person finds it on the numbered preparation and chooses **Send**. Before SMTP,
the final dispatch transaction revalidates the original grant and claims the
proposal and exact attempt. The proposal is then `dispatching` and can no
longer be cancelled or used to start another send. An observed final SMTP
acceptance completes it and retains the mailbox action ID, attempt ID, PDF
hash and timestamp. If the outcome cannot be established, the proposal shows
`delivery_unknown`. Check the original proposal again. The approval, SMTP
acceptance, recorded evidence and legal finalization are distinct facts.

## Gaps a program will meet

- A refused preparation returns `FINANCE_NATIVE_RULES_REFUSED`. When dates, the
  issuer's rule set or an e-invoicing mandate caused it, `details` carries
  `reason` (`later_rules`, `outside_rules`, `credit_rules_ended`,
  `credit_rules_differ` or `e_invoicing_required`) and the first and last date the
  rule set covers. Web, iOS and Android turn the reason into the step to take.
  Any other refusal still gives no failing rule path, so neither a person nor a
  program learns which fact to fix.
- A credit note is judged by the rules its original invoice was issued under.
  The first GB and CZ rule set ends on 31 December 2026, so an invoice issued
  under it cannot be credited with a later date, whatever the issuer uses now.
- `GET /api/tasks/search` needs two characters or a board, type, epic or parent
  filter. Evidence discovery must send a query.
- Native context discovery is expensive (about 1,900 database transactions per
  call on the local fixture). Do not repeat it for every tool call.

## Acceptance once bound

Use the local fixture only. For each bound operation: propose with a paired
credential, read it pending, approve as the named person, read the same
canonical receipt back, replay the key, and refuse a changed command, a stale
review, a withdrawn grant and another team. For a declined, cancelled or expired
proposal, confirm no native operation exists for its key.
