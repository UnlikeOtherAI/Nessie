# Email journeys — 13 October 2026

This requested evaluation uses the signed-in Nessie UI at
`https://app.nessie.works`, selected team UnlikeOtherAI, with fictional mail
marked `EJ-20261013`. Product setup, mail sends and reads use clicking and
ordinary agent conversation. Repository repairs are delegated separately.
Other capability-guide sections are out of scope.

## Scope and evidence

- Project: Email Journey Verification (`a8799158-3799-4cb8-838d-065376853b6f`).
- Manual agents: Email Decisions Scribe and Email Support Verification.
- Conversation setup: the real Personal Assistant and Agent Designer.
- Model route selected and verified in UI: DeepSeek Flash through Direct DeepSeek.
- Test data: fictional Paper Kite launch date and support question.
- Screenshots: [evidence directory](evidence/email-journeys-20261013/).
- Mailbox-by-mailbox receipt observations: [transport receipts](evidence/email-journeys-20261013/transport-receipts.json).
- Times below are Europe/London; mail provider timestamps may show UTC.

## Pre-deploy live results

These findings are a pre-deploy snapshot, not final acceptance. The verified
production image revision was `2b83363ac4e9c82df351b03c76f40107a0c01464`.

| Case | Result | Evidence and remaining work |
| --- | --- | --- |
| Shared mailbox delivery | PASS | A Nessie-composed message from hello@deepwater.live reached all 15 registered hello/support/sales mailboxes across nessie.works, deepwater.live, deeptest.live, salesnerd.live and unlikeotherai.com. Subject independently found in each mailbox-specific list; sender, recipients and body opened on hello@nessie.works. One sender mailbox needed a reload to refresh its cached list. |
| Manual decisions agent setup | PARTIAL | Agent created; direct Flash persisted after reload; mailbox read/search and access granted; whole-mailbox No action, INBOX Scribe, Sent No action saved. Bound to General inside the verification project through Details → Agents. Incoming decision at 21:17 arrived, but baseline document remained unchanged. Shared actions currently save without creating an executable wake; repair awaits deployment and retest. |
| Standalone channel binding | FAIL | An earlier General reference pointed to the standalone channel, not the verification project's General. Adding the same-team Scribe there produced a generic failure: the service compared the hidden structural Channel.teamId with the agent's owning team. Actual project General (`e58039f3-a9ab-4414-83a8-4a4139704bee`) accepted the binding. Canonical scope and actionable error repair awaits retest. |
| Project Docs doorway | FAIL | Project Docs showed zero items; New → Space closed without action. Global Docs → project could create and publish the canonical document. Delegated canonical-resolution repair has passed local rendered tests; live retest pending. |
| Natural Designer setup | BLOCKED | First short request failed on inherited OpenRouter connection. Direct Flash was selected through Settings, saved and verified after reload. Retry progressed, then failed on admitted-document reauthorization; repair and retry pending. |
| Support escalation and threaded reply | BLOCKED | Agent bound to verification project's email-support channel by PA. Mailbox action selector excludes it despite granted mail access. Direct Flash saved after inherited model billing failure. Receiving mailbox already belongs to Clients: existing UI granted Helps when asked to the test agent, with its Clients tools enabled. Existing Support remained Drafts for approval. Full question → channel answer → original-sender reply remains unverified. |
| Natural PA watcher setup | PARTIAL | Short request created one active recurring task. UI confirmed the same trigger was amended to Every 1 min, despite a later admitted-document error. Allowed request from hello@deepwater.live at 21:34 and matching negative control from hello@deeptest.live at 21:35 both reached Business email. A reply card for the allowed sender appeared at 21:39; no negative-sender card appeared. It skipped the decision email as no reply needed. The update lacked document access and delivery remains unverified. |
| Card-only communication | FAIL | PA added redundant prose after Send cards and prepared a reply to a delivery check explicitly saying no reply needed. Shared prompt guidance repair pending live retest. |
| Cleanup | NOT RUN | User authorized removing own test agents/project/watcher after all journeys pass. Current failed evidence is retained; mailbox polling and routing must be restored during cleanup. |

## Conversation evidence

The realistic Designer first request was:

> Can you make me an agent that keeps our project decisions up to date from colleagues' emails?

The realistic PA first request was:

> Can you reply to emails from hello@deepwater.live with an update about Email Journey Verification? Only reply to that address.

The PA needed a natural follow-up to distinguish automatic new-mail handling
from a one-off draft. Earlier specification-heavy messages are setup evidence
only and do not count as realistic conversational-discovery passes.

Designer conversation: `149c8917-012a-4103-96a8-2398eaa3ac1e`.
PA conversation: `2b433d1b-9f48-4499-b1f5-f5e31dfd927f`.
The repeated PA error at 21:11 was message
`7d57b9eb-66c8-4bca-afdb-60a2198cd202`; the recovery investigation tied it to
`An admitted document version was revoked`. This is separate from the earlier
unusable OpenRouter connection and must not be reported as fixed by a model change.

The restored signed-in session again showed the Scribe's persisted Direct
DeepSeek Flash selection. The watcher remained active at Every 1 min. Its
existing Edit control saved Roll quiet runs into one status message; this is
configuration evidence, not proof of quiet agent behavior. A settings-only edit
also exposed next-fire phase loss, repaired in the shared timing contract and
covered by service and rendered phone/desktop tests.

