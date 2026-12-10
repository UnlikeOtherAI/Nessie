# Permissions cross-test: baseline discovery inventory at a8aa75e0ba

> Baseline inventory for the permissions cross-test, written by a read-only Sonnet sweep on 2026-12-10 at `a8aa75e0ba`. The X-P2 search exclusion and the unchanged search code were re-checked by Mac. Other rows are leads until a run confirms them.

Everything below is read from the baseline with `git show` and `git grep`; no working-tree code was read. Paths are repo-relative and cited as `path:line`. "Sink" means the run's `ConsumedSourceSink`: the record of what a run read, which later becomes the disclosure basis on whatever it writes. Anything I could not confirm is marked UNVERIFIED.

## 0. Findings the diff should watch first

1. **The decision point.** A run's viewer is decided in one place: `worker/src/run/execute/disclosure-viewer.ts:35-50`. It uses `actionContext.effectiveUserId`, else the actor if the actor is a user, else the agent viewer. Built-in tools repeat the same rule in `worker/src/run/pa-tools/access.ts:39-44` (`effectiveUserIdOfActor`). Nothing at baseline reads trigger provenance at read time. Provenance only decides what `actorContext` the run is enqueued with.
2. **Run now.** `api/src/services/trigger-dispatch.ts:224-226` takes `input.actorContext` (the clicking person) as the run's actor, and `:342-357` puts it on the queue payload. The run therefore reads as the clicker. This is the known delta.
3. **X-P2 conflicts with baseline.** A post whose basis is non-empty is hidden from search and shown as a placeholder in feeds.
   - Both human search (`api/src/services/message-search.ts:131-133`) and agent `message_search` (`worker/src/run/pa-tools/message-search-basis.ts:26-28`) exclude every message that has a `message_basis_scopes` row. Feeds show a withheld placeholder (`api/src/services/message-read-model.ts:382-395`).
   - A calendar read stamps `user:<authorizer>` (`worker/src/run/pa-tools/team-week-read.ts:55-58`, `google-access.ts:51-56`).
   - A `send_message` post to a shared channel keeps that scope. The destination does not imply a person's `user` scope unless the channel has a sole reader (`packages/runtime/src/disclosure-reply-basis.ts:184-217`).
   - Only a live requester can release it (`requester-authority.ts:96-102`, reason `no_live_requester`). A scheduled run has none, so the post is stamped, content-free on the wire, and absent from search, memory capture and mention alerts (`worker/src/run/pa-tools/message-delivery.ts:153-155, 246-249, 289-291, 303`).
   - So the X-P2 expectation that "Cy and Fern can find it by search" needs a basis change that does not exist at baseline.
4. **Responsible human is not a first-class record.**
   - Private trigger: `AgentTrigger.config.createdByUserId` plus `launchOrigin`.
   - Team-wide trigger: `config.authorizerOrigin`, which then travels in `actionContext.authorizerOrigin` (`packages/team-admin/src/agent-run-start.ts:80`).
   - Run now: nothing beyond the run's captured actor (`runs.authorization_origin`) and the dedupe key. `AgentTriggerDelivery` records only `source` (`trigger-dispatch.ts:263-277`).
   - The `Run` row has no invoker or configurator column. `principalUserId` is set only for Personal Assistant (PA) presence (`agent-run-start.ts:106,129`), and trigger runs do not pass it (`trigger-run.ts:436-446`).
5. **MCP has no disclosure sink, no search tools and no program marker.**
   - A grep of `api/src/mcp` for `consumedSource|disclosureBasis|insertMessageBasis` returns nothing.
   - No MCP tool searches tickets, documents or messages. The only search tools are `nessie_mail_search`, `nessie_clients_task_search` and `nessie_finance_client_search`.
   - `message-create.ts` has no `agentCredentialId` hits, so an MCP-posted message looks like the person's own.

## A. Viewer resolution: how a run's principal is decided

