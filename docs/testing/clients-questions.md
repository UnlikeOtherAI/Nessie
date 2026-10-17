# Bounded customer questions

The owning setup is **Clients → Channels → account → Agents → Ask colleagues in**.
Its channel link opens the project conversation where the colleague answers the
card. Choose **Draft**, not On request, for ordinary customer intake. Ordinary
drafts require human Send; there is no unrestricted automatic email role.
`email_account_clients_access` mirrors this exact named-agent target;
`clients_ask` is the responder's ordinary shared question tool, enabled by default unless its agent policy disables it. See
[incoming mail](../standards/connected-mailboxes/incoming-mail.md#customer-questions-in-a-project-channel).

Run `DATABASE_URL=… pnpm exec turbo run test:clients-questions --filter=@nessie/api --concurrency=1`
against an exclusive migrated test database. The fixture uses real Clients
intake, knowledge reads, the actual HTTP card response, PostgreSQL queue and
registered worker wake subscription, thread claim/drain, customer wake,
signed-read receipts, the send gate and a local SMTP transport. It checks:

- A project document has no answer; its protected provenance remains in the first
  run. The intentional colleague answer alone becomes the customer's note. A
  fresh, durably bound `clients.reply` answer wake can reply without another Send while arbitrary project
  context still requires disclosure review.
- A quick answer pends behind the original run rather than disappearing. Two
  racing presses share once, and the exact original-thread SMTP reply and replay
  send once. Queue reconciliation consumes the committed answer once even when
  the subscription starts after the Share action, with no Meta/SMS configuration.
- The stored question names its exact server-created kickoff; only its first
  fresh run can use the answer permission. A generic run with the same receipt,
  an ordinary Share-style card, a copied kickoff pointer or a resumed run cannot.
  The actual rerendered Draft kickoff describes this narrow scope to the model.
- The queued answer rechecks target, manager, role, staff, recipient, latest
  customer request and receipt fences before transport. The final locked SMTP
  admission reuses proofs prepared before locks. Ordinary/legacy email still
  needs its exact consumed human Send decision.
- Simultaneous customers receive separate question cards and answer notes.
  Incidental channel chatter never releases an answer. Czech, slang and misspelled
  inputs are ordinary data; no content classifier decides any admission.
- Revoked bindings, target, grantor, role, staff membership or recipient refuse
  without notes/wakes. A newer customer message invalidates the old card and can
  receive a fresh question. Generic `card_post` cannot manufacture the binding.
- Paired and delegated agent contexts cannot impersonate the human release,
  even with a user actor. Under-lock unavailable authority returns retryable 503;
  genuine denial remains 409. Neither refusal writes an answer or wake.
- Bound UOA answer wakes revalidate the intentionally sharing human's canonical
  issuer reference without an interactive session. Fresh allow survives stale
  local membership rows; revoked issuer/team, epoch change and UOA unavailability
  refuse, with no outbound row. Prepared proofs perform no HTTP under locks.
- The actual Clients role HTTP route saves the named project target and refuses
  revoked current manager authority even with unchanged signed-in role claims.

Run the existing local, headless `pnpm --filter @nessie/admin test:e2e:clients-email`
on that worktree's fixed port pair. Its real components exercise default Off,
target selection, the canonical channel doorway, mode-edit preservation, exactly
one answer field, required-field refusal, exact share arguments and the honest
“answer shared; agent resuming” state. Desktop 1280 and phone 390 screenshots are
saved outside the checkout. Browser suites remain outside CI.

The existing selector help and card subtitle say before activation that sharing
authorizes this agent to use this answer for the named customer without another
Send. The card shows the receiving mailbox, exact recipient, original subject,
customer message and question. Only a signed-in human with current selected-team
access who can read that configured channel may share; it gives no blanket
project disclosure or ongoing sending grant. An expired/changed question must
be asked again, and unrelated private/project material still needs review.

The existing `test:clients-questions` Turbo task also selects the worker's
SMTP intake/replay, explicit coverage, customer wake and ordinary Send gate
regressions. Run it for API and worker with the exclusive migrated database;
`test:mail-product` covers the affected role/setup HTTP and runtime MCP schemas.
No new root task or unrelated native build is required.

Bounded issuer-failure recovery also runs through the same API task: concurrent
claim, exact kickoff and recovery lineage, retained failed history/note, copied
restart refusal, fresh bound-UOA allow/revoked team/issuer/epoch/outage, revoked
manager/target, newest-customer refusal, checkpoint/provider-failure refusal,
and actual SMTP once/replay with original recipient and RFC thread headers.
The readable original card exposes safe delivery state; only actual sent
settlement says sent. No pending question or arbitrary disclosure gains authority.

The same gate covers the retained pre-manifest failure: the original issuer
denial and its failed server-bound recovery remain immutable, concurrent
maintenance claims one replacement, and the real queued payload passes
`loadRunContext`, `prepareRunExecution` and context-controller admission before
the exact answer sends once over SMTP. An ordinary copied restart or interactive
run cannot use this exception. Existing context, physical invocation, tool
effect, checkpoint, different failure, revoked target or newer customer message
refuses replacement without an outbound row.

For focused card rendering, use the existing headless finance-card command with
`--permission-only` for navigation and `--question-delivery-only` for delivery
status, with its documented preview entry enabled. The latter verifies readable
access/review/sent states at phone and desktop widths in English and Czech,
without sending a card response. The existing Email received journey verifies
the selected shared Review channel in the actual setup request.

The existing worker `test:mail-product` setup case also executes a real queued
shared mailbox arrival after editing the same reader to a bound project channel,
asserts one delivery/run in that destination, and revalidates the queued receipt
against binding revocation and No action. The Email received headless journey
edits the existing trigger, preserves source/filter and renders qualified target
readback. `test:mail-events` retains private PA/home and mailbox arrival fences.