The source review separately flagged the existing durable UOA profile mirror.
It is outside these email repairs; the API-backed refactor and data migration
remain in Phase 3 of the [SSO gap plan](../plans/2026-08-14-uoa-sso-gap-analysis.md).

## Verification boundary

Successful receipt, configuration saves, source tests and agent claims do not
pass a complete workflow. Each awaiting repair needs an independently verified
live output: published document change, original-thread email delivery, and
no response to the disallowed sender. Preserve pending runs and provider mail;
do not clear them to make recovery appear successful.

## 14 October source verification checkpoint

The common Email received builder, owner reply review and project-channel
question handoff are integrated. These source checks do not replace the pending
live outputs above.

- The actual shared trigger builder, conversation panel and trigger detail
  passed local headless checks at 390 and 1280 pixels. Evidence covers exact
  private conversation, discoverable missing mailbox access, preserved legacy
  watches, Inbox refusal, pending owner review, ten-minute activation, denied
  activation, Stop and a read-only dashboard. Forty-four screenshots are
  retained outside the worktrees.
- Canonical common setup passed API 17 and team-admin 21 database cases with
  zero skips, including an ordinary member reopening their own stamped source
  and another member's detail/history/list/activity refusal.
- Private automatic replies passed the real canonical setup, owner approval,
  trusted IMAP arrival, separate pending drains, actual PA tool admission and
  SMTP delivery. Each original received one reply across retry; ordinary chat
  remained separate. Old and later PA chat, private-mail document provenance
  and unrelated tools stayed withheld. Focused groups passed worker 36, API 1,
  team-admin 39, runtime 2 and header 1 tests with zero skips on Maxis.
- Customer question handoff passed 598 focused cases with zero skips in the
  direct local Minis session: API 25; worker Clients 192, mail controls 38 and
  conversation actions 257; team-admin Clients 23 and mail controls 21; runtime
  Clients 21, mail controls 10 and registry 11. The real intentional answer
  produced a fresh customer-purpose run and one original-thread SMTP reply.
  English/Czech phone and desktop controls passed headless verification.
- Follow-up Maxis gates passed 17 conversation-arrival/takeover, 44 mail-event
  and 39 consent cases with zero skips. A CI takeover failure was fixture
  synchronization: the old provider request is now observed before counting
  successor requests. Recovery behavior and original once-only assertions were
  retained.
- UOA's handling of temporary signing-key fetch failures was repaired in
  [Authenticator PR 113](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/113)
  and deployed at `0bd21cb71d9b429a0b521b9443a2354a68e5130d`. The Nessie browser
  resumed its signed-in session. No live provider outage was induced.

Combined local lint/type checks passed 80 Turbo tasks, and the final admin unit
gate passed 2,564 tests with zero skips. The final mailbox gate passed 38 tests
with zero skips, followed by the required explicit worker build on Maxis. The
final API mail-product gate passed 20 tests with zero skips, including three
manager role HTTP contracts. A conversation rename label exposed a raw key;
the owning header now passes its translator and the real header passed local
headless English/Czech checks at desktop, tablet and phone widths. Required
CI still needs to pass on the final integrated tree. After deployment, perform
Designer recovery before changing its
admitted baseline, then the fresh decision/correction, support answer and PA
sender controls. Cleanup remains conditional on successful live verification.

### Main integration policy checkpoint (not deployed or a live pass)

The reviewed merge with main `1059e73e` retains ordinary Clients email Draft/On
request and human Send, including legacy auto rows. The requested support
continuation is narrower: a colleague's intentional Share answer authorizes one
fresh, server-bound original-customer reply without another Send. Account/recipient
context and this consequence are visible before sharing. Current target/role,
grantor, monitor, staff entitlement, signed receipt fences, disclosure checks and
durable send claims remain required; generic runs/cards cannot borrow this scope.
Shared Email setup exposes Draft rather than an unrestricted automatic option.
Private PA exact-sender owner consent remains separate. Focused merged behavioral
and rendered gates are pending; this checkpoint does not change any live outcome above.

### Focused merged verification (not deployed or a live pass)

The latest-main merge includes `713dca08f`. On Maxis at `7f8264cfa`, API
questions passed 33 tests and mail-product passed 20; worker questions passed
37 and mail-product passed 40. All 130 passed without skips or cancellations.
The actual SMTP cases cover the original-customer Share-answer reply once,
same-key replay, retained protected-document provenance and the generic reader's
exact consumed human Send approval. Generic/copied kickoff authority and
post-share role, target, manager, staff and receipt changes remain refused.

Unchanged-input evidence is retained: runtime schemas passed 10 at `539d6f314`;
private replies, mail events and takeover/steering passed 36, 44 and 36 at
`3e7596e79`, all without skips. Headless desktop/phone evidence has 116 passing
screenshots across common Email setup, role/question controls, connected-mail
review and folder policy. The worker build passed all 33 tasks on Maxis.

`61bf6fc2b` only narrows the conditional automatic item's TypeScript literal;
rendered behavior and backend inputs are unchanged. The final admin typecheck
and required CI still need to close on the integrated tree. Production promotion,
the three live journeys and cleanup remain pending; no live outcome above is
upgraded by these local checks.