Common pipeline:
- The queue payload carries `actorContext`. `enqueueRunExecution` (`packages/db/src/queue.ts:143-151`) calls `captureRunAuthorityOrigin` (`packages/db/src/run-authority.ts:26-41`). This stores `runs.authorization_origin` once; later enqueues are checked against it with `matchesActorAuthorityReference` (`:62-66`).
- In the worker, `resolveRunReader` (`worker/src/run/execute/run-setup.ts:77-104`) derives the viewer. It uses `liveRequester = payload.interactive === true && actor is user` (`run-setup-toolset.ts:200`) and `liveRequesterOf` (`requester-authority.ts:36-43`), which returns null whenever `actionContext.purpose` is set.
- The runtime's `resolveDisclosureViewer` (`packages/runtime/src/disclosure-viewer.ts:204-237`) returns:
  - a `user` viewer with live entitlements when a user id exists;
  - an `agentScopes` viewer when only an agent id exists (`:210-213`);
  - `autonomous` when neither does.

| Run kind | Code that decides viewer and responsible human | Field or record read | Matches "Who a run reads as"? |
| --- | --- | --- | --- |
| **Live person's turn** | Route builds the user actor context (`api/src/routes/thread-message-create.ts:59,94`). `enqueueOrchestrateDecide` adds the delegated-DM identity (`packages/db/src/queue.ts:202-221`, `packages/schemas/src/delegated-system-dm.ts:64-73`). The worker viewer is the actor user. | Session actor. `Run.principalUserId` is set only for PA presence in a shared room (`agent-run-start.ts:129`). | **Yes.** Extra case: a PA presence reads as its owner, not as whoever asked. |
| **Private trigger** (schedule, webhook, event) | `trigger-run.ts:304` calls `assertTriggerRunAdmission` (`trigger-run-admission.ts:53,106`), which calls `resolveTriggerExecutionOrigin` (`trigger-origin.ts:97-159`). `userId = launchOrigin.userId`. The worker builds the actor with `buildActorContext({effectiveUserId})` (`trigger-run.ts:399-414`, `agent-run-start.ts:63-91`). Authority is re-proved at dispatch (`trigger-run-admission.ts:123-138`) and fails closed with a health stop (`trigger-run.ts:165-172`). | `AgentTrigger.config.createdByUserId`, `launchOrigin` (stamped at `packages/team-admin/src/trigger-create.ts:160-189`). Visibility is derived (`packages/db/src/trigger-visibility.ts:6-11`). | **Mostly.** Reads as the owner, who is also the responsible human. **Delta:** the table says "limited to its destination", but baseline does not narrow reads. Ticket, document, calendar and mail reads use the owner's full reach. The destination limit is applied only on writes (the reply basis, `message-delivery.ts:153`), on memory recall, and on room history (`memory-lineage.ts:137-141`, `run-setup.ts:167`). |
| **Team-wide trigger, automatic** | `trigger-origin.ts:161-200` returns `userId: null` plus `authorizer`. Event, document and ticket triggers use `buildAgentActorContext` with `effectiveUserId: null` (`worker/src/control/internal-event-fire.ts:248-259`, `document-trigger-run.ts:91-102`, `ticket-work-run.ts:265`). | `config.authorizerOrigin` (payer). It sits in `actionContext.authorizerOrigin`; whether `authorization_origin` retains it is UNVERIFIED. | **Viewer yes** (agent viewer inside the team). **Tool surface is uneven.** `kb_*` and `message_search` work as the agent (`knowledge-access-viewers.ts:34-72`, `access.ts:298-302` mode `autonomous`). `ticket_search`, `channel_find`, `send_message` and every calendar or mail tool throw "requires a user actor context" (`access.ts:83-96`, `google-access.ts:28-39`). **Delta:** the table says "a machine event with no attributable human cannot start agent work", but the payer is parsed with `safeParse` and a missing one does not stop internal-event or document-trigger starts (`internal-event-fire.ts:248`). Only schedules require it (`trigger-origin.ts:170-176`). |
| **Team-wide trigger, Run now** | `api/src/routes/triggers.ts:186-263`. Gates: trigger readable (`:205`), target writable (`:210`), agent invoke policy (`:241`). Then `dispatchAgentTrigger` uses the clicker's `actorContext` (`trigger-dispatch.ts:224-226, 341-357`). | The clicker's session context. The dedupe namespace is `manual:<org>:<team>:<user>` (`:61-63`). `interactive` is absent from the direct payload (`:341-357`) but `false` in the pending path (`:306`), so `liveRequester` is presumably false (UNVERIFIED default). | **No. Known delta confirmed.** The run reads as the clicker with the clicker's full reach and posts as the clicker (`send_message` default authorship, `message-delivery.ts:158-174`). No separate invoker and configurator record exists. |
| **Delegated child** | `worker/src/run/delegation/dispatch.ts:95-113` creates an `AgentDelegation` row (no child Trigger). `delegationActor` copies the parent's `effectiveUserId`, or the user actor (`records.ts:71-99`). `requestingUserId = effectiveUserIdOfActor(parent)` (`dispatch.ts:110`). Execution thread by kind: `records.ts:123-181`. | `AgentDelegation.actorContext`, `requestingUserId`, `rootRunId`, `parentRunId`, `returnThreadId`, `briefDisclosureBasis`. | **Delta.** The table says the child reads as the child agent under its own child Trigger. Baseline has no child Trigger. The child inherits the root's person: it reads as the requester when the parent had one, and as the agent otherwise. Revocation is re-checked at dispatch and at return (see X-P5 below). |
| **Retry or continuation** | The `authorization_origin` check above (`run-authority.ts:44-66`). Trigger delivery retry re-runs full admission each attempt against the current trigger config (`trigger-run.ts:249-318`, `occurrenceAlreadyHandled :297`). Restart: `api/src/services/runs.ts:380-431` (`principalUserId` carried, `resumedByUserId` = presser). Checkpoint resume: `worker/src/checkpoint-admission.ts:13-33` (saved origin plus `principalUserId`). | `runs.authorization_origin`, `Run.principalUserId`, the trigger's current config. | **Mostly.** A retry follows the current trigger config, not a frozen snapshot, so an owner or visibility change between attempts changes or refuses it. Whether Restart by a different person re-reads as the presser or the original is UNVERIFIED (`runs.ts:408-431` mixes `replay.actorContext` with `run.principalUserId`). |
| **Platform-assembled context** | History: `loadConversation` (`worker/src/run/execute/prompt-conversation.ts:178`; withheld turns become placeholders `:199-228`; room-shared turns only for a live person `:206-211`). A run with no live requester drops turns that would add restriction (`readsRoomHistoryAsRoom`, `memory-lineage.ts:137-141`, `run-setup.ts:167`). Recall: `recallMemories` (`worker/src/run/execute/memory.ts:185`), modes `personal_assistant`, `user_shared` or `autonomous` (`:229-233`), plus destination containment (`:292-298`). | Run viewer plus sink. | **Close.** A run with no one live has its context narrowed to what the room already implies. The owner's reach still applies to tool reads. |
| **MCP paired client** | `api/src/services/mcp-agent/agent-credential.ts:298-340`: actor is the human (`actorId = credential.userId`, `effectiveUserId` the same, live role, `agentCredentialId`). It re-verifies live UOA on every call (`:281-292`). `api/src/routes/mcp-endpoint.ts:159-263` builds one tool context per team; `credential.scopes` is checked by `requireScope` (`api/src/mcp/scopes.ts:42`); section gate at `:314`. | Credential row plus the live UOA decision. | **Consistent with "never exceeds Ben"** by construction. The actor is Ben. There is no separate program viewer, no sink, and no marker on the message row. |

