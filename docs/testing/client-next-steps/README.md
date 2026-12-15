# Client next steps verification

The owning home is **Clients → Tasks**. Each CRM record’s **Next steps** section
opens the same list for that record. The reminder opens its exact Task.

These captures use synthetic Harbour Workshop, Alex Example and Maya Example
fixtures. They contain no production CRM data. Chromium ran headless on Maxis
at 1280 × 900 and 390 × 900, with Europe/London timezone and the same theme.
The Before app source is `df1b77bf669dbc60455c9e101c9a50061d2c8801`; the After
source is `1be0d40e1f0943a70cbf54717bb97f10603ca703`. The base was checked out
in the owned integration QA worktree and its browser dependencies built from
that revision. The final lint-only line wrapping changes no rendered state.

## Journey and screenshot inventory

The existing Clients menu, company record and phone sections menu have matching
Before/After captures. Every Task/reminder state below is a new state with **no
prior equivalent** in this workflow. A dash means that control is not rendered
at that viewport. The phone uses the Alerts page; the desktop also has a bell.
Embed every applicable image in the final PR, with these state/device labels.

| State | Before desktop | After desktop | Before phone | After phone |
| --- | --- | --- | --- | --- |
| Clients menu and Tasks doorway | Before 1280 | After 1280 | Before 390 | After 390 |
| Company record and Next steps doorway | Before 1280 | After 1280 | Before 390 | After 390 |
| Phone record sections menu | — | — | Before 390 | After 390 |
| Company next steps: loading | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Company next steps: empty | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Company next steps: saved actions | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Create form | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Create: due and separate reminder | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Create: reminder disabled | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Create: save failure | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Saved Task | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Reschedule: optional reason and new date | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Saved reschedule and history | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Cancel: blank optional reason | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Cancelled Task and history | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Tasks home: Mine | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Tasks home: overdue | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Tasks home: one assignee | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Completed Task and history | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Failed Task and history | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Tasks home: history | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Saved Task without reminder | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Filtered empty page with Next | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Later page, reload and Previous | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Generic reminder on Alerts page | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Desktop reminder bell | No prior equivalent | After 1280 | — | — |
| Reminder opens exact Task | No prior equivalent | After 1280 | No prior equivalent | After 390 |
| Tasks load failure and Retry | No prior equivalent | After 1280 | No prior equivalent | After 390 |

## Server and chat evidence

On Maxis, an exclusive migrated PostgreSQL database and the standard hosted test
encryption ring were exported. Turbo `test:client-tasks` passed 14 API and 14
worker tests with zero skips. The gate covers current CRM admission, selected
team/assignee/project access, private cursor boundaries, all 205 pagination
rows, optional reasons, same-request concurrent creation, reschedule/cancel
races, stale reminder versions, generic alert disclosure, absolute queue
scheduling after transaction delay, exact queue eligibility and explicit
London summer/winter offsets with preserved reminder lead time. Human DeepCRM
read/create tests preserve the caller’s assurance custody reference.

`test:client-tasks-chat` passed five ordinary human messages and 20 real Task
tool calls. The agent resolves a company name and person from admitted tool
results, creates the project-owned Task, reschedules with a reason, moves it a
week while preserving reminder lead time, requests a near-term reminder, then
cancels without a reason. Readback proves one Task, four retained queue receipts
and cancellation. One near-term reminder is claimed and acknowledged by the
normal PostgreSQL queue consumer and produces the recipient-private alert;
handler retry/idempotency checks exercise a second alert generation. No
outbound endpoint or endpoint grant exists in the fixture.

This uses scripted inference, a synthetic CRM read service and local fixture
identity admission. The worker, HTTP transport, API sponsor, Task service,
PostgreSQL queue and alert storage are real. It proves that pipeline’s contract;
it does not prove live-provider language reasoning or signed-in production.
No SMS, email or customer message is sent. No HubSpot record is changed.

The final affected-package typecheck gate passed 42 Turbo tasks. The final phone row and closed-status changes passed the admin’s 13-task typecheck gate. Scoped ESLint, translation,
navigation, test-glob and migration checks passed. Native inputs are unchanged.

The existing `test:e2e:crm-records` journey also passed all four synthetic
HubSpot/DeepCRM desktop/phone cases, covering record creation, field saves,
conflicts, confirmations, refusal/retry, person sections and redaction.

The local browser command is `pnpm --filter @nessie/admin test:e2e:client-tasks`.
The server commands are Turbo `test:client-tasks` on API/worker and
`test:client-tasks-chat` on worker, with `DATABASE_URL` exported. These browser
fixtures stay out of CI. Signed-in native/provider acceptance remains a separate
post-deployment check.

The integrated Maxis acceptance passed the Task server and full chat gates,
22 document workflow tests, 64 extraction tests, and both headless Task and
document preview journeys. No database cases skipped. The final browser and
Markdown lint checks also passed after the integration lint-only edit.

The Task gate includes the live-requester tool inventory: `clients_tasks` needs
its explicit grant and a live human turn, stays off the Personal Assistant arm,
and cannot borrow a requester from unattended identity delegation.
