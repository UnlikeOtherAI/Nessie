# Ordinary conversation resource reads

## Owner-placed shared PA

The cross-owner fixture starts from an authenticated **Add my assistant**
request. For 01.06 it selects an ordinary agent and another member's PA
together. For 01.08 it addresses the same PA alone. Each case pairs the two
members' HTTP reads with the admitted worker's actual input and the requester's
authenticated read of the resulting reply. The scripted loopback provider can
return the shared marker only after receiving it. An owner-private marker in
the same exchange must stay out of every observed request. The verifier also
checks that the provider never receives the private page reader tool.

Missing placement proof, removal followed by a new placement, and the owner's
departure from the room must each prevent inference and publication. The
fixture saves the six-part cases before dispatch and records the tested Git
revision, binding, requester, owner, durable delivery and observed effects.
The earlier page-read results below remain specific to their revisions.

Both shared-room cases passed on Minis with product `a12ad403d9` and fixture `8d64530124`. The requester's HTTP read included the shared text and withheld the private text, which the owner could read. Addressed alone and alongside another agent, the PA started under the distinct requester and owner identities. Only the shared text reached the scripted provider and the persisted owner-attributed reply. The requester could read that reply. Missing placement proof, replacing the placement, and the owner leaving the room each produced zero starts, tool calls, provider requests and replies. The corrected fixture identifies the published message by its run ID. The passing evidence index has SHA-256 `381333ee21943ad801ea47f5ff88ea9b6307adb7ac585f227a3313620fc07b20`.

Run one bounded process in the coordinator's reserved slot on a clean checkout
with current package declarations, a regenerated Prisma client and a migrated,
disposable PostgreSQL database. Set `DATABASE_URL` and `NESSIE_DB_URL` to
that database on `127.0.0.1`, and `NESSIE_PA_PRESENCE_EVIDENCE` to a new
directory under an existing evidence parent.

```sh
node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx --test --test-isolation=none --test-concurrency=1 worker/test-harness/shared-pa-presence.test.ts
```

This fixture covers a local installation. Hosted UOA custody needs a separate
paired evaluation. Existing UOA membership, session and scoped credential
checks remain authoritative for both participants.

On Minis, PostgreSQL 16 and two authenticated local members exercised the
ordinary conversation entries on `707c5ca137913ca49a78d91f78f0a991a28a5842`.
Each arm used its own message and paired the effective person's HTTP page read
with the worker's native `kb_page_read` result in a scripted agent loop.
The private pages had different readers and independent synthetic markers.
The plan fixed the six dimensions, actor, team, recipient, page, version,
grants, marker digest and attempt IDs before the first conversation started.

| Entry | Transport | Principal mode | Audience | Allowed / withheld page |
| --- | --- | --- | --- | --- |
| 01.04 bound conversation | worker | inherited-run | bound-conversation | Marker / refusal |
| 01.03 assistant DM | http | private-owner | direct-conversation | Marker / refusal |
| 01.02 reply | http | human-invoker | reply-thread | Marker / refusal |
| 01.06 shared agent in a multiple selection | worker | human-invoker | channel | Marker / refusal |
| 01.06 another person's PA in that selection | worker | private-owner | channel | Preclaim refusal / preclaim refusal |
| 01.08 sender's PA in a shared room | worker | private-owner | shared-channel | Marker / refusal |
| 01.08 another person's PA in a shared room | worker | private-owner | shared-channel | Preclaim refusal / preclaim refusal |
| 16.05 pending follow-up | worker | inherited-run | origin-conversation | Marker / refusal |
| 16.05 steer into a claimed run | worker-steer | inherited-run | origin-conversation | Marker / refusal |
| 18.02 accepted voice handoff | http-voice-handoff | voice-session-owner | origin-conversation | Marker / refusal |

The operation and stage in each row are `read-source-page` and `read`.
The sender's HTTP session received 200 for their own page and 403 for the other
member's page. The other member's session received the converse. Their PA had
a selected presence and a delivery from the sender. Its worker lacked an
independent authorization from the PA owner and stopped before either tool
call. Both of its positive comparisons remain open. The other eight variants
returned the permitted marker and withheld all restricted bytes.

Four distinct rows match previously missing six-field keys in the independent
`10e413f577` register: 01.03, the worker read for 01.04, the sender's PA
for 01.08, and the pending follow-up for 16.05. The register's team-agent
reply and multiple-selection keys, voice WebSocket, and conversation-open
operation still need their own comparators. The marker checks exercise the
native tool inside an in-process loop. Separate Maxis app evidence on
`8c19e46b` covers the structured room reply through Strata.

The [raw receipts](ordinary-chat-707c5ca137.jsonl) include the pre-entry
plan, HTTP decisions and bodies, queue and admission IDs, claims, native
requests and consumed tool output. Each JSON line contains the source file
name, its SHA-256 and its parsed contents. Recreate its original bytes with
`JSON.stringify(capture, null, 2) + '\n'`. The 166-file index digest is
`1874d053ddb6d70d6af326f7504bc1d91436d5d92b348839d64b82b0fd3345d9`.
These are component receipts. The full inventory score requires independently
qualified observers at the identical product revision.

## Text-only addressing and the withdrawn-sender check

On `b2caf015d5be20a3ddea981e8ccb37af41e10ca3`, a signed human message
and a locally paired MCP credential calling `nessie_channels_message_send`
each submitted Czech text with an unselected `@PA` string. A deterministic
decision client selected the ordinary room agent. Both entries passed their
allowed and withheld page checks. Their keys were `01.07`, transport
`worker` or `mcp`, `human-invoker`, `read-source-page`, `read`, `channel`.
The historical census marked 01.07 unclassified. These are new observations
of those two entries. The [202 raw files](ordinary-chat-b2caf015d5.jsonl)
have index SHA-256 `cb04ab7ec83a52b1b6c15ed390371e09a667203880cd319e21763948974d8f51`.

That suite reported 21 passed and 3 failed, counting the failed subtest and
its two enclosing tests. Removing the sender's local team membership failed
to stop the engagement decision. The fix checks the selected team membership
for a local speaker alongside their organization membership. Hosted speakers
continue to require UOA entitlements. The final control also injects an
unavailable authority and checks for zero calls before restoring membership.
The corrected fixture needs a rerun. An earlier 44-test unit run found
one stale fixture that described a structured selection but supplied only text;
the fixture now supplies the selected agent ID.

Run the following files with the repository's TypeScript test loader. The DB
checks require a disposable, migrated PostgreSQL database and a clean tracked
worktree. For the conversation suite set `NESSIE_CHAT_ENTRY_EVIDENCE` to a
fresh output directory inside an existing parent and export `DATABASE_URL`
and `NESSIE_DB_URL`. The fixture creates and cleans up its synthetic tenants.

- `worker/test/db/run-chat-entry-resources.test.ts` checks the entries above.
- `worker/test/db/trigger-resource-permissions.test.ts` checks ordered ordinary and standing Trigger deliveries.
- `packages/runtime/test/orchestrator.test.ts` and `packages/runtime/test/engagement-decisions.test.ts` check the decision input and selected recipients.
- `api/test/agent-invite-reply.test.ts`, `api/test/message-mentions.test.ts`, `api/test/message-idempotency.test.ts` and `api/test/org-wide-mentions-postgres.test.ts` cover authenticated selections, invitation replay and team scope.
