# Integration boundary remediation

The master checklist is
[`2026-10-14-astra-audit-remediation.md`](../plans/2026-10-14-astra-audit-remediation.md).
This guide records the contracts and focused verification for its boundary issues;
implementation does not close a master checkbox before integration and validation.

## Contracts

- N-02 (document lane): streams retain the original UOA assertion and selected
  team. Canonical live authority precedes page access under the existing TTL;
  denial or outage ends the stream so the existing EOF retry and REST catch-up
  recover a final suppressed event without requiring another notification.

- N-20: request diagnostics redact callback path credentials and OAuth query
  tokens, codes and state. Unknown-route responses use the same URL redactor.
- N-21/N-22: board provider HEAD/POST callbacks are public to the session hook,
  remain on the board webhook IP bucket, and queue the original UTF-8 body.
  Provider signatures, timestamp windows and per-source token verification remain
  in the worker. JSON is never reconstructed before verifying a signature.
- N-23: ZIP text previews retain the first 256 KiB, inflating through a bounded
  stream that stops at the prefix. Stored entries use a buffer slice. Completed
  small entries still validate size and CRC; truncated previews explicitly say
  they are truncated. Downloads and archive listing remain available.
- N-24/N-25: Ledger success JSON is untrusted. A usage response must name the
  exact submitted sequence, boolean duplicate/completion state, and acknowledge
  requested completion. Invalid JSON and malformed responses are upstream
  protocol failures. Client usage reports stay durable until exact acceptance.
- N-26/N-37: explicit batch grants use a transaction-aware shared writer, and
  connection readiness and its grants commit together. Descriptor name and
  fingerprint conversion share one persisted-registry authority across consent,
  app presentation and worker dispatch.
- N-38: dashboard HTTP helpers accept actual Fastify request/reply types.
- N-42: app continuation maintenance traverses eligible requests by stable ID.
  One failed request does not prevent later requests from recovering; the first
  failure remains reported and the request remains available for another sweep.
- N-61: core-document pair updates lock mapped pages before attachments, reload
  their expected-version basis after locking, and roll back every version,
  publication pointer and staged-file binding if a later CAS refuses. The
  caller receives stale only after rollback, so staged-file cleanup is safe.
- N-63: native writers lock source policies before page and attachment rows.
  Paired writes acquire one globally sorted union of all mapped-page owners,
  then revalidate ownership after row locking; an ownership change aborts.
- N-43: the designer's connector metadata uses the same selected-team reach
  as Apps. Own personal, admitted shared and selected-team connectors remain
  discoverable; sibling and unbound MCP rows are excluded, including for admins.
  Generic non-MCP operation definitions remain visible. Delegated agent reads
  revalidate the original human identity; autonomous readers use the admitted
  runtime channel scope and never synthesize a person. Restricted entries stay
  visible within that scope so the Designer can explain their requirements.
- N-58: local callback origins read Fastify's trust-scoped host including port
  and IPv6 authority, then normalize the origin. Hosted origins still come only
  from operator configuration; raw forwarded headers are never used.
- N-44: summary quotes must occur verbatim in a supplied passage belonging to
  the cited page. Unknown or fabricated citations are omitted; synthesis remains
  available and no source content is searched outside the admitted passages.
- N-45: only a server-admitted human composer message can resolve or cancel a
  waiting card in chat. Model-generated voice handoffs still create ordinary
  longer-work messages, while the existing card remains pending and reachable.
- N-46: the shared designer stream reader flushes a final frame and accepts a
  supported successful finish reason or DONE marker. EOF without completion,
  unsuccessful finish reasons and malformed/incomplete tool arguments cannot
  authorize applying model changes.
- N-47: voice replay identity includes the operation and all nested JSON
  arguments. Object key order does not change identity; nested values do.
- N-50: protected streams, thumbnails and conditional download responses use
  `private, no-store`. Current entitlement checks still precede conditional 304
  responses. Signed redirects remain non-cacheable and suppress referrers.
- N-51: chat upload linking cannot replace existing knowledge-page, file-version,
  mail or ticket ownership. Chat and knowledge writers lock attachment rows
  in the same stable order before checking historical references and claiming
  ownership. No drawer marker is repurposed; legitimate version restores and
  copied bytes keep their existing authority. The normal staged-upload path remains available.
- N-53/N-57: masked credential-card destinations carry the selected team through
  validation and storage. Dashboard source placement previously failed closed
  because the writer had no selected team; this was not evidence of a successful
  cross-team credential write. Connector placement uses scoped live access.
- N-54: board sign-in start returns `{ authorizeUrl, callbackOrigin, state }`.
  The callback posts `{ source: 'nessie-board-source', ok, state }` to the
  operator-configured admin origin. The popup validates origin, exact window and
  attempt; state remains single-use for connection authorization. Trello's
  fragment uses an intermediate `{ source, phase: 'trello-token', state, token }`
  message; the exact trusted opener completes with its bearer API client and
  replies `{ source, phase: 'trello-result', state, ok }`. The popup clears
  the fragment before handing off, and never sends a credential in the final
  result. Wrong-actor completion cannot consume the rightful attempt. Full-page
  fallback uses the existing Accounts route on the configured admin origin.

## Rollout follow-ups