**X-P5 revocation recheck.** Specialist return calls `revalidateCompletedDelegationResult` (`worker/src/run/delegation/return.ts:55`, defined at `dispatch.ts:381`). Dispatch and sweep call `assertDelegationLineageReadable` (`records.ts:102-127`, `dispatch.ts:352,366`, `reconcile.ts:26-37`). It re-reads the requester's live authority and the lineage basis before results are opened. For `history_lookup`, nested tool calls re-authorize through the main run's gate (`worker/src/run/history-lookup.ts:176-189`), but whether the final answer is rechecked at return is UNVERIFIED.

## B. Discovery surface inventory

"Sink" means the surface stamps the run's `ConsumedSourceSink`. Routes and MCP tools have no run, so they have no sink. "Principal-dependent" means a change to how a run's principal is decided would change this surface's results. Human routes read as the session user and are marked no.

### B1. Search and listing

| Surface | Kind | `path:line` | Callers | Viewer obtained from | Sink | X-P / P | Principal-dependent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Human message search | route | `api/src/routes/search.ts:58-63`; service `api/src/services/message-search.ts:56` | Human | Session user; selected team (`:94`). Public standard channels plus the person's memberships (`:97-100`). **Excludes every message that has a basis** (`:131-133`). | No | X-P2, X-P3, X-P4 / P2, P3, P4 | No |
| Human ticket search | route | `api/src/routes/tasks.ts:194` → `searchTasksForUser` (`api/src/services/tasks.ts:257`) | Human | Session user plus `listAccessibleProjectIds`; run-derived rows are gated by `taskReadableBy` (`tasks.ts:74`) | No | X-P3, X-P4 / P4 | No |
| Human knowledge search | route | `api/src/routes/knowledge-page-reads.ts:72` | Human | `buildViewer(actorContext)` (`:79`) | No | X-P3, X-P4 / P4 | No |
| Other human searches | route | `channel-directory.ts:56`, `comms/contacts.ts:152`, `project-reads.ts:85`, `thoughts.ts:113` (all `api/src/routes/`) | Human | Session user | No | X-P4 | No |
| `ticket_search` | built-in tool | `worker/src/run/pa-tools/ticket-search.ts:80`; dispatch `worker/src/run/ticket-tool-dispatch.ts:33`; definition `packages/runtime/src/builtin-ticket-tools.ts:35` (`personalAssistantOnly: true`) | PA, or an agent lent project tools (which agents hold it: UNVERIFIED) | `resolveActingMember` (`access.ts:139`): requires a user, live role and team. Filters `runIsSearchSafe` plus `canUserReadRunDerivedRecord` (`ticket-search.ts:94-102`). | **Yes**, `recordProjectRead` (`:109-111`) | X-P1a, X-P1b, X-P3 / P1, P4 | **Yes.** With no effective user it throws, so a team-wide run has no ticket search. |
| `kb_search` | built-in tool | `worker/src/run/pa-tools/knowledge.ts:122`; dispatch `worker/src/run/kb-tool-dispatch.ts:94` | Any agent with `kb_search` | `resolveKnowledgeAccessViewers` (`knowledge-access-viewers.ts:34-72`): user viewer if an effective user exists, else agent viewer. Page version basis checked per hit (`knowledge.ts:59-75`). | **Yes** (`knowledge.ts:191-196`) | X-P1a, X-P1b, X-P3, X-P4 / P1, P4 | **Yes.** The principal switches user ↔ agent. |
| `kb_page_read` (open) | built-in tool | `knowledge.ts:220` | Same | `openReadablePage` plus the same viewers | **Yes** (`:260-262`) | X-P3 / P4, P6 | Yes |
| `message_search` | built-in tool | `worker/src/run/pa-tools/agent-messages.ts:43`; dispatch `worker/src/run/message-read-dispatch.ts:20` | Any agent holding it; `history_lookup` sub-agent | `resolveAccessibleChannelIds` (`access.ts:278-330`): mode is PA, `user_shared` or `autonomous`; live entitlements; team-scoped. **Basis-bearing messages excluded** (`message-search-basis.ts:26`). | **Yes** (`agent-messages.ts:108-131`) | X-P1a, X-P1b, X-P2, X-P4 / P1, P2 | **Yes** |
| `message_history` | built-in tool | `worker/src/run/pa-tools/message-history.ts:87` | Same | `resolveAccessibleChannelIds` plus `resolveActingMember` (requires a user). Settled-card read re-resolves the viewer (`run-setup.ts:172-177`). | Yes (imports at `:8-9`; exact add UNVERIFIED) | X-P2, X-P3 / P2, P3, P4 | Yes |
| `history_lookup` | built-in tool (sub-agent) | `worker/src/run/history-lookup.ts:111`; tool ids `:33` | Parent run | Bound to one channel (`:176`). Nested calls go through `authorizeSubAgentTool` (`:177`) with the parent's actor. | Via nested tools | X-P5 / P3 | Yes |
| `channel_find` | built-in tool | `worker/src/run/pa-tools/channels.ts:101`; dispatch `worker/src/run/tools.ts:284` | Agents holding it | `requireActingUserId` (`:105`), `buildVisibleChannelWhere` (`access.ts:252-264`) | **Yes** (`recordChannelDirectoryRead :151`) | X-P3, X-P4 / P4 | **Yes**, throws without a user |
| `contacts_search` | built-in tool | `worker/src/run/pa-tools/gmail-organise-tools.ts:305` | Agents with the Google grant | `resolveGoogleActingUserId`. This is the person's **Google Contacts**, not Nessie CRM. | **Yes**, `user` scope (`:312`) | X-P1a, X-P6 / P1, P6 | Yes |

