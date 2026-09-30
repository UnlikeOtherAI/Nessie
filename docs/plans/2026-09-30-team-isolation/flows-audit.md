# Team isolation: flows, caches, delivery and durable verification

Audit base: `9f135a22ca13c2735366fbdc92b43af99a4a1703`.
Scope: read-only source audit before Astra/Kimix plan review. No implementation,
test suite, local server, migration or production team switch was performed.
The API-family and complete database ownership inventories are companion
documents; this document traces user-visible and asynchronous boundaries.

## Required boundary

Every product-content read, write, derived result and delivery belongs to one
verified real team within its organisation. Membership in two teams, the same
human identity, public visibility or an organisation administrator role does not
join their content. Switching through the existing verified team switch changes
the selected boundary. Existing private-channel, personal-agent, disclosure and
resource-grant restrictions remain necessary inside that boundary.

UOA identity, organisation/team directory and explicitly inherited access or
policy are separate control-plane capabilities. Product histories, statuses,
files, integrations, grants and mutable system-agent state are content. An
organisation directory response must not smuggle sibling-team content through
counts, status, channel IDs, nested resources or avatar attachments.

## Observed production symptom

The orchestrator reported a read-only inspection of `/Applications/Nessie.app`:
FullSend was selected, while the sidebar listed both FullSend and UnlikeOtherAI
projects and channels, shared organisation channels and existing agent homes.
The search field still named UnlikeOtherAI. The Personal Assistant retained
earlier integration-related history. This observation corroborates the current
organisation-wide design; it does not prove any proposed repair. No transcript
or credential material is reproduced here, and the session was left unchanged
because another evaluation was active.

## Confirmed source paths

### Lists, search, knowledge and private homes

| Path | Current boundary and implication |
| --- | --- |
| `docs/standards/team-model.md:193-215,263-273,344-384` | Public project/channel content is deliberately visible across the organisation. Org owner/admin can manage sibling projects and protected rooms. The September visibility migration deliberately made existing projects public. These standards must change with the user's stronger requirement. |
| `api/src/lib/request-helpers.ts:getVisibleChannel` and `api/src/services/message-search.ts:78-86` | Channel reads and the fulltext/semantic message-search corpus admit organisation-public rooms or any room membership, without the selected real team. Disclosure-restricted rows are independently excluded; that positive control does not isolate public sibling-team rows. |
| `packages/knowledge/src/access.ts:123-148`; `packages/db/src/knowledge-space-visibility.ts` | Same-organisation creator ownership, organisation visibility, project membership and explicit membership admit spaces across teams. Private ownership by the same human is not a team boundary. |
| `packages/knowledge/src/native-search-access.ts:25-62,95-109` | Native SQL knowledge search admits organisation-visible spaces and all viewer project/agent scopes. This predicate is reused by hybrid search, recent/latest pages and link queries. Correcting the REST list alone leaves retrieval leaks. |
| `api/src/routes/knowledge-base.ts:104-119`; `admin/src/facades/knowledge/hooks.ts:125-138` | Knowledge lists intentionally default to organisation-wide entitlement and an optional project filter. Replace the content boundary while keeping project filtering optional within the verified team. |
| `packages/knowledge/src/provisioning.ts:81-117` | My Docs existence/lock is keyed by organisation and user, although a project is supplied when first created. The same human entering a sibling team gets the same personal documents home. |
| `packages/knowledge/src/access.ts:400-460` | Recursive page-share reads/listings carry organisation and grantee, but no selected team. Explicit sharing must not bridge teams; ancestor/descendant ownership and shares need equal-team integrity. |
| `api/src/routes/knowledge-base.ts:669-719` | Page move reads by organisation and invokes the provider with organisation/page/parent IDs. The source and destination must both remain in the admitted team; provider validation and composite ownership constraints must enforce this independently. |
| `api/src/services/personal-assistant.ts:147-189,277-300` | The home key is `pa:<organisation>:<user>`, placed under an organisation system team. Selected work team is absent. Histories, suggestions and tools therefore converge across teams. |
| `packages/team-admin/src/global-agent-bootstrap.ts:87-109,158-170,249-265`; `global-agent-blueprints.ts:329-338` | Agent instance lookup uses organisation/system slug; private home key uses organisation/blueprint/user. The Global Agent System team is organisation-scoped. Code blueprints may be reused, while persisted instances, histories, memories and homes require real-team ownership. |
| `api/src/services/global-agent-home.ts`; `global-agent-chat.ts` | Open-home and Designer continuation bootstrap the organisation/user home. Continuation idempotency is also organisation/user/slug/content based. A continuation must remain in its originating team, including retry and hidden-draft consumption. |
| `api/src/services/agent-conversation-suggestions.ts:20-83` | The private suggestions identity is organisation/user/agent; source membership and disclosure are rechecked. This becomes team-safe only if the referenced agent, channel and stored suggestions are team-owned, and the scope participates in freshness/idempotency. |
| `api/src/services/agent-message-cursor.ts:7-16,69-89` | Encrypted history cursors bind organisation/user/agent and expire, but do not explicitly bind work team. Preserve their confidentiality while binding the new scope; a cursor must never override narrowed resource admission. |

