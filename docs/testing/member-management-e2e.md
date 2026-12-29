# Member management browser evaluation

The member, overlay and app connection fixtures share the Admin origin.
Keep their viewers in memory and their API calls inside the fixture.
In fresh browser contexts the runners check that unrelated preferences
and drafts survive, and that the fixture creates no browser sign-in.
Exercise the signed-out roster, the signed-in roster and both invitation
directories. Also check New message with the keyboard open and the
outside-press menu. Never seed an account to run these cases.

## Guest projects

At 390 and 1280 px, open `/e2e/member-management/index.html?fail=guests`.
Choose Invite people → Invite a guest. The failed read offers Retry, and
Send invitation stays disabled. Retry keeps the address and shows First
proof and Launch. With `fail=guest-empty` there is nothing to share.
The same guard applies to keyboard submission.

The `guest-recovery.mjs` journey uses `fail=guest-refresh` to refuse the
second read while First proof is checked. After Retry only Launch is
offered. Sending requires a new selection and the single mock invitation
must contain only Launch and target Design. Repeat from the Guests tab
with Change projects or Remove open. A failed read closes the dialog and
Retry does not reopen it. With `fail=guest-left` the next successful read
removes Robin from the list and closes the dialog without a write.
With `fail=guest-projects` a refresh withdraws both projects from the
invitation choices. Changing Robin’s projects still shows Launch because
Robin already has it. Saving must retain Launch and omit First proof.

For iOS and Android use the tablet Admin fixture with
`ADMIN_NATIVE_GUEST_RECOVERY=first`. From Members open Invite people →
Guest and retry the initial read. Repeat with `empty` for no choices.
With `ADMIN_NATIVE_GUEST_RECOVERY=refresh`, choose First proof and trigger
a credential refresh while the form stays open. Retry the failed read,
choose Launch and check that the local fixture accepts only Launch.
From a fresh fixture open `/admin/people?tab=guests` and trigger the same
refresh with a confirmation open. No confirmation should survive Retry.

## Automatic access and roster recovery

In `/e2e/form-validation-settings/index.html?surface=automatic`, submit
an empty email domain. Check that the field is required and no request
is made. Submit `non-domain`, an email address, `co.uk` and a personal
email provider in turn. Each refused name should stay in the field with
a linked explanation. Correct it to `Studio.Example.test` and check that
`studio.example.test` is waiting for DNS. This fixture holds all data
in memory and makes no DNS requests. On iOS and Android, simulate a
400 `AUTOMATIC_MEMBERSHIP_DOMAIN_REJECTED` response under People →
Automatic team access after sign-in. Editing the value should clear the
field error, and a successful submission should reload the domain list.

Append `&review=1` to the automatic access fixture. At 390 and 1280 px,
open the switch for `studio.example.test` and check that the dialog
names Design. The runner changes a progress count, then replaces Design
with Studio. Only the second refresh should close the dialog. Open it
again to check the new team and cancel. Pause automatic access and
simulate another admin pausing it first. The dialog must close. Open
Remove domain, refuse the refresh with 403, then retry the read. The
controls should return with no dialog and no writes. A fresh activation
must send one request for the reviewed domain. Use the same responses on
iOS and Android during a reconciliation poll. A failed read must leave
only the error and Retry, without the previous settings or confirmation.

Open `/e2e/member-management/index.html?signedIn&scope=team&fail=organization-read`
and repeat with `fail=teams-read`. The first visit reports a problem loading
organisation access. The second names the team list. At 390 and 1280 px, the
member-management journey checks that Retry repeats only the failed read and
the Design roster loads only after both reads succeed. On iOS and Android,
refuse the current organisation read or the teams read once in People, then
retry. The messages and selected team should match the web page.

The current-team journey verifies both a seat-payment refusal and a missing
billing-setup refusal on Resend in both
team and organisation rosters at desktop and phone widths: the dialog stays open,
no sent toast appears, and only a billing manager gets the recovery doorway.
The UOA setup code survives the API relay as BILLING_SETUP_REQUIRED and asks
to add or update a payment method, distinct from an outstanding seat payment.
The resend journey follows Billing, uses Back and reopens the pending invitation.
The same cases cover a billing refusal without a detailed reason: the notice
asks managers to review billing without claiming an unpaid seat or missing card.