### B2. Reads and opens (MCP and human)

| Surface | Kind | `path:line` | Callers | Viewer obtained from | Sink | X-P / P | Principal-dependent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `nessie_board_get` | MCP | `api/src/mcp/tools/boards.ts:249` | Paired client | `taskViewerOf(actorContext)` (`api/src/services/tasks.ts:58-66`) via `listBoardTasksForUser` (`:144`) | No | X-P3, X-P4, X-P6 / P4, P6 | No (the person is the principal) |
| `nessie_task_get` | MCP | `boards.ts:284`; `getTask` `tasks.ts:182-197`; wired `api/src/routes/mcp-endpoint.ts:243-253` | Paired client | Actor user id plus `taskVisibilityFor`; `taskReadableBy` gate (`tasks.ts:74-80`) | No | X-P3, X-P4, X-P6 / P4, P6 | No |
| `nessie_doc_get` / `nessie_doc_list` | MCP | `api/src/mcp/tools/documents.ts:192` / `:164`; `openMcpDocument` `document-access.ts:30` | Paired client | `documentViewer` (`document-access.ts:11`) | No | X-P3, X-P4, X-P6 / P4, P6 | No |
| `nessie_channels_messages_read` | MCP | `api/src/mcp/tools/channels-inbox.ts:221`; thread gate `findThreadForUser` (`api/src/services/message-read-state.ts:116-152`); `listThreadMessages` (`message-read-model.ts:283`) | Paired client | Actor user; selected team; basis judged for that viewer (placeholder for a withheld row, `:382-395`) | No | X-P2, X-P3, X-P4, X-P6 / P2, P3, P4, P6 | No |
| Thread feed | route | `api/src/routes/threads.ts:60` → `listThreadMessages` | Human | Session user | No | X-P2, X-P3 / P2, P3 | No |
| Backlinks | route | `api/src/routes/knowledge-links.ts:32`; query `packages/knowledge/src/native-links-queries.ts:24` | Human only | `buildViewer`; `space_id IN readable` (`:30,40`) plus page read filter. Wikilinks only, limit 50 (`:5`). | No | X-P2, X-P3 / P2, P3 | No |
| Task–document links | route | `api/src/routes/task-document-links.ts:29` (GET, POST, DELETE); `listTaskDocumentLinks` (`packages/team-admin/src/task-document-links.ts:83-98`) | Human only; worker writes (`worker/src/run/board-research-dossier.ts:72`) | Admitted actor plus `readablePage` plus `boardCanRead` (`:64-81`); unreadable links return `page: null` | No | X-P3, X-P4 / P4 | No |
| Reference-list card read | route | `api/src/routes/reference-list.ts:15-54` | Human | Per reader: `findThreadForUser`, `canUserReadDisclosureBasis` (`:40`), `readReferenceRows`; no-store (`:16`) | No | X-P2, X-P3 / P2, P3 | No |
| Reference-list card post | built-in | `worker/src/run/pa-tools/reference-list.ts:11`; used by `kb_search present` (`knowledge.ts:197`) | Agents | The message carries the run's reply basis | n/a | X-P2 | Yes |
| Ticket list card | built-in post, route read | `worker/src/run/pa-tools/ticket-list-card.ts:34` (post); `GET /api/tasks?ids=` `api/src/routes/tasks.ts:134` (read, per f-research) | Agents / human | Cards hold ids; the reader fetches live | n/a | X-P2, X-P3 | Yes (post only) |
| Realtime `message.new` | socket | Worker publish `worker/src/run/pa-tools/message-delivery.ts:277-298`. Envelope `packages/runtime/src/message-envelope.ts:78-90` (author user id, channel, thread, `restricted:true` or a content preview of up to the preview length). Delivery gate `api/src/realtime/notification-scopes.ts:80-91` re-asks `canAccessChannel`. Entitlements memoised 5 s (`delivery-entitlements.ts:84-104`). | All | Per connection | n/a | X-P2, X-P3, X-P4, X-P5 / P2, P3, P4 | No (post-time basis decides `restricted`) |
| Worker scope builders | socket | `worker/src/run/pa-tools/message-destination.ts:390-407` puts org + channel scopes on every non-delegated DM channel, private ones included. The API builder (`api/src/services/realtime-events.ts:24-31`) and the run reply lane (`worker/src/run/execute/scopes.ts:14-41`) use channel scope only for non-public channels. | Worker | The channel scope is always present, so the delivery gate asks `canAccessChannel` anyway. | n/a | X-P3, X-P4 | Candidate only; **UNVERIFIED** end to end |
| Notifications and alerts | route and worker | `worker/src/run/mention-alerts.ts:171` (skipped for a basis-bearing post, `message-delivery.ts:303`); `api/src/routes/alerts.ts:78`; `listUserAlerts` `api/src/services/alerts.ts:297`; `visibleUserAlertWhere` `packages/db/src/user-alerts.ts:29`; live reader authority `alert-reader-authority.ts:61` | Worker, human | Live UOA per request; bell rechecks the reader | n/a | X-P2, X-P3 / P2, P3 | No |
| Previews and unfurls | various | Message previews: `packages/runtime/src/notification-text.ts:83`, used at `message-envelope.ts:82-85` and `message-delivery.ts:291`. `grep -il unfurl` finds no code. Link preview is email-only (`api/src/routes/email-media.ts:39`). | n/a | n/a | n/a | X-P2 | No |
| Memory recall (entry list only; Maxis owns) | worker | `recallMemories` `worker/src/run/execute/memory.ts:185`; `memory_search` `worker/src/run/pa-tools/memory-tools.ts:75`; learned `worker/src/run/learned-memory.ts:177`; standing facts `standing-fact-recall.ts:20`; preferences `personal-preference-recall.ts:46`; scopes `packages/memory/src/scopes.ts:276`; route `api/src/routes/thoughts.ts:113` | Worker, human | Effective user, else autonomous (`memory.ts:201-233`) | Via lineage admission (exact add UNVERIFIED) | X-P1a, X-P1b, X-P4 / P1 | **Yes** |

