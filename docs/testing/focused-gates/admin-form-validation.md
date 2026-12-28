# Admin form validation

[Focused verification gates](../focused-gates.md#admin-form-validation).

For shared field errors and invitation validation, run `node
admin/e2e/member-management/validation.mjs` against this worktree's admin dev
server with `NESSIE_MEMBER_MANAGEMENT_E2E_FIXTURE=1`. The headless journey covers
empty and malformed email in team and organisation invitations at desktop and
phone widths; it saves screenshots under `e2e/screenshots/form-validation/`.
Pass `--before` against the pre-validation revision to assert native validity
without expecting the inline error. The current-team People baseline is
`075bae7455`; its fixture has no organisation team picker.
Run focused `@nessie/admin` UI tests locally, and `pnpm lint:translations` for
the error copy. See [the design system](../../standards/design-system.md).

Use the synthetic theme preview in `admin/e2e/form-validation-settings/run.mjs
--surface=theme` at 1280 and 390 px. Choose Organisation, enable Make default
and switch the fixture to team-only access. The dialog must close after
the preview request with no upload. Reopen it, preview for the team and
restore both choices. Taking away organisation access again must preserve
the team preview and default switch. The one upload goes to the team.
Losing all upload access closes the next preview. Restoring permission
does not reopen it. All requests stay in the fixture.

Use **Invite by email** in the invitation method strip or, when it collapses,
in **How to add someone**. Both layouts must open the same email field.
The member roster journey (`node admin/e2e/member-management/run.mjs`) checks
read-only team and organisation rows and their empty states. In both scopes,
`?fail=second-role` accepts Admin, refuses the return to Member once and then
accepts Retry. The field must show Admin after the refusal and Member after
retrying, including when the record reopens.

On a key-only installation, open GitHub in Apps. The project link should
lead to Projects and the instructions should name **Board settings → Connected
sources → Connect a source**. No sign-in below the instructions is required.
Check **Connected accounts → Project tools** for the same destination.
`admin/test/integration-copy.test.ts` checks the translated labels on all four
board integrations. No account or key is needed.

In `node admin/e2e/app-connect-scope/run.mjs`, choosing **A project** again
must retain the existing project. In `held-audience.mjs`, the synthetic
Edit audience save holds the response. Wait for the exact PUT and the
disabled field to render. The account label, audience picker, recipient
input, Save and Cancel must all be disabled before releasing the response.
Reopen the connection and check the updated label, Morgan Rivers, enabled
Save and the single custom audience payload.
The fixture and its catalogue admit an in-memory team before mounting the
dialog. In a fresh browser context, opening the GitHub offer, expanding
the third-party apps, viewing the Gmail card and opening the catalogue
must leave the Admin sign-in storage keys absent. Reconnect
must request the expired account once and show **Add the key** before Close.
The Asana step blocks the provider popup and closes the review before continuing.
With `?connector=asana&view=mandatory&failAppRead=1`, opening Stripe refuses the
first app read. **Retry** must open the Stripe review without connecting an account.
Closing it keeps all three required actions. On iOS and Android, check the same
refusal at `/settings/apps/:appId` with a stubbed response and the native retry control.

For the app listing itself, `?view=detail&connector=asana&connect=true&failAppRead=1`
returns a 503. Choose **Retry**. It reads Asana again and opens the review once.
Cancel it and check for exactly two reads and zero writes. `failAppRead=404`
shows the unavailable listing without Retry. With `failAppRead=gone` the
fixture refreshes to 404 while the review is open. The listing and dialog
must disappear together. The router test in `apps-back-to-catalogue.test.ts`
also leaves a failed Connect link for another app and checks no review follows.
On iOS and Android check the existing detail error and retry states for a failed
initial read, and the empty state after a 404.

For **Remove all accounts**, use only the in-memory fixture at
`?view=detail&connector=asana&accounts=partial`. The first removal succeeds
and the second fails. The confirmation closes. Only Waiting project account
remains, with an error. Confirm again. The two attempts together must send
exactly three DELETEs, for the first account, the second and the second again.
With `accounts=stale` the intervening read fails once. **Retry** only reads
the list. With `accounts=replaced` or `accounts=restricted`, refresh the
fixture while the confirmation is open. The account or its permissions
change. The confirmation must close without a write and stay closed when
the original list returns.

On installed iOS and Android, use the local tablet fixture with
`CLIENTS_NATIVE_FIXTURE=0 ADMIN_NATIVE_FIXTURE=1 ADMIN_NATIVE_ACCOUNT_RECOVERY=1`
at `/admin/apps/studio-accounts?tab=accounts`. Confirm removal of Design and
Studio. Only Studio should remain after the refusal, even before a manual
refresh. Confirm again. The Accounts tab should disappear. The fixture
refuses any repeated removal of Design with 404.

In the same journey, `?view=board-source&fail=projects`, `members` and `boards`
refuse one read in the Apps board picker. Open **Use GitHub as a project board
source**. **Retry** repeats only the failed read. No boards are fetched for a
project until membership succeeds. Other eligible boards stay available.
Only the successful empty response (`state=empty`) shows **No projects yet**.
The fixture makes no provider requests. On iOS and Android, verify the existing
retry in Apps when either the projects or the chosen project's boards fail.

Run `node admin/e2e/news-validation/run.mjs` at the repository root for the
1280 and 390 px web announcement editor checks. They cover missing headers on
new and existing articles, oversized images, failed deletion, visibility
changes during a pending save, and retry after refusal. An upload or
publication failure after creation must reuse the draft ID. The browser
journey intercepts image uploads and the fixture records each write locally.

Run `node admin/e2e/navigation-forms/run.mjs --surface=news` to check a
direct link to Article 26 without a tab parameter. After a failed first read,
Retry must open the editor. A temporary outage keeps the unsaved header.
A refusal closes the editor and a later outage cannot reopen it. Restoring
access reloads the saved article. Close returns to its page in News.

Run `node admin/e2e/form-validation-settings/run.mjs --surface=status-list`
for the standalone Status page and its section in Profile. A refused read
must not offer Quick add against an unknown list. Retry, choose In a meeting
and check that the existing status is activated once. The refused refresh
keeps the row and disables changes until Retry succeeds. Compare `&list=empty`.

Use `--surface=status-edit` to check a refused label change and a refused
automatic end time. Retry must restore the new value in the field, and
leaving it must not send another change. With `&save=hold`, change the
label from Focused to Writing and back while the first request is pending.
The runner releases the request and checks both writes in order.
With `&remove=partial`, remove Studio mornings. Monday succeeds, Tuesday
fails and the refresh also fails. Remove the remaining Tuesday and Wednesday
and check that the four requests target Monday, Tuesday, Tuesday, Wednesday.
On iOS and Android set `ADMIN_NATIVE_FIXTURE=1 ADMIN_NATIVE_STATUS_RECOVERY=1`.
Open Focused under Status and remove Studio mornings. Retry the failed read,
check that only Tuesday and Wednesday remain, and remove those days.

Run the same journey with `--surface=status-visibility`. A running schedule
shows Active now while Manual activation is off. The account menu allows
Clear status only after a manual activation. Clearing it leaves the schedule
running. Check the same transition on iOS and Android with the local Account
fixture (`ANDROID_CHANNELS_FIXTURE=1`, `ANDROID_WORK_FIXTURE=1`,
`ANDROID_WORK_SCHEDULED_STATUS=1`). Open the In the studio detail from
Settings to activate it manually, then clear that choice from Account.
The scheduled row must stay checked and must not send another clear.

On the web, add `&refresh=refuse` and choose Clear status in the mock account
menu. The clear succeeds, then the list fails to refresh. The account menu
keeps Edit statuses but hides the stale selection. Retry on the detail page
must restore the scheduled status with Manual activation off. Check for a
single clear request.

In `GET /api/v1/identity/statuses`, `isActive` means an unexpired manual
choice. Only the status shown in presence has `activeNow`. A manual choice
wins over running schedules. When schedules overlap, the earliest created
status wins, with its ID breaking ties. `api/test/user-statuses.test.ts`
compares list, individual read and presence across expiry and input order.

Run `node admin/e2e/form-validation-settings/run.mjs --surface=status-schedule`
to check the web weekly picker in Los Angeles time. Monday through Friday
must correspond to days 1 through 5. When the fixture refuses Wednesday once,
retrying must send Wednesday through Friday only, as on iOS and Android.

The Comms mailbox validation journey uses the real connection dialog and its
mocked API at 1280px and 390px. Run
`pnpm --filter @nessie/admin test:e2e:comms-validation`; set
`FORM_VALIDATION_MODE=before` against the pre-change revision and `after` on
the changed revision to capture matching empty address, password, and server
states. Set `FORM_VALIDATION_SHOTS_DIR` to keep each capture set outside the
checkout. The old address step disables Continue while empty, so its Before
capture shows the untouched form; the password and server Before captures
show the empty submit attempt. The updated address step captures the inline
error after submit. For the other actual Comms forms, run
`pnpm --filter @nessie/admin test:e2e:comms` with `COMMS_SHOTS_DIR` set to a
directory outside the checkout, `pnpm --filter @nessie/admin test:e2e:finance-cards`
for the Xero own-app connection, `pnpm --filter @nessie/admin test:e2e:crm-records`
and `pnpm --filter @nessie/admin test:e2e:crm-profiles` for CRM field and object
definitions, `pnpm --filter @nessie/admin test:e2e:comms-import` for the sheet
and list flows, `pnpm --filter @nessie/admin test:e2e:newsletter-signup` for
consent, and `pnpm --filter @nessie/admin test:e2e:clients-sms` for first SMS
and email messages. These existing journeys now capture the empty submit states
at 1280px and 390px where their fixture already exercises both widths. Set
`FORM_VALIDATION_EXPECT_INLINE=0` on the base revision to capture the matching
pre-change state without assertions that require the inline errors; set it to
`1` or omit it on the changed revision. Each suite has its own `*_SHOTS_DIR`
environment variable, and screenshots should stay outside the checkout. These
suites are local only and never run in CI.

`pnpm --filter @nessie/admin test:e2e:crm-definition-validation` checks the
DeepCRM record type required fields and nested JSON property key/label errors
at 1280px and 390px. It asserts invalid attempts make no fixture writes. Set
`FORM_VALIDATION_EXPECT_INLINE=0` on the 30f9 baseline to capture the native
browser validation state; the final runner asserts inline error and ARIA state.

Residual Comms submit validation is covered by the same paired desktop/phone
journeys: `test:e2e:connected-mail` checks an empty recipient before sending,
`test:e2e:crm-profiles` checks a malformed URL in a typed CRM field,
`test:e2e:clients-sms` checks an empty and zero prepaid amount,
`test:e2e:newsletter` checks empty campaign, duplicate and template names,
`test:e2e:newsletter-signup` checks empty signup-form and challenge settings,
`test:e2e:contact-forms` checks an empty contact-form name, and
`test:e2e:index-consistency` checks the empty feedback title and details.
Each journey uses `FORM_VALIDATION_EXPECT_INLINE=0` on the base revision and
the default inline assertions on the changed revision; its suite-specific
`*_SHOTS_DIR` variable keeps paired screenshots outside the checkout. The
signature details form has no required fields or native constraints, and the
import mapping form uses custom mapping status with plain controls, so neither
has an empty-submit screenshot state to add. These are local-only journeys.

## Custom app connection method

The local `test:e2e:app-transport-recovery` journey opens Manage at 390 and
1280 px. On an existing fixture server, run the exported `verifyTransportRecovery(page, origin)`
from `admin/e2e/app-transport-recovery/recovery.mjs` in a fresh tab at each size.
On `/e2e/app-transport-recovery/index.html`, `?fail=read` refuses the first read
and `?fail=refresh` refuses the refresh after choosing Streamable HTTP.
Both hide the address and selector until Retry succeeds without a write.
With `?fail=save`, the first HTTP save fails. Legacy SSE returns until Retry
saves HTTP. Check that the selector shows HTTP as soon as Saved appears,
both before and after releasing the delayed query notifications. The two
requests must both be HTTP. The held cases choose HTTP and then SSE before HTTP finishes.
The runner releases HTTP and delays its refresh past the second response.
With `?hold=1&fail=reverse`, check HTTP after refusal, then Retry and reopen
to confirm SSE. With `?hold=1`, the return to SSE succeeds immediately.

For the installed iOS and Android apps, use the tablet fixture with
`ADMIN_NATIVE_FIXTURE=1 ADMIN_NATIVE_TRANSPORT_RECOVERY=1`. Open
`/admin/apps/studio-test?tab=manage`. Retry the initial read, select HTTP and
return to SSE within 3.5 seconds. The failed second write must show HTTP.
Retry, leave Manage and reopen it. Confirm SSE and the same server address.
The stub accepts only the three method-only requests in that order.
