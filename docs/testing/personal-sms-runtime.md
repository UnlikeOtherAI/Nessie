# Personal SMS runtime

Personal SMS belongs to a separate SMS thread in the owner's selected-team PA
home. Each allocation, owner, verified sender and selected responder gets its
own thread. Replies use a private prepaid dispatcher; no Clients conversation,
contact, CRM suggestion or media-import job is created. The PA home is the
owner's history surface: its existing Conversations list (Classic) or expanded
PA sidebar row (Tree) opens `/channels/:homeId/threads/:threadId`. The owning
thread remains in the PA list even when a specialist authors the SMS reply;
`personalSmsResponderId` records that separate responder. The SMS recipient sees
only the SMS exchange. Web messages in this thread are not forwarded as SMS.

## Authority and payment

Twilio signature verification and UOA's MessageSid-bound admission precede this
worker. The receipt must retain the same owner and allocation. The owner and
sender must still be active UOA members of the exact team; the sender's linked
epoch must match the receipt. Admission is accepted for five minutes, never as
a browser session. Reassignment, responder changes, opt-out and loss of the
manager's standing delegation stop dispatch.

The existing selected-team number assignment API accepts `agentId: null`,
`mode: "auto"`, `prepaidConsent: true` for a personal number's default PA. It
resolves the owner's existing PA home and creates the ordinary UOA-funded SMS
delegate. A selected specialist receives the same private transport. Neither
kind of responder is bound to the public Clients room for a personal number.
The grant payer remains separate from the sender and owner.

An immutable `personal_inference` operation claims each original receipt before
model invocation. Concurrent workers and retries cannot invoke the model again,
even if the responder changes. A lost model result remains uncertain; this
tranche has no provider-result recovery endpoint, so it cannot safely regenerate
that response. It is not silently billed again. A new SMS is a new turn.

Every reply reserves and claims its exact body/number/allocation/segment bound
before Twilio. A crash or lost provider result never sends again. Its financial
operation retains the hold for reconciliation. A known MessageSid is retried
only for settlement. Reusing a dispatch ID with different content is refused.

## Current capability boundary

This first surface performs one paid Ledger text turn with no tool executor,
attachments, memory retrieval or delegated agents. It reads only the prior
SMS-authored rows in this sender's thread. Owner SMS may use the responder's
system prompt; a guest receives only its name and the bounded SMS instructions.
Owner web chat, calendar data and other private context are never loaded for a
guest. Explicit incompatible provider, subscription and local model selections
are refused rather than silently replaced. Replies are limited to 1600
characters, with at most eight per hour and thirty per day per conversation.

Free/busy lookup, public-profile lookup, scheduling requests, owner confirmation,
full PA tools and cross-surface private history are **not implemented here**.
The assistant must say these actions are unavailable instead of inventing a
result. MMS media is not read. This is basic private text conversation, not
completion of the personal-assistant scheduling requirement.

## Verification

Use an exclusive migrated database on Maxis:

```
DATABASE_URL=... pnpm exec turbo run test:personal-sms --concurrency=2
```

The focused tests cover scope forgery/reassignment, private receipt routing,
absence of Clients rows, prepaid claim ordering and uncertain-send replay.
Provider calls in tests are fixtures. Live Twilio delivery, configured UOA grant
availability and customer-visible history navigation still need integrated
verification before activation. No live provider mutation is part of this
tranche.

## Validation environment

The isolated Maxis checkout can compile the changed team-admin package. Full
worker typechecking also requires the private `@deep/agent` package's built
exports. The available native PostgreSQL 17 installation lacks pgvector's
`vector.control`; fresh Nessie migrations require it. Until those dependencies
are available, the database scenarios and full worker build remain unverified.