### B3. Calendar (scope addition 1)

**Viewer for a run.**
- `scope: 'team'` goes through `runTeamWeekRead` (`worker/src/run/pa-tools/team-week-read.ts:73`), which calls `resolveActingMember` (`:90`). That requires an effective user, uses a live role, and applies the run's team.
- `scope: 'mine'` goes through `runCalendarEventsListTool` (`worker/src/run/pa-tools/calendar-tools.ts:110-141`), using `resolveGoogleActingUserId` (`google-access.ts:28`).
- So both work for a private trigger (owner) or a live turn. On a team-wide automatic run both throw, because there is no effective user. On Run now they read as the clicker's calendar.

| Surface | Kind | `path:line` | Callers | Viewer | Sink | X-P / P | Principal-dependent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Team calendar read | route | `GET /api/calendar/team-week` `api/src/routes/team-calendar.ts:26` → `readTeamWeekForPerson` (`api/src/services/team-calendar.ts:63`) → `readTeamCalendarWeek` (`packages/team-admin/src/team-calendar-week.ts:195`) | Human | `viewerId = actor.actorId` (`:204`); roster check (`:207`) | No | X-P2, X-P3, X-P4 / P2, P4 | No |
| Calendars kept in Nessie | route | `GET /api/calendars` `api/src/routes/nessie-calendars.ts:59` → `listCalendarsForPerson` (`api/src/services/nessie-calendars.ts:63-71`). Called without a range, so `events: []`. | Human | Session user | No | X-P2 | No |
| `calendar_events_list` (built-in) | tool | Definition `packages/runtime/src/builtin-google-calendar-tools.ts:30-60`; dispatch `worker/src/run/mail-tool-dispatch.ts:151` | PA, agents with the Google grant | As above | **Yes.** Team: `recordWeekBasis` (`team-week-read.ts:48-71`) adds `user:<viewer>` for own events or own personal calendar, `team` for others' shown events, `project` per project item. Mine: `recordGoogleRead` (`calendar-tools.ts:121`). | X-P2 / P2, P3 | **Yes** |
| `nessie_calendar_get` | MCP | `api/src/mcp/tools/calendar.ts:45`; runtime `api/src/mcp/calendar-runtime.ts:71` | Paired client | `context.actorContext` (credential person); scope `calendar_read` | No | X-P2, X-P6 / P2, P6 | No |
| `nessie_calendar_list` | MCP | `api/src/mcp/tools/nessie-calendars.ts:59` | Paired client | Same | No | X-P6 | No |

