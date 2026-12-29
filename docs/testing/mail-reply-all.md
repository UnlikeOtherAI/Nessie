# Reply all and original-thread continuity

The existing Mail reader owns Reply and Reply all for connected SMTP/IMAP and
Gmail, including the same reader opened from chat. Reply all keeps the original
discussion's other To/Cc recipients, excluding the selected From account and
deduplicating normalized envelope addresses. It honors RFC Reply-To, leaves Bcc
empty and never copies the original body into the outgoing draft.

Reply and Reply all have distinct account/principal-scoped drafts. Back and
reload preserve each draft's own edits. Both send through the existing human
Send transport with the original RFC Message-ID; Gmail retains its provider
thread. Opening or typing never sends mail.

The web Inbox and chat editor wait for the original before opening a reply
or forward. On a cold link, hold the account or conversation read, fail it,
then retry with a different message or conversation. The new-email draft and
Send must remain inaccessible. Retry with the requested original and check
the recipients, subject and forwarded text. A new arrival during editing
must leave the opened original in place. The intercepted cases in
`admin/e2e/connected-mail/reply-source.mjs` run with the Reply all suite.
Use the same checks in the iOS and Android editors, which already resolve
the original when opening the draft.

`mailbox_compose` supports `replyAll: true` without explicit To/Cc/Bcc. SMTP
requires the original UID and current UIDVALIDITY (and its exact folder); Gmail
requires the thread and exact provider `replyMessageId`. The server reads that
source, refuses missing/mismatched RFC references and freezes the reply reference
on the existing canonical card. Its authorized presenter carries that reference
through Edit/reload, independently of editable values or another URL selection.
Send remains the person's explicit action. Private automatic replies and bounded
customer-question answers accept no Cc, Bcc or ordinary Reply-all mode.

On the web, compare the Edit action and the card's mailbox, explicit folder and
thread with the requested route before restoring the form. The inbox default
for mailbox reads does not add a folder to the Edit link. The claimed values
omit cleared fields, which reopen blank. A failed card read offers Retry. Only
the matching card can restore its reply reference. The intercepted Edit journey
checks a changed thread, a failed read, Retry, reload and the final request.

Export an exclusive migrated `DATABASE_URL` and `TZ=UTC`, then run the package-local
`test:mail-reply` Turbo task for schemas, agent-mail, comms-google, worker, API and
admin with concurrency one. It covers envelope/header normalization, provider
metadata, exact compose-card fields and source refusal, strict restricted-reply
inputs, the actual PostgreSQL card read boundary and existing human Send replay.
The worker must be rebuilt after its source changes. No root Turbo or native
build inputs are added by these package-local test tasks.

Run `pnpm --filter @nessie/admin test:e2e:mail-reader -- --reply-all-only` locally
and headless on the worktree's fixed ports. Set `NESSIE_MAIL_READER_ARTIFACTS_DIR`
outside the checkout. The actual reader → Reply all → composer journey runs on
SMTP and Gmail at 1280/390 px in English and Czech. It checks the retained project
recipient, excluded own identity, deduplication, separate Reply drafts, reload,
visible refusal with retained fields, explicit human Send and exact transport
reply references. It clicks the interactive fields after the shared navigation
layer releases its inert transition, then checks visible draft recovery through
Back/Forward and reload. Reader actions use the standard buttons with 44 px
touch targets. It records screenshots, JavaScript/console errors and overflow.
Provider requests are fictional HTTP fixtures; no real mailbox is contacted.