### Disclosure and agent continuation

`packages/runtime/src/disclosure-viewer.ts:80-115` unions all of a person's
channel/project memberships, live UOA teams and visible agents in an
organisation. `resolveSoleReaderScopes` at lines 153-164 returns every team and
project in that union. `disclosure-reply-basis.ts:186-196` subtracts these scopes
from replies in a sole-reader home. Thus same-human private histories can absorb
work from several teams without retaining those teams as a stricter basis.

This is explicitly documented in
`docs/standards/disclosure-boundaries.md:113-164`, including the accepted old
tradeoff that such material remains readable after team membership changes.
That tradeoff is incompatible with the new hard boundary. Resolve viewer and
sole-reader scopes inside the destination's exact team; refuse cross-team
source/destination/delegation before disclosure subtraction. Do not replace the
existing within-team disclosure protections with only a team test.

The shared predicate reaches worker orchestration, queued-run admission,
document recording, delegation records, handoff and task-set delivery:
`worker/src/run/orchestrate-context.ts`, `run/execute/disclosure-viewer.ts`,
`run/execute/lifecycle.ts:491`, `run/delegation/records.ts:100`,
`run/pa-tools/agent-handoff.ts:174`, and `task-sets/delivery.ts:41`.
Search/retrieval tooling and all continuation/resume/checkpoint paths must carry
the immutable team of their validated run/channel/source. A request's later
team switch cannot retarget already queued work.

Further direct tool/runtime paths confirm that the boundary reaches model input:

| Path | Current boundary and implication |
| --- | --- |
| `packages/memory/src/scopes.ts:26-32,123-165,226-239` | Native pg memory scopes accept organisation/user/agent, union public channels, all human teams/projects, organisation memories and the same user's private memories. The supplied team on recall logging is not itself an audience predicate. Protect the native pool and audience ownership, not just Prisma queries. |
| `worker/src/run/execute/memory.ts:72-88,270-321,347-362` | Private PA/global homes are explicitly exempt from destination containment and use personal-assistant reach. Retain useful within-team private recall, but require the owning real team before this exemption or any lineage filter. |
| `worker/src/run/pa-tools/access.ts:180-186,227-245`; `conversation-search.ts:79-109,313-326` | `team_search` uses the native memory-scope resolver; `authored_message_search` separately searches organisation-public/member channels for the same author. Both can feed sibling messages into model context. Restrict titles, snippets and IDs before returning tool output. |
| `worker/src/run/pa-tools/knowledge-page-gate.ts:40-66`; `knowledge.ts:93-141` | Knowledge tools resolve organisation/user viewers and pass their broad predicate to hybrid retrieval. They correctly record page/space/version provenance, but that is not a hard selected-team exclusion. |
| `api/src/services/run-access.ts:56-74`; `run-continuation.ts:55-60,98-124` | Continue loads a run with organisation-public/member plus agent visibility and then claims its checkpoint. Guessed B run IDs must fail before statuses/checkpoint/claim details are disclosed, even for a human who could read B after switching. |
| `api/src/services/run-resume-core.ts:253-303`; `worker/src/run/execute/continuation.ts:151-169` | Resume retains enqueue-time actor authority and rewrites resource/action fields. Preserve that useful origin rather than using the presser's new team; validate its durable team against run/checkpoint/thread/agent and retry job. |
| `worker/src/run/delegation/dispatch.ts:119-145` | Design/lead dispatch chooses the organisation/user global home. Private target placement checks only team existence in the organisation. Exact origin/target team equality is necessary before any destination lookup or private-home creation. |
| `api/src/routes/knowledge-transfers.ts:147-201,327-331`; `knowledge-transfer-run.ts:98-134`; `worker/src/control/knowledge-transfer.ts:115-152` | Transfer authorises source and destination by organisation-wide space viewers; job preparation repeats org-only lookups. Status checks its payload organisation. The shared refusal predicate (`packages/knowledge/src/transfer/collect.ts:208-320`) has no hard team-equality rule; basis checks intentionally allow ordinary widening. Add equality before source/destination reads and share/attachment reassignment for synchronous and queued copies/moves. |