The current-team journey also submits an invitation against a fixed seat cap.
On desktop and phone the refusal keeps the draft, explains the limit and lets a
billing manager open Credits and billing. The same journey covers a known outstanding seat payment and a billing refusal without a detailed reason. The latter does not claim that a card is missing. A member without billing access sees only a neutral request to contact their administrator. Card and payment details are hidden. Organisation billing authority also applies when inviting into another team in the same organisation; the selected team does not narrow that financial authority.

`pnpm --filter @nessie/admin test:e2e:invite-current-team` is the focused
desktop and phone check for the invitation dialog. It records the fixed team
in the organisation request and the named team in a team roster request, and
saves the open dialog and pending invitation in `e2e/screenshots/member-management/`.

`pnpm --filter @nessie/admin test:e2e:member-management` renders the real
People roster and its facades against a stateful, in-browser UOA boundary. It
never contacts UOA or sends email. The fixture answers the people read model
(`GET /api/people`, with each person's teams on the organisation's roster) and
records every write by its path and the team it named (`?team=`). It proves
desktop and phone flows for role changes, organisation activation, team
removal, adding an existing organisation member, invitations (including an
organisation invitation to the current team without a team picker, and a same-email, same-team
resubmission sent through to UOA), explicit resend and cancellation, team
access, live permission withdrawal, request refusal and list refreshes.
Member details save as they change: choosing a role writes it at once,
pressing a team's switch writes the member's teams, a refusal draws the
control back to what UOA holds and is said on the dialog's one status line,
and the dialog has only Close.

A team roster is a named team: every team-scoped write carries it, and the
confirmations name it ("Ondřej Novák is now in Design."). `?otherTeam=1` shows
a team the viewer reads without working in it — its roster read, a role
change and an invitation all name that team. A team's roster runs signed out.
The organisation's roster is handed no team and always carries a session, so
its invitation form sends to the working team that session names.
`&signedIn=1` gives the fixture a session on an instance with automatic
team access switched on: on that other team the Automatic team access tab is
offered, its rules read and the repair of its own rule both name the team, and
the working team's rule is not shown under its name. The working team's repair
names its team too.

Each action that closes its dialog — adding an existing member, sending,
resending and cancelling an invitation — is confirmed by a toast in the shell's
one polite live region (`ToastProvider`, which the fixture mounts around the
roster), and the runner asserts its wording: who, and where. A refused send
keeps its dialog and draft and confirms nothing. It also seeds one failed automatic-membership grant and proves
the unread shared bell item opens the precise rule, focuses its Re-authorize
control, and submits that repair. UOA remains the authority for the atomic
one-actionable-invitation rule; the fixture retains one pending row after that
second submission.

The pending-approval case deliberately exposes no resend, cancellation, or
approval decision. An invitation awaiting UOA approval has not been sent, and
approval belongs to UOA's organisation approval workflow rather than Nessie's
member roster.

At both widths, the signed-in team roster exercises inherited Finance access, an
explicit personal allow and restoring inheritance. A restricted member follows
a Finance deep link, reads the denial, returns to Channels and opens Docs and
Dev. The fixture supplies session and roster responses. For the PostgreSQL
authority and payroll checks, export the isolated `DATABASE_URL` and run
`pnpm exec turbo run test:team-section-access test:finance-payroll-records --filter=@nessie/api`.

Run this fixture manually through the existing managed API/admin lifecycle;
the runner opens the fixture on this worktree's admin port
(`admin/e2e/navigation/lib/config.mjs`, `NAV_E2E_ADMIN_PORT` to move it), and
it retains screenshots in `e2e/screenshots/member-management/`. An explicit manual preview build sets
`NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE=1`, making the fixture a Vite preview
entry. Ordinary production builds omit that entry; Turbo includes the flag in
the admin-build cache key so those two artifacts cannot be reused for each
other.

The same manual preview build sets
`NESSIE_APP_CONNECT_SCOPE_E2E_FIXTURE=1` for its isolated App connection
scope fixture. It follows the same preview-only and cache-key rules.
