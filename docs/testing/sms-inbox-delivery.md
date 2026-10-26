# Inbound SMS delivery and sender authority

Twilio verifies delivery; UOA decides whether a sender may invoke an agent.
These are separate decisions. A signed callback or authenticated regional
history read can deliver a text to its allocated recipient without giving the
sender a UOA subject, membership, contact identity or model run.

Team texts appear in the existing Clients SMS inbox and reader. The selected
team's live UOA entitlement controls its list, counts and message reads.
Personal passive texts appear in `SMS · <sender>` conversations in the owner's
existing selected-team Personal Assistant home. They have no human author ID
or agent author; the feed labels them with the provider sender address. The
owner's private channel remains the access boundary. No new identity store,
inbox application or navigation surface is introduced.

SMS admission signs the selected team's bound UOA organisation and team IDs,
not the local tenant UUIDs. An admitted response must match those exact UOA
references before becoming local routing evidence. An unbound team fails
closed. Existing UOA receipt verdicts remain immutable; a historical denial
can gain a passive inbox projection, never a later human identity.

Branded senders and short codes remain denied for UOA phone admission. They
never queue a reply, refusal notice, CRM suggestion or agent wake. SMS dispatch
also refuses their non-E.164 destination before claiming paid work; the reader
does not offer Reply. An ordinary unverified phone number is delivered passively
and retains the existing bounded prepaid verification notice. A UOA-admitted
ordinary sender retains the existing live admission and responder checks.

## Automatic recovery

The worker retains its 30-second number recovery sweep. The first history sync
with inbox delivery version 1 rereads the active allocation; later syncs retain
the overlapping cursor. Every message still needs exact account, destination,
provider creation-time interval and immutable allocation attribution. Unknown
numbers and ambiguous allocation boundaries remain refused.

A second bounded pass finds receipts whose inbox projection is absent, even
when the former sender-admission gate already marked them processed. It queues
an idempotent receipt recovery job. The normal receipt worker projects and
publishes its content-free invalidation; publication failure retries that job.
Missing projections receive at most one fresh repair job per hour, so exhausted
attempts do not prevent recovery after a later fix or block the next batch.
Recovery preserves the original receipt, `processedAt`, sender verdict and
message ID. It never resets or deletes a failed item, reapplies opt-out events,
wakes a model or sends an SMS. Unique provider-message and private-message keys
plus endpoint locks prevent duplicates when webhook, history and recovery race.

Receipt owner references must still match the allocation. Retired allocations
remain withheld. Personal-owner changes currently mutate the allocation, so
provider-only history older than the last owner change lacks historical owner
proof and is not assigned to the new owner or a subsequently shared team.
A missing private PA home reports `PERSONAL_SMS_INBOX_UNAVAILABLE` and retains
the original receipt for retry. These are unavailable messages, not proof of
successful delivery.

## Focused verification

Export an exclusive migrated `DATABASE_URL` and `TZ=UTC`, then run
`pnpm exec turbo run test:sms-inbox --filter=@nessie/team-admin
--filter=@nessie/api --filter=@nessie/admin --concurrency=1`.
The gate covers ordinary admitted and unverified numbers, branded and short-code
senders, signed callbacks, unknown destinations, selected-team authorization,
personal privacy, reallocation, concurrent dedupe, processed-denial replay,
regional verification and suppression of automatic replies. Provider payloads
and message text are synthetic. Native builds are outside this change's scope.

Rendered evidence uses the actual Clients inbox/reader and PA conversation at
1280 and 390 pixels with synthetic messages. Production verification compares
Twilio's regional inventory, webhook configuration, MessageSids and counts with
receipts and readable projections. Never print real message bodies or codes.

Run the local headless journey with the existing SMS mock API and ordinary
Vite dev server: `node admin/e2e/clients-sms/inbox-delivery.mjs`. Set this
worktree's fixed `NESSIE_API_PORT`, `NESSIE_ADMIN_PORT`, an external
`SMS_SHOTS_DIR`, and `CHROMIUM_PATH` if no bundled Chromium is installed.
Use `SMS_INBOX_PHASE=before` with the base UI revision for matching evidence;
`--personal-only` narrows a debugging run. The personal reader is newly
reachable, so its Before counterpart is the existing PA Conversations surface
without that passive conversation. These controlled HTTP/WS fixtures prove
rendering and navigation; the focused database gate proves authorization and
provider processing. The browser journey never runs in CI.

On 26 October, revision `efb46d5334` passed 40 team-admin, six API and one
admin focused tests with zero skips on Minis against an exclusive migrated
pgvector database. Dependencies and the worker were built on Maxis with
the same source inputs: 33 Turbo build tasks and 38 API/worker/shared-package
typechecks passed with one compiler at a time; the admin typecheck had already
passed on its unchanged inputs. The
cross-host SSH database tunnel had exceeded the ordinary five-second Prisma
transaction deadline, so database execution moved beside that database;
production transaction limits were unchanged.

Both headless journeys passed on Minis. The [18 screenshots](sms-inbox-delivery/screenshots/)
cover the team inbox, branded reader, short-code reader and private PA doorway
at both widths, plus the newly reachable private reader. Before uses
`c922aa8a01`; After uses the final implementation's UI sources. The PR embeds
every image in journey order and records final required checks and production
recovery counts.