**What is private in an event.**
- **Own events** (viewer equals owner) are shown whole: title, location, guests, and the event id (`packages/team-admin/src/team-calendar-events.ts:49-84`, mode `own`).
- **Other people's events** are shown only as far as each person shares: `guests`, `everything`, `busy` or `nothing`. A provider event marked private is a bare busy block for everyone except its owner (`:14-15, :50`).
- **Fields on `TeamCalendarEvent`** (`packages/schemas/src/team-calendar.ts:87-130`): title, location, guests, replies, online flag. There is no `notes` field on that shape.
- **Notes live only on events of calendars kept in Nessie.** `toNessieEvent` returns `notes` (`packages/team-admin/src/nessie-calendars.ts:61,81`). They appear in `calendars[].events` of the week answer, but only for calendars the reader may read. A person's own calendar is readable only by that person (`:87-90`).
- **Provider `scope: 'mine'` returns raw provider events.** Which fields (description, attendees) comes back is UNVERIFIED (`listEvents` in `@nessie/comms-google` was not read).
- **Window semantics are overlap, not start.** Nessie events match `startsAt < to AND endsAt > from` (`nessie-calendars.ts:119-121`). An event that began before `scheduledFor − 168 h` and overlaps the window is included. Provider range semantics are UNVERIFIED. The range is capped at 31 days (`packages/schemas/src/team-calendar.ts:46`), so 168 h fits.
- **No occurrence time reaches the tools.** `scheduledFor` exists only for outbox and outreach (`worker/src/control/outbox/send-scheduled.ts:31`), not agent triggers. The agent trigger's occurrence time lives only in the delivery dedupe key `scheduled:<triggerId>:<ISO>` (`trigger-dispatch.ts:56-57`) and the kickoff prompt. The run must pass explicit `timeMin` and `timeMax`; defaults are "now" (`team-week-read.ts:83-84`).