Fixing redaction does not erase earlier access logs. Treat per-source bearer
callback URLs previously logged by API or edge proxies as exposed. Before
considering incident remediation complete, operators must identify affected
registrations without printing their credentials, issue replacement random
callback tokens, register the replacement provider webhook, verify a signed or
token-authenticated synthetic delivery, and retire the old registration/token.
Rotate any signing key independently exposed in retained diagnostics. Coordinate
registration replacement with provider limits and retain the source and its
data; deleting a project source is not a rotation strategy. Restrict retained
logs and apply the deployment's retention policy. This code change does not
rotate production credentials or alter provider registrations.

Existing year-long immutable attachment responses cannot be recalled by a server
header change. The admin transport must bypass previously stored HTTP responses
and its blob cache must revalidate live authority across account/team changes.
For clients that cannot receive that transport update, clear their browser's
site HTTP cache as a rollout action. Previously downloaded bytes cannot be
revoked. Signed object URLs retain only their bounded signature lifetime.

## Focused verification

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted fixture
encryption ring from the testing standard, then run:

```text
pnpm exec turbo run test:audit-boundaries --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/knowledge --filter=@nessie/worker --filter=@nessie/mcp-manage --concurrency=1
```

The suite covers signed webhook formatting/public admission/rate limits,
malformed Ledger responses and durable outbox acceptance, ZIP expansion bounds,
grant rollback, exact citations, waiting-card provenance, nested replay identity,
stream completion, protected attachment linking/caching and credential placement.
`pnpm --filter @nessie/api eval:audit-boundaries-browser` is a local headless
synthetic-provider journey through the real callback HTML and authenticated
Trello completion. It preserves its screenshot inside the current checkout's
ignored dependency cache; copy evidence out before worktree cleanup. The real
admin popup is verified separately by its owning browser suite.
Browser verification of the callback and the admin popup runs headless locally;
browser suites never run in CI. Rebuild the worker after changing its descriptor
adapter. Cross-agent scoped OAuth signatures must be integrated before claiming
the API build passes.

Native document writers acquire embedding-source policy advisory locks before
page row locks and attachment row locks. Paired core updates use the same order
and reject a basis when an unpublished native version has advanced it. The
knowledge overlap regression holds a real native restore open while a paired
core update waits; deadlock retries are not a substitute for this ordering.

For paired writes, core migration serialization precedes one globally sorted
union of every mapped-page policy owner and the home policy owner. A changed
association aborts before a new out-of-order lock can be acquired. The overlap
fixture gives the two pages distinct private owners and asserts this union.

Protected-access Designer reads and writes revalidate the original human UOA
proof and current role, then resolve MCP visibility inside the selected team.
Their local-mode positive DeepCRM group grant and sibling-team owner refusal
remain covered; stale bound owner claims never consult a local role projection.

Document SSE retains the original session UOA assertion and selected team.
Its five-second delivery gate checks canonical live organization/team authority
before page/space/version access. Authority denial or outage ends the
stream without sending the protected event. The existing EOF retry ladder and
onOpen REST catch-up recover even a suppressed final event with no later live
notification; a reconnect gets a fresh gate. Neither an
account link’s newer identity tuple nor a page’s own team replaces the session
proof. The focused gate includes real spreadsheet sharing and stream routes,
replica delivery, and revoked/outage/reconnect document-lane checks.

The document recovery transport regression uses real HTTP plus the existing
client SSE parser and retry loop. It verifies ordinary delivery, suppresses the
last snapshot, and observes a new REST bootstrap after outage recovery without
another live event. Definitive revocation closes the old stream and refuses the
new bootstrap. No event reason or protocol message is invented for recovery.

Recovery presentation revalidates the saved actor’s original UOA assertion and
selected-team membership before deriving connector reach. The request thread
and paused routines must belong to that team; credential resolution retains
the admitted instance scope and selected-team override. Denial or authority
outage leaves the request intact and discloses no recovery state; the next
read or maintenance sweep retries. Human card placements and masked repair
submissions take their role from live API admission before scope derivation.

Recovery claim/grant transactions consume a fresh opaque prepared UOA receipt;
HTTP admission runs before their locks, while subject/epoch/binding and team
references are checked again inside them. Probe callers with admitted team
context use that team’s API-key override consistently with recovery reads.
Absent team context preserves the prior user/organization/default chain; OAuth
probes remain confined to their effective user’s own override.

Catalogue and recovery entry points reject the shared no-selected-team sentinel
before resolving connector reach. A truthy UUID is not proof of a selected team.
The narrow `test:audit-boundary-recovery` Turbo task covers recovery authority,
Designer catalogue scope, and spreadsheet sharing with `DATABASE_URL` exported.
The sharing lane fixture reconnects after denial because the refused transport
ends; granting access does not revive the old socket.

The original N42 batch fairness and per-request error isolation criterion has a
narrow `test:app-recovery-sweep` Turbo gate on `@nessie/api`; export the exclusive
migrated `DATABASE_URL` and the hosted test encryption ring as for the main
boundary gate. It includes the existing 201-item deterministic traversal and a
PostgreSQL scenario with 200 retained requests, two injected independent read
failures, and a later real checkpoint continuation. The next normal sweep must
retry every retained request without duplicating the completed continuation.
The database fixture scopes only its candidate reads to its two organisations;
it keeps the production eligibility predicates, ID ordering and batch size.
No stuck product records are deleted or repaired to make the sweep progress.
The fixture cleans up only after every assertion passes. On failure it retains
all rows and reports organization IDs, the request-ID range and completed seed
run IDs, including organizations recorded during partial setup. Prisma always
disconnects even when either seed or an assertion fails.