Old organisation system homes have potentially mixed provenance. Do not infer
their owner from current session, name, oldest project or current membership;
do not duplicate the same history into every team. Re-home only structurally
proved records and preserve ambiguous history in inaccessible quarantine.

### Realtime, replay and notification delivery

| Path | Current boundary and implication |
| --- | --- |
| `api/src/routes/events.ts`; `api/src/services/realtime-events.ts:55-135` | User-event scopes collect channel memberships and followed public threads throughout the organisation, plus an organisation/user recipient scope. Admission does not select one real team. |
| `packages/runtime/src/realtime.ts:86-125` | Durable replay matches organisation plus any channel in the collected list **or the recipient user ID**. Same user in A and B can replay both teams' events. |
| `api/src/lib/request-helpers.ts:49-63` | Public standard-channel publications include an organisation scope as well as channel scope. Publications need team ownership, rather than an org-wide content broadcast. |
| `request-helpers.ts:filterAuthorizedScopes`; `api/src/routes/activity.ts`; `services/agent-read-snapshot.ts` | Organisation/executor-inventory subscriptions are authorised by organisation equality; snapshots use organisation-public/member/owner reach. Run/tool/presence metadata can leak even when message bodies do not. |
| `api/src/realtime/notification-delivery.ts:62-104,239-245` | Connections carry organisation/user/channel scopes without team. The user-recipient branch accepts matching organisation/user before the organisation/channel entitlement gates. User match alone cannot be a content-delivery bypass. |
| `api/src/realtime/connection-hydration.ts:98-134,177-196` | Thread and user backlogs are written directly after fetch. LISTEN recovery uses the same hydration. Fix admission, live fanout, replay SQL, reconnect and resync, including reauthorisation after asynchronous reads and before writes. |
| `api/src/realtime/delivery-entitlements.ts` | Delivery checks use organisation-level reach, stored identity/live entitlement adapters and a five-second cache. The new selected-team check must never be waived for that TTL; revocation behavior must be defined and invalidation tested. |
| `api/src/routes/thread-stream.ts` | Thread stream is initially admitted by organisation/user/resource; hub viewer carries organisation/user. Its team remains fixed throughout reconnect, buffer draining and revocation. |
| `packages/runtime/src/user-alerts.ts:71-87`; `worker/src/control/push-dispatch.ts:195-206` | Public-channel mentions add any active organisation member, including a sibling-team-only human. Revalidate the exact source team before listing or accepting mention recipients and before alert/push persistence. |
| `worker/src/control/push-badge.ts:13-58` | Native badges sum all organisation-public/member unread messages plus visible alerts. Counts are content; a B unread sentinel must not change A's badge. |
| `worker/src/control/push-dispatch.ts:302-327`; `push-delivery-core.ts:423-464`; `push-surface-presence.ts:29-74` | Push payload has message/channel/thread IDs and URL without a team; delivery/suppression uses organisation/user/resource. Bind target team, endpoint's active scope and collapse/suppression state; source content must not preview in a differently scoped shell. |
| `api/src/services/push-attention.ts:203-242` | Knowledge-publication alert recipients are all active local org members, narrowed through organisation-visible space access. Apply current UOA source-team entitlement and preserve version disclosure before alert creation/delivery. |

Document collaboration, alerts, calls, executor inventory, push, browser
notifications and user-event consumers need the same boundary. Team equality
must be checked before any user-scoped event shortcut, then the lane's existing
channel/document/resource entitlement. Event persistence, connection identity,
replay cursor and delivery cache all need the owning team. No compatibility
organisation-public event path may remain.

### Browser caches, navigation and persisted state