### B4. Posting into an existing thread of a standard channel (scope addition 2)

| Surface | Kind | `path:line` | Viewer / attribution | Basis and sink | X-P / P |
| --- | --- | --- | --- | --- | --- |
| Human post | route | `POST /api/threads/:threadId/messages` `api/src/routes/thread-message-create.ts:59`; thread gate `findThreadForUser` (`:94`); ticket work-thread gate (`:137-158`) | Attributed to the session user | No sink; no basis | X-P2 / P2 |
| `send_message` (default) | built-in tool | `worker/src/run/pa-tools/message-delivery.ts:91` (`delegated_user`), body `:100-375`; definition `packages/runtime/src/builtin-tools.ts:196`; dispatch `worker/src/run/tools.ts:235`. Accepts `threadId`, `channelId` or `targetUserId` (`:57-63`, `resolveMessageDestination` `message-destination.ts`). | `role: 'user'`, `userId` = acting user, metadata `delegatedByAgentId` and `delegatedFromRunId` (`:158-174`). Requires an effective user (`:107`). Refuses a single-member assistant DM (`:134-138`). Ticket work thread: only people who can edit the board may post (`:144-147`). | Basis = `resolveToolPostBasis` (`:153`; `tool-message-basis.ts:47-85`). `requesterShare` (`:77-88`) lifts it only for a live requester. A stamped post is not memory-captured (`:246-249`), creates no mention alerts (`:303`), and publishes `restricted:true` (`:289-291`). | X-P2 / P2, P3 |
| `postAgentArtifactMessage` | built-in variant | `message-delivery.ts:96` | `role: 'assistant'`, `agentId`, `onBehalfOfUserId` only for PA presence (`:168-174`) | Same basis rule | X-P2 |
| Run's own reply | worker | `createAgentMessage`, `worker/src/run/execute/agent-message.ts` (asker lookup `:138`, `:443`; details UNVERIFIED) | Agent | Basis via run sink | X-P2 |
| `nessie_channels_message_send` | MCP | `api/src/mcp/tools/channels-inbox.ts:306-454`; `resolveTargetThread` (`:60-93`) → `findThreadForUser`; `createThreadMessage` with `PERSON_MESSAGE_AUTHORSHIP`, `userId = viewer.userId` (`:402-416`); needs scope `channels_write` (`:323`) and a selected team (`:324`) | The person; no credential marker on the message row. Audit stamps the credential (`agent-credential.ts:306-311` comment). | None; mail excerpt into a shared channel needs `confirmSharedChannel` (`:369-377`) | X-P2, X-P6 / P2, P6 |

