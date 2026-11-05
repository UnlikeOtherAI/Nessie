# Clients Outbox verification

The contract is [Clients Outbox](../plans/2026-11-05-clients-outbox.md).
This capability lives in Clients above Inbox; the original chat has one
request doorway, and a sent message links both ways to its Inbox conversation.

## Focused gate

Export an isolated migrated `DATABASE_URL` whose name includes `outbox`, and
`TZ=UTC`. Run:

```sh
pnpm exec turbo run test:outbox --filter=@nessie/schemas --filter=@nessie/api --concurrency=1
```

The API gate uses real PostgreSQL and the ordinary HTTP handlers. It covers
idempotent preparation and append, one doorway per request, editing and Undo,
Skip/Review again, selected-team and account access, requester read access
after grant removal, private-origin send-back refusal, revision conflicts,
concurrent Send, Send racing bulk send-back, one run per note, interrupted
attempt recovery and the actual agent preparation/read/rewrite tool. A 70-item
case pages the whole request and checks that one note can return a batch,
including an atomic rollback if any revision changed.
The email transport is synthetic; the existing mailbox sender still owns its
claim, signature, SMTP admission and durable receipt. No production account or
customer is used. SMS uses the real provider/readiness/accounting path with
synthetic provider responses and a server-owned prepaid test port; production
still resolves the ordinary UOA prepaid authority. The gate checks one credit
reservation per Send, continuation of a conversation held by the reviewer,
refusal when another person holds it, and retained credit refusals followed by
a successful human retry after funding.
The schema gate rejects executable evidence URLs and checks
linked facts, nonempty notes in several languages and absence of agent Send.

## Browser journey

Run the browser journey locally and headless, with the same migrated database
and an unused, fixed API/admin port pair. Set `NESSIE_API_PORT` and
`NESSIE_ADMIN_PORT`; set `CHROMIUM_PATH` if Playwright has no downloaded Chromium.
`OUTBOX_LIVE_SHOTS_DIR` selects the screenshot output directory.

```sh
pnpm --filter @nessie/admin test:e2e:outbox-live
```

The journey starts an explicitly enabled loopback fixture API and a fresh Vite
server from the current worktree. It renders the production Outbox page and
shared menu/doorways. At 1280 and 390 px it opens the request card, reviews and
edits a message, reloads the saved wording, sends it once, opens the next item,
skips/restores it, traverses the sent-item/Inbox links, sends a required note
back, retries an unfinished rewrite, and observes the agent writer returning
revised text in To review with refreshed counts. It checks the immediate
conversation link after Send, the completed queue, a note applied to all waiting
messages, recipient details with the reasons hidden, and focused phone fields
clear of the action bar. It also sends SMS, freezes uncertain email delivery and observes
a later receipt settling without another dispatch. It loads a 70-message
request, keeps inaccessible evidence visible without a link, and checks
that a requester without the sending grant can review but cannot Send.
SMS shortage survives reload, shows the shared billing recovery, and can be
sent once the synthetic prepaid authority admits it. Provider delivery is
synthetic; the API and data store are real. Browser tests never run in CI.
An SMTP refusal before DATA leaves the edited message retryable. Pressing Send
again uses the recovered revision, without a reload or loss of reviewed words.
The delivery notice owns that refusal; a second generic refresh error is not
shown beside an already recovered attempt.
A held synthetic provider also exercises delivery in progress: the message and
Send controls remain unavailable until the existing attempt settles.

`NESSIE_OUTBOX_E2E_FIXTURE=1` enables the existing source aliases for this
fixture's Vite process; ordinary production bundles omit the fixture entry.

`test:e2e:outbox` retains the original design fixture, including the illustrative
WhatsApp screen. WhatsApp is refused by production preparation because the
existing Clients stack has no WhatsApp sender; this journey does not certify it.
The current Meta registration state and remaining transport prerequisites are
recorded in [WhatsApp setup](whatsapp-setup.md).

## Revision and evidence

Verified on Windows 11 Maxis on 5 November 2026, using an isolated PostgreSQL
database with all 726 migrations applied. The base revision is `0903a90256`.
The [evidence index](../evidence/clients-outbox-1568/README.md) records the
implementation revision and screenshots.

- Root `pnpm lint`, scoped to the changed packages, passed (43 Turbo tasks),
  including all seven translations, navigation, local-state and migration gates.
- Turbo typecheck on API, admin, worker and schemas passed (81 tasks).
- The focused schema/API Outbox gate passed 16 tests without skips. The shared
  first-message, SMS Inbox and document-access gates passed another 59 tests.
- Headless Chrome against the production Outbox component, real HTTP handlers
  and PostgreSQL passed at 1280 × 900 and 390 × 900 on ports 5466/5467.
  The request doorway uses `ChannelMessageBody`; the Inbox return link is the
  shared doorway in a minimal reader frame. The existing full Inbox, billing
  purchase and live language-model/provider journeys were not exercised.
- The original design fixture passed its 26 screenshots. Matching base
  screenshots were captured from the actual base revision on ports 5468/5469.
- After visual review, both journeys passed again: 26 design-fixture pictures
  and 44 production-flow pictures. The uncertain-delivery warning and row label
  are explicit, and an unfinished rewrite keeps its saved note and retry action
  without claiming that the agent is still working.

All mail, SMS and prepaid ports used synthetic test transports. No customer,
production account, paid provider call, actual credit purchase or WhatsApp
delivery was involved. Native apps were unchanged and were not built.