The existing central session coordinator already has useful protections:
`auth-session-query-reset.ts:15-28,56-67` detects team changes and awaits a reset
before exposing the next session. `AuthSessionProvider.tsx:146-156` clears the
read cache, cancels queries, clears React Query and blob caches.
`read-cache-policy.ts:112-129` already includes API origin, human, organisation,
project, team, roles and an entitlement fingerprint. Reuse this machinery.
The current visible aggregation starts at server-authorised corpora, rather
than proving that this query reset is absent.

Additional content-bearing boundaries are incomplete:

| Path | Current behavior and necessary verification |
| --- | --- |
| `admin/src/facades/search/keys.ts`; channel/project/team facade keys | Several keys omit the team and rely on whole-session reset. Test query observers, delayed responses and mutation-success callbacks across the transition; namespace through one shared scope contract. |
| Mailbox/browser-cloud/Finder/file/version/task/agent hooks using `keepPreviousData` | Old values must not paint for even one frame under a new team or identity. Check identity-sensitive placeholders and mounted detail panels, not only clearing the query client. |
| `admin/src/facades/realtime/event-stream.ts:99-125` | SSE cursor resets include token team claims, but `cancelled` guards cursor advancement while `fanout.deliver` still executes. A retired connection's frame can reach current subscribers. Fence delivery by connection generation. |
| `admin/src/facades/agents/activity-socket.ts:186-217` | Open/close callbacks check `socket === opened`; the message handler does not. A queued message from an old socket can update subscribers after a team switch. |
| `admin/src/facades/notifications/useMessageNotifications.ts` | Async fetch/fallback notification handling reads latest context and can complete after it changes. Scope callbacks, browser notifications, toasts and unread updates through the entire await chain. |
| `admin/src/layouts/admin-shell/useRecentChannels.ts:8-45`; `topbar-navigation.tsx:76-103` | One global `nessie.recentChannels` entry stores raw IDs and labels. These are rendered as recents and native shell items; query/blob reset does not partition them. |
| `admin/src/navigation/useDraft.ts:18-24,98-115` | Draft storage uses only `draft:<surface>:<entityId>`. New task/agent/page/trigger forms reuse `new`; same-device team/account changes can restore other-team text. Partition by API/human/org/team and preserve each originating draft. |
| `admin/src/lib/workflow-designer/draft-storage.ts:19-38,128-138` | Workflow drafts use template ID or `new` with a global legacy migration; no actor/team scope. Do not import an unowned legacy draft into the next team's namespace. |
| `admin/src/facades/voice/voice-usage-outbox.ts:17-18,126-176`; `voice/hooks.ts:96-106` | Full pending voice transcripts and usage share global outbox keys. Every new API client drains all entries through the current session, including a new team/account. Bind each entry to its originating API/human/org/team and drain only there; other-team 4xx must not destroy recoverable original-team records. |
| `admin/src/facades/apps/connect-flow.ts:351`; `connect-hooks.ts:104-106,207-226` | OAuth return marker is keyed only by app slug and retains connection ID and authorization URL. Partition marker and callbacks; completion/verification from A must not write B's app cache or resume a B connection flow. |
| `admin/src/lib/session-debug-export.ts:26-30,70` | Debug export dumps every localStorage value. After partitioning drafts/transcripts/read caches, the active-team export must still exclude other scoped content and device proof values; preserve only the explicit safe session-import contract. |
| `admin/src/components/features/channels/tool-rail/chat-tools.ts:209-246,254-266` | Persisted open-tool/agent choices use entity ID only. Agent selection is validated against the current offered list (a positive control); scope retained references and ensure delayed offered lists cannot restore a sibling resource. |
| `AdminShellLayout.tsx`; `useTeamSelect.ts` and `useTeamSwitchNavigation` | Shell, navigation history and overlays persist while the canonical switch completes and lands on `/channels`. Retire old editors, selected IDs, Back entries and pending optimistic state using the existing navigation framework. Do not add a second switch mechanism. |

Global non-content preferences such as theme or layout can stay global. Bare
legacy recents/drafts must not be shown under an inferred new owner. All
content-bearing local stores need a single scope identity and transition epoch,
not a separate custom scheme per feature.

Native shells reuse the hosted admin: desktop is Tauri and mobile uses
`MobileAdminWebView.tsx`; `TeamSwitcher` has the native bridge variant. Shared
screen-bar descriptors and recents therefore carry the same risk. Browser
fixes must preserve these shared renderers and named navigation contracts.

