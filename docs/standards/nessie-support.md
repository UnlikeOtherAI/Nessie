# Nessie Support

A person reports a serious Nessie problem from any chat, and the people who
make Nessie answer them in a private direct message called **Nessie Support**.
Design and mock-up: [docs/plans/2026-12-17-nessie-support.md](../plans/2026-12-17-nessie-support.md).

## Switches

- **`NESSIE_SUPPORT_TEAM_ID`** names the Nessie team that answers reports (on
  Nessie Cloud, UnlikeOtherAI's own support team). Unset or not a team on this
  install: no agent holds the offer tool, and nothing is filed.
- **The UnlikeOtherAuthenticator feature flag `inline_customer_support`**,
  read from `GET /apps/startup` for the App `UOA_APP_IDENTIFIER` with
  `UOA_CONFIG_URL` (`packages/team-admin/src/uoa-feature-flags.ts`). It is on
  unless UOA answers an explicit `false`; an unknown App, an unreachable UOA or
  a missing flag all leave it on. The answer is cached in memory for UOA's
  `cacheTtl`, at most five minutes, and for a minute after a failed read.

## The offer

- **Every agent's prompt carries one line** (`NESSIE_SUPPORT_REPORT_INSTRUCTION`
  in `agent-behavior-prompt.ts`): when Nessie itself seriously fails someone,
  fix it or give a way round it first, then call `nessie_report_offer` once.
  The line names the tool rather than depending on it, so the shared prompt
  stays the same for runs that do not hold the tool. Whether to offer is the
  model's judgement, never a keyword match.
- **Who holds the tool**: every agent, whatever its tool policy, the
  organisation's registry switch or a narrowed tool selection says
  (`tool-policy.ts`, `tool-catalog-adapter.ts`). Each run then decides
  (`run-setup-toolset.ts`): only a run with a live requester, never a Clients
  reply, website chat or Clients service run, and only with both switches on.
  A run that holds it has it loaded from the start (`agent-loop.ts`), so the
  model never has to search the catalogue for it.
- **The card** (`worker/src/run/pa-tools/nessie-report-offer.ts`) is
  server-built: the question, a text field and **Send** / **Not now**. Its only
  respondent is the person whose message started the run. The agent's draft is
  stored in the card's server-owned binding `AgentCard.supportReport`, never in
  its spec, so the card's message text and every other reader carry none of it.

## The press

`api/src/services/nessie-support-card.ts`, called from `respondToAgentCard`
after the shared validation (respondent, required text, secret interception).
Neither press wakes the agent.

- **Not now** resolves the card with `outcome: declined`.
- **Send**, in one transaction: creates or repairs the person's Nessie Support
  direct message in that team (`nessie-support-home.ts`, key
  `nsupport:<org>:<user>:<team>`), posts their edited report there as their own
  message, writes a `Feedback` row (`source: agent`, team, card, provenance),
  queues the relay job and resolves the card with `outcome: sent`. The
  reporter's current name and email are read from UnlikeOtherAuthenticator with
  their session and travel only in the relay job's payload.
- Only a person's own session sends a report; a program acting for them is
  refused at the route.

**The direct message exists only after a first report.** It is private to the
person, holds every report, every answer and everything they write back, and
has no agent binding, so nothing is ever woken in it. It is authored on our
side by the organisation's system-managed "Nessie Support" agent
(`executionMode: external_mcp`).

**Who sees what on the card** (`presentNessieSupportCard`): the reporter sees
the draft, what they sent and the way to the direct message; everyone else in
that conversation sees only the reporter's name and whether it was reported.

## Our side

- **Relay** (`worker/src/control/nessie-support-relay.ts`): every message the
  reporter writes in the direct message (`message-create.ts` queues one per
  message) is filed by `intakeNessieSupportMessage` on the support team's
  `nessie` Clients channel, created on first use with `audience: team`. One
  stream per reporter per team; one contact per person, keyed by their UOA
  subject and listed under their email (the identity's `handle`), never the
  key. A resolved conversation is followed by a new one; the direct message
  keeps the whole history.
- **Reporter facts** (`CommsNessieSupportLink`): name, email, team, company and
  what came with the newest report, shown beside the conversation in the Inbox
  (the device as "Chrome on Windows PC", its user agent on hover).
  This is our own customer data about people who wrote to us; Nessie's product
  tables for the reporter's own team still hold only the UOA reference.
- **Replies** (`comms-nessie-support-reply.ts`, `api/src/services/comms/nessie-support-reply.ts`):
  a person on the support team answers from the Inbox; the composer names the
  reporter, not their email, because the answer is not an email. It is posted
  into the reporter's direct message as Nessie Support in the same transaction
  that settles it `sent`, with a push to the reporter, and their report cards
  turn to **They replied**. Agents do not answer on this channel.
- **Alerts** (`comms.attention.alert`, reason `nessie_support_report`): each
  report sent from a card rings whoever answers the channel, the conversation's
  assignee, else its monitor, else its managers, in the bell and as a push. A
  reporter's later messages wait in **Needs reply** like any customer's. The
  channel is created by the first report with nobody named on it, so an admin
  of the support team sets its monitor or managers in Clients → Channels →
  Nessie Support; until then reports wait in the Inbox.
- **CRM** (`worker/src/control/nessie-support-crm-capture.ts`): the reporter
  becomes a person in the support team's CRM, written as the support person who
  first answered them, because Nessie never writes to a CRM as nobody. Found by
  email or created with `source: internal` (where the CRM's schema has that
  choice), a note naming their team and company, a message activity, the
  **Nessie customers** list (marketing consent required) and their Inbox
  contact linked to the record.

## Crossing teams

This is the one place a person's words leave their team, and only when they
press Send or write in their Nessie Support direct message. Each side keeps its
own copy of the message; neither side can open the other's chats, files or
tables.

## Checks

- `worker/test/nessie-support-report-offer.test.ts`: who holds the tool, and the
  one instruction line every agent gets.
- `worker/test/db/nessie-support-loop.test.ts` (Postgres): offer, home, relay,
  replay, follow-up and reply, across two organisations.
- `packages/team-admin/test/uoa-feature-flags.test.ts`: the
  `inline_customer_support` flag stays on unless UnlikeOtherAuthenticator says
  `false`.
- `admin/e2e/nessie-support/run.mjs` (`pnpm --filter @nessie/admin
  test:e2e:nessie-support`, scripted model, its own Postgres database): the loop
  in the browser for both people, a reply written back in the direct message,
  and a declined offer. It saves screenshots of each step.
- `admin/e2e/nessie-support/offer-judgement.mjs` (a real model, on request): who
  gets an offer and who does not, in four languages
  ([evaluation guide](../testing/agent-capability-evaluation-guide.md)).
