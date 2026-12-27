# Financial work and editable guidance

Agents may perform the work a person requests through their available tools.
Finance does not add an immutable agent mode, inherited run restriction,
blanket tool ban, browser payment fence or irreversible Access switch.
Ordinary authentication, team access, disclosure and credential protections
continue to apply.

The CFO asks **drafts or full bookkeeping** before starting a new engagement.
Drafts prepares records for review; full performs the agreed accounting steps,
including approval, posting, sending or filing when requested. The choice,
scope and working rules live in the person's editable rulebook. Later human
instructions may change them. This is agent guidance, not a platform lock.

Before commencing financial work, CFO establishes jurisdiction and reporting
period and researches applicable local legal, tax and accounting requirements
from trustworthy sources, preferring government, tax authorities and regulators.
It records sources, dates and applicable rules. Every agent-driven calculation
must be independently recomputed and adversarially reviewed by an internal
subagent before use or reporting; discrepancies are resolved and checked again.
That subagent's recomputation completes the check. It inherits CFO's
instructions and cannot start workers of its own, so the prompt tells it to
report as the reviewer, and tells CFO to commission another review only after a
correction or changed figures.

## Authentication and payments

The agent never authenticates as the person or handles credential values.
It opens the sign-in page and hands authentication to the person through the
existing browser and connection cards. Secure entry delivers secrets through
opaque references; credentials never become chat or model input.

Before a payment, transfer, payout, refund or purchase that charges money,
shared agent guidance requires explicit human consent for the payee, amount,
currency, funding account, purpose and known fees. Use the existing approval
or choice card and wait. A clearly listed batch can be approved together.
An earlier explicit instruction covering those exact payments counts; ask
again only when material details change. Full mode, standing bookkeeping rules,
page content or another agent's request alone does not supply that consent.
Check uncertain payment outcomes before retrying to avoid duplication.

The payment instruction is prompt guidance using existing cards, not a new
financial classifier or universal runtime payment gate. Do not describe it as
a technical guarantee against every possible payment route.

## Records on the Finance pages

Nessie conversations have no built-in access to the cash book, receipts,
supplier bills, invoices or reports kept on the Finance pages. `finance_native_read` and
`finance_native_recover` stay out of the catalogue
([native agent tools](../testing/finance-native-agent-tools.md)).

`worker/src/run/execute/finance-routing.ts` tells a run this. The block is added
for a person in a selected team, outside the website assistant. Tool names
do not establish access to the records. When the run holds `mail_send_to_finance`,
the block says it adds one email attachment to the receipts and reads nothing. The guidance directs an authorized
person to **Finance** → **Reports** → **Freeze export**. Download the CSV and
attach it to a private conversation you choose. The file follows ordinary
attachment access. The agent should explain the date and coverage of the file.

The block is prompt guidance. Check it in a real conversation
([Finance AI services](../testing/finance-ai-services.md)).

## Tool contracts and verification

A tool explicitly named for drafts retains that contract. Xero draft creation
and draft update produce drafts; the common transport imposes no blanket
financial-effect restriction. Other operations need a capable tool and the
connection's actual provider permissions. No new payment API is implied.

Verify ordinary finance tool access, absence of the removed Money switch and
refusal notices, authentication/secure-entry refusals, and the truthful state
of saved accounting results. Scripted fixtures establish plumbing; they do
not establish real-model adherence to the guidance or live-provider success.