### Attachments, storage and integrations

`api/src/services/attachments.ts:47-70` admits message bytes via organisation
public visibility or channel membership. Email, executor and task attachment
branches inherit similarly organisation-based resource checks. Pending unlinked
uploads are readable by their same-organisation uploader. The generic endpoint
correctly refuses knowledge attachments/version references so their dedicated
knowledge boundary cannot be skipped; preserve that control.

`isPublishedOrgAsset` at lines 30-44 makes agent/project avatar attachments
readable as organisation assets. Product resource assets must inherit their
team. Explicit UOA/org branding exceptions must be narrow and separate.
Uploads, downloads and thumbnails in `api/src/routes/uploads.ts:278-359` require
the new resource scope before filename, ETag, MIME, thumbnail, bytes or redirect
are disclosed.

`packages/runtime/src/files/download.ts:60-76` mints a 60-second bearer URL for
eligible large object-store downloads after admission. PostgreSQL RLS cannot
revoke an already minted object-store URL; an authorised transfer can continue
after its start. Review and document that capability window. Never mint or
reuse a sibling-team capability and never claim API/RLS protects subsequent
direct object-store use.

The integration inventory has multiple same-human/manager aggregation paths:

- `packages/team-admin/src/mailbox-connections.ts:423-449`: owner mail plus
  all team memberships; a manager can list all non-null team connections.
- `packages/mcp-manage/src/mcp-instances.ts:162-238`: all actor team/project/
  channel scopes; org owner has broad management. `api/src/routes/mcp/instances.ts`
  also has a direct org-owner listing path.
- `api/src/services/secret-vault-write.ts:37-105`: org owner can manage sibling
  team/project scopes, with actor scope enumeration across teams. Deliberately
  inherited org policy/secret capability needs explicit classification;
  sibling-team secret names/material/grants do not become org policy.
- `packages/executor-manage/src/executor-records.ts:270-312`: organisation
  devices, managerial project reach and all project memberships are aggregated.
  Device identity discovery may be an explicit access exception, while command
  output, sessions, workspaces, assignments and per-team grants remain content.
- `api/src/services/comms/access.ts:8-40`: live UOA membership is used, but
  every authorised team is unioned. This rejects a non-member correctly while
  still joining A+B for a member of both; select exactly the admitted team.

The API audit supplies the complete endpoint-family inventory. CRM/mail/MCP/
browser/voice/executor tool adapters must mirror those route boundaries.
Connected-account caches, queued sends, mailbox ingestion, callback correlation,
draft continuation and integration handoff must validate both source and sink;
an org match or valid access in both teams cannot authorize a cross-team write.

## Durable verification design

These are proposed required evaluations, not checks already run.

### Real-stack fixture and API/RLS negatives

Use one organisation O with real teams A and B, and a separate organisation C.
Seed unique sentinel strings, IDs and file bytes for every classified content
root and descendant. Include the same human in A+B, an A-only human, a B-only
human and an organisation owner/admin active in A without B participation.
Use duplicate ordinary labels such as General in A and B to expose incorrect
anchor selection. Same-human PA/global-agent/private homes are mandatory cases.

Drive real admin/API and migrated PostgreSQL. Only upstream UOA/provider
decisions may be deterministically stubbed; never use mocked API responses or
Prisma fakes as proof of isolation. Test UOA and explicit no-IdP modes. Every
negative case has an own-team positive control, including private-channel and
restricted-disclosure controls inside that team.

For each API family, A-scoped callers try B IDs in URL, query, body, bulk input,
cursor, source/destination, grant and attachment references. Assert no sibling
body, snippet, title, filename, count, status, cursor metadata, redirect or
existence-specific error. Shared human/admin A requests remain A until an
authorised switch obtains a new B session. An in-flight A request retains its
original scope; a cookie/session switch cannot silently reclassify it as B.
Test text/vector search, deep pagination, guessed IDs and expired/cross-scope
opaque continuations. Cross-team sharing/delegation/memory reuse is denied.