### B5. Finding the posted message later (scope addition 3)

| Reader | Path | Result at baseline |
| --- | --- | --- |
| Channel member, feed | `threads.ts:60` / `nessie_channels_messages_read` | Content if the member satisfies the basis or a channel share grant exists; otherwise a placeholder (`message-read-model.ts:382-420`) |
| Channel member, search | `message-search.ts:131` | **Not found if the post has any basis row** |
| Agent, search | `message-search-basis.ts:26` | **Same exclusion** |
| Agent, history | `message_history`; `loadConversation` (`prompt-conversation.ts:199-228`) | Placeholder when the viewer cannot satisfy the basis. Room-shared turns lift only on a live person's turn (`:206-211`); a scheduled run keeps withholding (`:204-205`). |
| Related | none | No such surface exists |
| Cards and previews | `reference-list.ts:15`; realtime `restricted:true` | Cards re-resolve per reader; stamped posts publish with no preview |
| Notifications | `message-delivery.ts:303` | No mention alert for a stamped post |
| Quote | no `quotedMessage` field found (grep) | A quote is a new ordinary message whose basis comes from what the quoter read |
| Memory | `message-delivery.ts:246-249` | A stamped post is not captured |

## C. Gaps (needed by an X-P row, not present at baseline)

1. **No MCP or agent read of a ticket's linked documents.** Task–document links have only the human route (`task-document-links.ts:29`). The `kb_search`/`kb_list` `taskId` filter matches `p.task_id` (`packages/knowledge/src/native-search.ts:48`), not link rows. The f-research agrees (`f-extensibility-links-search-ui.md:137`).
2. **No agent or MCP backlinks.** Backlinks have the human route only, are wikilink-only, and are capped at 50 (`native-links-queries.ts:5`).
3. **No Related surface.** No route, tool or panel exists. Only CRM "related records" is a UI component (`f-extensibility-links-search-ui.md:170`).
4. **No MCP search for tickets, documents or channel messages.** The search tools are only `nessie_mail_search`, `nessie_clients_task_search` and `nessie_finance_client_search`, so X-P6 can test only opens and listings.
5. **No disclosure sink on MCP.** A paired client's reads leave no basis, and its posts carry none (`nessie_channels_message_send`, `channels-inbox.ts:402-416`).
6. **No record of invoker versus configurator.** Run now has no delivery-level user field (`trigger-dispatch.ts:263-277`).
7. **No child Trigger for delegated agents.** Only `AgentDelegation` (`dispatch.ts:95-113`).
8. **No occurrence time for a calendar window.** `scheduledFor` is not on agent trigger runs or calendar tool arguments (see B3).
9. **User-keyed tools have no non-user fallback.** On a team-wide automatic run, `ticket_search`, `channel_find`, `send_message` and calendar or mail tools throw (`access.ts:83-96`). A team-wide X-P1b run can read only through `kb_*` and `message_search`.
10. **`contacts_search` is Google Contacts**, not Nessie contacts or CRM (`gmail-organise-tools.ts:305-330`).
11. **Posted-copy findability.** X-P2 row 1 ("Cy and Fern can find it by search") cannot pass at baseline unless the post carries an empty basis (see finding 3 in section 0).

## Not verified

- `ticket_read` / `ticket_list` and other PA ticket tools (same family as `ticket_search`, lines not read).
- `message_history`'s exact sink calls.
- `resolveMessageDestination`'s access checks for an existing thread.
- Whether `authorization_origin` retains `authorizerOrigin`.
- Provider calendar range semantics and the field set of `scope: 'mine'`.
- End-to-end behaviour of the worker's org-scope `message.new` publish (mitigated by the channel scope check at delivery).
- Which agents get `ticket_search` besides the PA.

All findings are at `a8aa75e0ba`; no files were modified.
