# Memory admission and replacement

The owning surface is an agent's **Advanced → Memories** page. Conversation
`memory_search` and automatic recall are its in-context readers. This change
adds no controls. The existing Correct and Forget buttons remain the human
entry points; no keyboard-only interaction was found in the changed paths.

## Contract

`resolveAccessibleScopes` consumes request-owned live entitlements. UOA-bound
team membership comes from that decision, without local membership mirrors.
Channel grants require a live room and project. Only ordinary public rooms
are readable without participation; system rooms require membership.

`admitted_thought_candidates` receives those scopes and the selected team.
It checks team placement, lifecycle, agent privacy, source presence and complete
private-channel lineage before ranking. The existing exact owner-only orphan
rule survives deletion; retained memberships do not grant former participants
access. Both the lineage loader and SQL use `memory_source_present`.

API search consumes the original actor after query inference. Worker search
and Remember placement reconsume original custody after inference or the
remote response. Expiry, unavailable authority or revocation grants no access.
The SQL layer never infers UOA membership from local tables. Semantic ranking
and cosine relevance require matching embedding models; lexical search does not.

Remember descriptors, ordinary card entries and personal slots share the local
lifecycle gate. Ordinary entries also pass thought placement and lineage.
The four explicit personal slots retain their any-room semantics, but a
thought-backed slot must belong to the asker and selected team, match the
slot key, and remain active. Filtered entries contribute no disclosure scopes.

Consolidation may show the extractor only unrestricted selected-team or
organisation descriptors without private-channel sources or agent privacy.
Other recalled descriptions are omitted before inference, regardless of the
messages a candidate cites. Existing message-tail lineage remains intact.

Consolidated publication takes an audience-scoped transaction lock. Capture,
named predecessor retirement and the durable retry marker commit together.
An existing duplicate still completes retirement. Retrying an already committed
write cannot revive a retired successor. Concurrent corrections follow the
predecessor's current successor within the same audience and privacy scope.

## Focused verification on Maxis

Use an isolated database with all migrations deployed, including
`20261112130000_memory_live_admission`. Export `DATABASE_URL`; an unset value
skips PostgreSQL tests and proves none of these predicates.

Run `pnpm exec turbo run test:memory-admission --filter=@nessie/memory --filter=@nessie/worker --filter=@nessie/api --concurrency=1`.
The package gate covers real SQL admission without mirrored rosters, source
deletion and system rooms, ranking/accounting, mixed model vectors, descriptor
inputs, rollback after successor insertion, duplicate recovery, concurrent
corrections and agent-private merge isolation. The API leg exercises prepared
original UOA custody, missing custody and revocation through the thought service.
The worker leg exercises successful remote-shaped entries, slots and descriptors
against local retirement, quarantine and supersession using PostgreSQL.

Also run scoped lint, typecheck and build for memory, retrieval, worker and API;
the broader memory outcome/local-memory gates; and the upgrade-path check.
Rebuild the worker for any subsequent local dev verification.

Through the real app, open Advanced → Memories, forget a thought while only the
remote forget operation fails, then ask the same agent about it. Check both
ordinary card entries and each personal slot. Correct a remembered value and
ask for current and historical versions. Switch teams and confirm the other
team's memories neither appear nor acquire recall records. Repeat after room
deletion and removal of the person's UOA team access. Check the English agent
guide at desktop/phone widths and under another language's header.

These are pending verification instructions, not evidence of a successful run.
No native code or control layout changes are part of this work.
