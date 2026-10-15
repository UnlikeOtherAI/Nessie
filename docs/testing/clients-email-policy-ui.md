# Email agent policy in the existing Clients controls

The owning setup surface is the shared email account's Agents section at
`/comms/accounts/:id`. The in-context status lives in the Clients conversation
header. Both explain that an agent prepares work and a person presses Send.

Email offers **On request** and **Draft**. A retained `auto` row is presented as
Draft without saving on read or reload. Explicit reauthorization sends Draft for
only the chosen agent; another agent's setting is left intact. The header says
that the agent is drafting, uses **Resume drafting**, and retains the existing
Review doorway to the human Send/Cancel form. Meta, SMS and the other non-email
providers retain their automatic choices and presentation. Mailbox Folder actions
continue to route inbound work to an agent; their permission hint states that
sending and approval permissions are unchanged. The configured customer question
selector and shared answer card separately explain the one exact original-customer
reply consequence without another Send. See [customer questions](clients-questions.md).
The hosted agent email permission
already explains its human Send/Cancel boundary. Google account standing grants
are presented as Calendar assistance. New grants require active, granted and
unblocked calendar writes; existing rows keep Edit/Revoke when unavailable.
New-note starters describe calendar actions; retained grants and a person’s
saved notes are never rewritten on read.

The focused pure admin gate is `DATABASE_URL=… pnpm exec turbo run
test:clients-email --filter=@nessie/admin --concurrency=1`; ordinary admin units
also cover it. It checks provider choices, legacy presentation and all seven
locales. Run the normal prerequisite build closure through Turbo first when
using an already-built `--only` gate. UI rendering never runs in CI.

Run `pnpm --filter @nessie/admin test:e2e:clients-email` headless at this
worktree's fixed API/admin ports. The controlled browser fixture covers 1280px
and 390px: new Draft enrollment, retained Auto displayed as Draft with no
unsolicited writes, explicit row-scoped reauthorization, On request, and
non-email automatic controls. It also verifies legacy email on/working/paused/
awaiting-review wording and unchanged Meta **Resume auto replies**. Screenshots
and logs belong outside worktrees. These fixtures prove the UI; provider
admission and human-only email dispatch are separate backend gates.
