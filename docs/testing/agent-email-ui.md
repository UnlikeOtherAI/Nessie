# Agent email browser journey

The agent Access tab uses `AgentEmailSection` for ordinary, private, built-in
and Personal Assistant mailboxes. Every agent shows its `{mailboxId}@agent.…`
address, the name it sends as and Open inbox; the server allocates the address
on the first read. Managers see **Receive email**, **Can write emails for you to
send** (its help explains that a person presses Send on each one), **When an
email arrives**, **Allowed senders**, **Blocked senders** and the company
signature; readers see the address and the two switches disabled, and never
request the sender lists. The About tab links the address to the mailbox.
Turning receiving off keeps that address and the history doorway.

`AgentMailboxPage` reuses `MailboxWorkspace`, `MailboxThreadList` and
`MailConversation`, the same mail components as Clients mail, and has no
composer. Inbox/Sent/Quarantine/Spam, pagination, search and the original
message selection are URL state. Held messages show why they are held and their
rolling seven-day expiry. Managers can Mark as Spam, Block sender, Restore to
Inbox (from Spam) and Release to Inbox (from Quarantine); readers have the same
content without those actions. The reader shows the exact sender address so
that allowing it is a reviewable choice. Body search excludes Spam and
Quarantine and opens the original conversation and message.

The conversation list remembers its 10/25/50/100 display size independently
under `agent-mailbox-conversations`, within the current server/account/team.
The stable preference covers all folder filters and agents; the API remains
bounded at 100 conversations per request.

## Local headless verification

This suite never runs in CI. In the intended worktree, install dependencies and
set its fixed `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` pair to available ports.
Then run `pnpm --filter @nessie/admin test:e2e:agent-email` with `CHROMIUM_PATH`
pointing to an existing browser if Playwright has none installed.

The runner starts and verifies this worktree's Vite server, supplies deterministic
API responses, runs headless and stops its server afterwards. The opt-in
`NESSIE_AGENT_EMAIL_E2E_FIXTURE=1` preview entry is
`/e2e/agent-email/index.html`; the runner also serves it at the production agent
URLs so real navigation and reloads exercise the same URL state. Ordinary
production builds omit the entry. Under the flag, the fixture reads its workspace
client/schema/screen-bar/billing contract sources and needs no production bundle.

The journey checks an allocated address with both switches initially off,
receiving and sending changes, saved instructions, invalid, added and removed
sender rules, reload persistence, preserved history with receiving off,
Inbox/Sent/Quarantine/Spam, hold reasons and rolling expiry, release,
restoration and the allowed sender it adds, Block sender, body search and
original-message links, read-only inboxes without composer or sender lists,
PA-owner management, unavailable email, loading, failed reads with Retry,
failed saves/restoration without a lost state, empty and refused inboxes,
pagination and reloads. At both widths it proves mailbox
size 100 is sent to the bounded API, survives a fresh visit and reload, and
stays independent of the real Agents list's saved size 50.
It also captures the PA controls, Quarantine and Spam in all seven locales at phone width.
It rejects unexpected API requests, browser errors and horizontal page overflow.
Both 1280 px desktop and 390 px phone screenshots go to
`e2e/screenshots/agent-email`, or `AGENT_EMAIL_SCREENSHOT_DIR` when set.

The API and worker suites own authorization, real sender screening, Jev
screening, receipt processing and embedding safety. This deterministic browser suite proves rendering and request
wiring; it makes no provider calls and does not claim real SES delivery.

Hosted `email_send` approval uses the existing canonical `MailApprovalForm`,
loading only the exact live-entitled frozen draft. A separate local headless
journey checks full recipients/body, Send and Cancel, rejected draft reads, and
the decided card that replaces the form at both widths. It also opens a reviewed text file
in the shared viewer and downloads its exact bytes with the viewer's token.
Run `pnpm --filter @nessie/admin test:e2e:agent-email-review` headless locally.
The render-free approval wiring and seven-locale notice regressions run through
`pnpm exec turbo run test:agent-email --filter=@nessie/admin`.
Run the local-only retained-data failure rendering regression with
`node scripts/run-tests.mjs ui test/mail-approval-failed-read.test.tsx` from `admin/`.
The frozen-draft API regression refuses wrong-team or unpinned readers, missing
or removed files, mismatched approval hashes and changed frozen file hashes.
An unsuccessful full-draft reread hides retained fields and attachments and
disables Send; Cancel remains available.
Cancel resolves the existing
rejection endpoint; it does not create a conversation message or new inference.