Connect through the real restricted runtime role, verify it is non-owner,
non-superuser and cannot bypass RLS, and prove forced policy coverage equals
the classified schema. Under A, literal unfiltered SELECT/count/aggregate/
joins, Prisma relations and native SQL/vector/FTS cannot reveal B. Missing,
forged, expired or mismatched scope denies access. INSERT/upsert/update/delete
and mixed-parent references cannot affect B; constraints cannot create an
existence oracle. Interleave A/B operations with a one-connection pool through
commit, rollback and errors. The next unscoped borrower sees nothing. Test
scope-verifier/role/grant tampering separately from application guard tests.

Durable jobs, retries, checkpoint/resume, triggered work, sub-agent/handoff,
mailbox/knowledge transfers and queue sweeps execute under the validated
producer/resource team. Never test these only using a request's ambient scope.
Absence of DATABASE_URL or the restricted test role must fail this evaluation
loudly rather than silently skipping all database tests.

### Real headless browser switch evaluation

Use the existing local headless Playwright command conventions and canonical
TeamSwitcher on this checkout's fixed ports. Keep a real API/database fixture.
For the exact reported scenario, create/admit a second UOA team within the same
organisation and enter it through the product's real switch path.

1. In A, warm disk/read/query/blob caches; visit sidebar, projects/channels,
   boards, Finder/knowledge, search, PA/global homes, Clients and integration
   surfaces. Populate recent channels and `new` drafts, and leave an editor,
   detail panel, dialog and navigation Back entry open.
2. Hold actual A response completion at a test barrier, including a query,
   mutation that committed before its response, a preview/download and an async
   notification lookup. Queue old SSE/WS messages without changing their
   original scope. Barriers observe real operations; they must not manufacture
   successful response content.
3. Switch to B through TeamSwitcher. Assert the selected scope, first paint and
   subsequent frames contain zero A sentinel in visible DOM, accessibility,
   titles, native descriptors, toasts, browser notifications or editor state.
   New B requests/responses contain only B. Release delayed A work and confirm
   no retired callback, stream frame or optimistic completion re-enters B.
4. Reload B, exercise Back/Forward and guessed A deep links, then switch back
   to A. B never restores A content; A restores only its own saved draft and
   history. Test separate account slots and multiple tabs for scoped state and
   switch/refresh races.
5. Repeat with A-only and org-admin actors, and revoke B membership during
   live/replay delivery for the shared human. Capture desktop/tablet/phone
   screenshots and shared native bridge/screen-bar assertions.

Exercise an offline A voice transcript/outbox, A OAuth popup/redirect return and
current-team debug export across the same switch. B must not send A's transcript
under B's bearer, delete A's recoverable entry, resume A's connector marker or
export A's stored content. Returning to A completes only A's held action.

Do not mislabel a delayed response to a formerly authorised A request as a new
B server response. Network assertions distinguish request scope and generation;
the retired A payload must never be accepted into the B presentation or cache.
Rendered proof plus real API/RLS negatives are both required.

### Delivery, storage and continuation evaluation

Run actual user SSE, thread/document SSE, activity WS and push producers. Publish
B sentinel events to the same human, public room and recipient-user lanes while
connections are A-scoped. No B frame, count, resource ID or notification reaches
A. Repeat with cross-team Last-Event-ID, reconnect, LISTEN loss/resync, backlog
hydration, buffered drain and revocation while entitlement resolution is held.
Retired A connections cannot deliver queued messages to B subscribers.
Seed B-only unread/knowledge-alert counts and an explicit public-room mention of
the A-only human: neither can change A's badge, candidate list or lock-screen
preview. Native push deep links require team admission before resource content.

For files, assert guessed B downloads/thumbnails/archives and author/avatar
references disclose no bytes/headers and mint no redirect. Test object-store
capability issuance, expiry and new requests after revocation; keep direct
capability behavior distinct from API authorization.

For LLM/tool continuations, seed a B sentinel only in B search/knowledge/mail/
memory. A PA/global agent's real deterministic-provider run must receive no B
source in tool/model inputs, checkpoints, conversation history or returned
answer. Continue/retry/delegate the run after switching the human to B: the old
run stays A. B starts a distinct home/run; cross-team source/sink IDs are denied.

All heavy work follows `docs/standards/testing.md`: announce resources, use
Turbo with an exported DATABASE_URL and scoped cleanup, reuse the shared
Postgres container with dedicated disposable databases, and do not reset the
shared development database. Source audit, green CI, production promotion and
rendered/runtime verification are separately reported evidence.
