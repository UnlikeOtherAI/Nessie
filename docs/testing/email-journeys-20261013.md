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
- Times below are Europe/London; mail provider timestamps may show UTC.

## Live results

| Case | Result | Evidence and remaining work |
| --- | --- | --- |
| Shared mailbox delivery | PASS | A Nessie-composed message from hello@deepwater.live reached all 15 registered hello/support/sales mailboxes across nessie.works, deepwater.live, deeptest.live, salesnerd.live and unlikeotherai.com. Subject independently found in each mailbox-specific list; sender, recipients and body opened on hello@nessie.works. One sender mailbox needed a reload to refresh its cached list. |
| Manual decisions agent setup | PARTIAL | Agent created; direct Flash persisted after reload; mailbox read/search and access granted; whole-mailbox No action, INBOX Scribe, Sent No action saved. Incoming decision at 21:17 arrived, but baseline document remained unchanged. Shared actions currently save without creating an executable wake; repair awaits deployment and retest. |
| Project Docs doorway | FAIL | Project Docs showed zero items; New → Space closed without action. Global Docs → project could create and publish the canonical document. Delegated canonical-resolution repair has passed local rendered tests; live retest pending. |
| Natural Designer setup | BLOCKED | First short request failed on inherited OpenRouter connection. Direct Flash was selected through Settings, saved and verified after reload. Retry progressed, then failed on admitted-document reauthorization; repair and retry pending. |
| Support escalation and threaded reply | BLOCKED | Agent bound to verification project's email-support channel by PA. Mailbox action selector excludes it despite granted mail access. Direct Flash saved after inherited model billing failure. Full question → channel answer → original-sender reply remains unverified. |
| Natural PA watcher setup | PARTIAL | Short request created one active recurring task, verified by PA on retry. A Send card was produced. Later document-based instruction amendment failed on admitted-document reauthorization. Allowed request from hello@deepwater.live at 21:34 and matching negative control from hello@deeptest.live at 21:35 both reached Business email. Correct selective response and delivery remain unverified. |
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

## Verification boundary

Successful receipt, configuration saves, source tests and agent claims do not
pass a complete workflow. Each awaiting repair needs an independently verified
live output: published document change, original-thread email delivery, and
no response to the disallowed sender. Preserve pending runs and provider mail;
do not clear them to make recovery appear successful.
