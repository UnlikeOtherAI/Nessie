# Receivables operations under agent control

This is the plan for binding native receivables to the typed Finance proposal
service (`api/src/services/finance-proposals.ts`, first published at
`8ca0b9f5d3` on `t3/finance-mcp-parity-review`). For received money,
`nessie_finance_settlement_review` captures the exact debtor and payer source
versions. `nessie_finance_native_propose` accepts `settlement.record` with the
same command key and reviewed facts. In Finance, open **Recorded receipts**
to find pending proposals, or follow the link to the exact proposal. The
approver reviews the amount, date, payer, original debtor and statement
reference. Confirmation records one settlement and returns its ledger receipt
under the command key. The recorded receipt can then be allocated in Finance.

Use `nessie_finance_application_propose` with `allocation.create`,
`allocation.reverse` or `refund.record`. Read the original source capacity or
invoice balance for the current ledger sequence first. The proposal retains
the source and original debtor, the transaction amount and date, and the
invoice number and balance when applicable. A reversal identifies the exact
original allocation and restores its full amount. A refund includes the
original observation and draws on the money remaining on the source. Find
these pending decisions in **Recorded receipts** or follow the returned link.
If the ledger changes after review, read the current capacity and submit a
fresh proposal. Approval never sends money to a bank.

On an issued invoice, use `nessie_finance_dispute_get` for its recorded
dispute history and current ledger sequence. Use
`nessie_finance_dispute_propose` to propose recording dated component
amounts or resolving an exact retained dispute. The approver reviews the
original debtor, amounts, date and reported source on the invoice.

For reviewed client grouping on an issued invoice or credit note, use
`nessie_finance_association_review` and keep its review hash with the
current association revision when calling `nessie_finance_association_propose`.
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
| Frozen PDF preparation | `finance-native-artifacts` | Direct. Derived from the numbered document. |
| Document, preparation, balance, schedule, history and operation reads | `finance-native-read` | Direct. |
| Issuer configure, series create | `finance-native-core/issuer.ts` | Approval-bound. |
| Invoice prepare (reserves a number), invoice finalize | `finance-native-issue`, `finance-native-legal/finalization.ts` | Approval-bound. |
| Credit prepare, credit finalize | `finance-native-credit`, legal finalization | Approval-bound. |
| Legal evidence record | `finance-native-legal/record.ts` | Approval-bound. |
| Settlement record | `finance-native-settlement` | Bound to human approval. Records money already received. |
| Refund record | `finance-native-allocation` | Bound to human approval. Records money already refunded. |
| Allocation create and reverse | `finance-native-allocation` | Bound to human approval. |
| Dispute record and resolve | `finance-native-disputes/commands.ts` | Bound to human approval on the issued invoice. |
| Client association remap | `finance-native-association` | Bound to human approval on the issued invoice or credit. |
| Invoice and credit mail send | `finance-native-delivery/service.ts` | Approval-bound, not bindable yet. See below. |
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

Sending opens an attempt in one transaction, calls the mailbox, and retains
acceptance in another. An atomic hook would show the proposal as pending after
the send had started and would allow cancelling it. Mail needs durable
dispatching and uncertain states, the claimed original authority and exact
attempt reconciliation first. Until then the program reports it as a person's
action.

## Gaps a program will meet

- A refused preparation returns `FINANCE_NATIVE_RULES_REFUSED` without the
  failing rule path, so neither a person nor a program learns which fact to fix.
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
