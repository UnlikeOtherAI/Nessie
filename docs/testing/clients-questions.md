# Bounded customer questions

The owning setup is **Clients → Channels → account → Agents → Ask colleagues in**.
Its channel link opens the project conversation where the colleague answers the
card. `email_account_clients_access` mirrors this exact named-agent target;
`clients_ask` is the responder's ordinary shared question tool, enabled by default unless its agent policy disables it. See
[connected mailboxes](../standards/connected-mailboxes.md#customer-questions-in-a-project-channel).

Run `DATABASE_URL=… pnpm exec turbo run test:clients-questions --filter=@nessie/api --concurrency=1`
against an exclusive migrated test database. The fixture uses real Clients
intake, knowledge reads, card post/response, thread claim/drain, customer wake,
signed-read receipts, the send gate and a local SMTP transport. It checks:

- A project document has no answer; its protected provenance remains in the first
  run. The intentional colleague answer alone becomes the customer's note. A
  fresh `clients.reply` wake can answer automatically while arbitrary project
  context still requires disclosure review.
- A quick answer pends behind the original run rather than disappearing. Two
  racing presses share once, and the exact original-thread SMTP reply and replay
  send once.
- Simultaneous customers receive separate question cards and answer notes.
  Incidental channel chatter never releases an answer. Czech, slang and misspelled
  inputs are ordinary data; no content classifier decides any admission.
- Revoked bindings, target, grantor, role, staff membership or recipient refuse
  without notes/wakes. A newer customer message invalidates the old card and can
  receive a fresh question. Generic `card_post` cannot manufacture the binding.
- Paired and delegated agent contexts cannot impersonate the human release,
  even with a user actor. Under-lock unavailable authority returns retryable 503;
  genuine denial remains 409. Neither refusal writes an answer or wake.
- The actual Clients role HTTP route saves the named project target and refuses
  revoked current manager authority even with unchanged signed-in role claims.

Run the existing local, headless `pnpm --filter @nessie/admin test:e2e:clients-email`
on that worktree's fixed port pair. Its real components exercise default Off,
target selection, the canonical channel doorway, mode-edit preservation, exactly
one answer field, required-field refusal, exact share arguments and the honest
“answer shared; agent resuming” state. Desktop 1280 and phone 390 screenshots are
saved outside the checkout. Browser suites remain outside CI.
