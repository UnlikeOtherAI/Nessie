# Sentry issue triage

A Sentry webhook creates one native Bug per Sentry organisation, project and issue
on its configured board. Project slugs route to existing epics. Error text is
untrusted evidence; it never decides the destination or deduplication key.

## Home and setup

Use the agent's Schedule tab or Admin → Automations → Schedules and triggers.
Create a Webhook trigger for the agent, then choose Sentry under Webhook source.
Choose the Nessie project, a native board, its Bug type and one epic per Sentry
project slug. Destinations must be editable inside the author's selected team.
Connect Sentry in Apps with a project-shared read-only integration token and give
the agent access to its reviewed read tools. Personal OAuth results cannot be copied
into shared tickets. Enable Read Ticket and Update Ticket in Advanced → Access on the agent’s page.
For the official remote Sentry MCP server, its documented explicit-token transport
uses Authorization with the Sentry-Bearer prefix, not an OAuth Bearer token;
see [Sentry’s authentication guide](https://github.com/getsentry/sentry-mcp#remote-with-an-explicit-sentry-token).
Keep the trigger in a channel of its destination project. Instruct the agent to read
the supplied ticket ID and preserve its description when appending findings. Choose its
model on the agent page; DeepSeek Flash is sufficient for this setup.

In Sentry Settings → Developer Settings → Custom Integrations, create an internal
integration. Paste its client secret into the password field in Nessie and create
the trigger. Copy its Webhook URL back to Sentry and subscribe to issue webhooks.
The source cannot be changed after creation; create another trigger to switch it.
Client secret rotation uses Save client secret, independently of the draft.

New and regressed issues is the default. Every error event also needs the error
webhook subscription and Sentry Business or Enterprise. It increases delivery
traffic and database writes, not model calls for repeat events. Choose that mode
only where those receipt updates are useful. Nessie does not purchase a plan or
enable Seer. Limit the connected app's tool grants to the investigation required.

## Intake and cost

The public signed endpoint is POST /api/triggers/:triggerId/webhook. It verifies
Sentry-Hook-Signature as hex HMAC-SHA256 of the exact raw JSON bytes using the
integration's client secret. The bearer endpoint cannot bypass a configured
secret. SHA-256 of those bytes is the delivery key: changing unsigned request
headers cannot cause another dispatch of the same signed body.

Only bounded issue facts enter the durable job: provider issue/project IDs,
title, level, time, count and optional release/platform/event ID. Actor profiles,
request headers and exception locals are not copied. The issue link is built
from the configured Sentry organisation and numeric issue ID. Unknown project
slugs, unsupported actions and error events in new-issues mode are acknowledged
without a job or model run. Sentry regression is action unresolved with
substatus regressed.

UUIDv5 of the organisation, board and provider issue identity names the ticket.
The canonical task writers check its board, type, epic and current human
permission. Concurrent first deliveries converge on that ID. Later deliveries
update the purpose receipt line and preserve the investigation, state, priority,
assignment and epic, including human edits. A moved ticket is not silently moved
back to its original board.

One stable analysis delivery per trigger/issue starts the initial investigation.
Queued Sentry investigations drain one at a time, preserving each hidden issue
payload, captured author and delivery-to-ticket link while the agent is busy.
Regressions permit at most one follow-up per issue per UTC day. Repeated error
events and provider retries start no extra analysis. This is grouping, not a
fixed total spending cap: many distinct issues can each start an investigation.
Use the existing agent and team spending controls where a monetary cap is needed.
The trigger uses the agent's instructions and rejects a separate config prompt,
so it cannot accidentally omit the issue/ticket payload.

The investigation receives only its explicitly granted native Read Ticket and
Update Ticket tools. It may read the routed Bug and change its detail, never its
epic, type, assignment or other tickets. The worker derives this scope from the
persisted analysis delivery and deterministic issue identity, including after a
restart or physical continuation, and rechecks the live trigger, channel binding,
board, author and tool grants before each call. It exposes only the granted apps
with shared credentials in that project; personal OAuth, computers, delegation,
conversation history and memory are outside this unattended investigation. Existing
source-sharing checks still reject private findings at the ticket write.
Setup and per-tool revalidation share the worker-owned human-authority admission,
including its configured UOA assurance resolver. An authority outage preserves
the run and checkpoint for retry; it never grants access or creates another Bug.

The worker rechecks the original author's membership, channel access and project
editing entitlement before changing a ticket. UOA remains the identity authority.
Transient failures retain the normalized delivery and use the existing retry/backoff
path. An unavailable board, Bug type or epic stops the trigger with one health
alert and preserves the delivery's retry budget. Repair the destination, then use
Resume; retained webhook receipts are replayed rather than discarded as stale
schedule occurrences. Expired authorization uses Reauthorize, the same captured
launch identity as other human-owned automations. It preserves the original
organisation and team. Ordinary edits cannot bypass these recovery actions.
Delivery history lives on the trigger. Run now is unavailable: test through the
signed Sentry webhook.

## Verification

Export a dedicated migrated DATABASE_URL, TZ=UTC and the hosted test encryption
ring. Run pnpm exec turbo run test:sentry-webhooks --filter=@nessie/team-admin
--filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin --concurrency=1.
The worker and API legs share a database only when serialized. The focused tests
cover signed raw intake, bearer/manual bypass refusal, replay headers, bounded
payloads, routing, concurrent creation, preserved edits, regression dedupe,
revocation and recovery through the persisted retry, receipt-derived ticket-tool
admission, real shared-evidence ticket writes, private-source refusal, exact-ticket
confinement, live grant revocation, configured authority at the full pre-dispatch
boundary, authority outage recovery and continuation recovery. Reauthorization is checked
both directly and inside an existing app-recovery transaction, including rollback
of the trigger state and retained receipts and concurrent one-time catch-up.

Run pnpm --filter @nessie/admin test:e2e:sentry-webhooks locally for desktop and
phone mode selection, epic picking, missing-secret recovery, creation and secret
rotation. This fixture takes no screenshots and never runs in CI. Run the native
input regression after changing schema exports; this browser/server-only contract
must not add native consumers. A live Sentry delivery and resulting ticket are
separate production verification after deploy.
