# Retained read ownership inventory

PERF-07 source audit at product checkpoint `72913fd475`. This is caller tracing,
not an idle trace or a runtime result. Read the [navigation lifetime contract](../navigation/content-and-drafts.md)
and [realtime evaluation guide](realtime-performance.md) with it. No polling
interval is changed by this document.

The pass searched `refetchInterval`, `setInterval` and explicit `refetchQueries`
under admin facades, pages, components and providers. Syntax inspection associated
direct query options with owning hooks; shorthand/spread options and imperative
reads were inspected separately. Identifier references locate callers, not
concurrently mounted observers. Actual DOM layers and attempted HTTP requests
must be captured before claiming coverage or savings.

## Global and mixed consumers

These serve the shell or cross-page recovery. They must keep running while a
retained page is covered. A covered observer must not cancel a same-key fetch
needed by a surviving global observer.

| Owner | Actual caller/home |
| --- | --- |
| `auth/useSessionMe` | `FocusModeProvider`: session reconciliation and retirement |
| `presence/usePresenceList` | `PresenceProvider`; preserve its write pulse too |
| `alerts/useAttentionSummary`, `useAlerts` | Shell, sidebar, bell and attention bridge |
| Thread activity and DM summaries | `AdminShellLayout` compact badges |
| `announcements/useBanner`, `useNewsAttention` | Strip, user menu and news bridge; News also reads attention |
| Comms contact counts/account attention/stage counts | `CommsSidebarNav` |
| Contact lists | Sidebar plus Contacts/Newsletter pages and dialogs: mixed observers |
| UOA billing capability/credits | Navigation/recovery notices plus billing pages: mixed observers |
| Incoming calls attach/gap reader | `IncomingCallProvider`; current exact presentation proof, no polling |
| Activity socket heartbeat/session/revocation | Shared transport lifetime, not page refresh |

## Existing navigation coverage and remaining channel/board readers

`providers/LayerReadActivityProvider.tsx` adapts observers against the existing layer and actual
team QueryClient. Covered observers are disabled without
cancelling shared work; reveal marks their key stale before enabling it.

| Owner | Actual caller/home | Source state |
| --- | --- | --- |
| `usePagedList` | All callers, including Threads, News archive, contacts/activity and host sessions | Registered common page observer and configured poll |
| Board definitions/tasks, source sync | Project board/settings/source menus | Primary readers registered |
| `useActiveCall` | Channel workspace | Page reader registered; global incoming calls separate |
| Thread messages/replies/root/conversation | Workspace, conversation cards/header, user drawer, Comms sender activity | Registered observers, including dynamic and optional 10-second polls |
| Conversation reminders | Header and Details | Registered 30-second page poll |
| Unread DM bodies | Unread Messages page | Registered 15-second page poll; summary stays global |
| Agent conversations/availability/suggestions/communications | Agent list/home, model/availability controls, communication page and tool rail | Registered read observers; no imperative mutation or session work paused |
| Browser thread sessions/session/screenshot | Details/ChatToolDock and AgentScreenViewer | Registered read observers; heartbeat and claims retain their owners |
| Ticket work task/board | TicketWorkChip and ProjectBoardTab | Registered live-work polls |
| Announcement confirmation | Channel dialog | Registered open-dialog 10-second observation |
| Embedded widget | Dashboard widget | Registered 60-second query |

Registration of a primary list does not prove its whole page is covered. Pull
refresh preserves all-active reads on the actual keyed team client until
registration is complete. Narrowing as soon as one reader registered silently
excluded other visible unadapted readers, so both empty and partially registered
surfaces retain the existing behavior. Covered adapted observers remain disabled;
global projections can legitimately refresh. No page-only pull saving or complete
adoption is claimed. The mixed-reader regression passed at `ee50799172`, through
the normal fresh local UI gate, including visible adapted and unadapted reads.
The unused per-layer key/count registry was removed: all-active manual refresh
does not need it. Exact-key reveal belongs to each existing observer; the layer
context retains only covered state. No speculative completeness flag remains.

PERF08's imperative `refreshThreadMessage` currently reads a named cached row
even when its observers are disabled. `getObserversCount()` includes retained
disabled observers, so hook disabling alone does not remove these GETs. Measure
visible, covered-only and shared-reader events. The accepted policy preserves
these bounded current-record checks while covered, including deletion,
disclosure loss and preview retirement before reveal. They are correctness work,
not avoidable polling savings. No parallel cache is admitted. Required
thread completion/gap reconciliation also remains in the request inventory.

## Other page and operation observations

| Facade owner | Actual caller/home |
| --- | --- |
| Workflow run / task set | Registered read observers; Run detail, Designer test run / task-set detail. Execution/mutation owners remain independent. |
| Agent Store version / App curation / Platform Skill review | Registered page/dialog reads; publishing/review execution continues on the server. Platform Skill refusal/authority control remains independent. |
| Automatic membership / HubSpot Sync | Registered settings reads; server reconciliation is not paused. |
| Local inference hosts | Registered observers; Connections, computer detail and global model notices retain independent enablement outside layers. |
| Personal automation authorization / trigger activity | Registered read observers; no trigger execution or local consent operation paused. |
| Executor view/coding sessions/counts/connection | Session page, computer detail/home, Add Computer |
| Own executor leases | Lease indicator; trace whether its caller is global before pausing |
| Kelpie devices/jobs / SMS directory/payment | Kelpie panel/composer / number and application/purchase flows |
| Gmail draft / mailbox send action | Connected Mail composer; pending send execution continues independently |
| Comms endpoints/conversation(s)/sender/CRM suggestions | Accounts, inbox/reader, customer context, timeline; endpoints also have shell consumers |
| Newsletter campaign(s)/report, contact detail/suggestions | Newsletter surfaces, contact detail/context and merge/assignment dialogs |
| Import-source sign-in / Meta connect session | Add Contacts / connection flow |
| Spreadsheet bootstrap / transfer status | Spreadsheet pane/live pane/finder / Finder transfer observation |
| Chrome cookie import / Ops health | Import dialog / operational health page |

The additional 34 observers above reuse their exact existing keys and enabled
predicates; query functions, backend execution and summary invalidation keys do
not change. The workflow/task-set hooks were coordinated with PERF09 before
editing. Their normal admin owner lint/typecheck closure passed at `ee50799172`;
that compilation does not prove every caller's actual covered/reveal requests.
Payment-status POST reads and operation
foreground watchers are deliberately still under lifecycle audit rather than
treated as ordinary list polling.

`useTriggerMachineAccess` and the old infinite `useThreadActivity` had no
external call expression in this pass. `useSpecialistTeam` explicitly disables
interval polling. Do not count them as observed work without mounted callers.
Local elapsed clocks in calls/voice/Deep Water/SMS/browser views are not HTTP
polls. Presence pulses, customer-import progress, upload observation, spreadsheet
leases and Apps connection watchers require separate lifecycle inspection; an
interval's existence is not evidence that cancellation is safe.

## Required measurements and dispositions

The existing three-layer rendered test is a controlled lifecycle model: its
synthetic observers poll every 20 ms and it advances the mocked clock by 60 ms.
Covered page counts stay unchanged, the global observer advances, reveal adds
one exact owning read and explicit pull adds one visible adapted, one unadapted
and one global read. It preserves DOM/draft and the JSDOM scroll property.
Those actual passing assertions do not establish a real 60-second product idle
trace, physical browser scroll retention, all page registrations or an F29
cadence saving. The new global-only gap controls separately address unknown
message coverage; the earlier thread-gap pass did not prove that path.

Trace three actual covered layers, including live board work, a channel/tool
rail and a detail/dialog with a draft. Record every attempted/completed/failed/
aborted request, active query key, relevant event, CPU and bytes during idle,
reveal and pull refresh. Preserve DOM, drafts, scroll, Back/nested stages,
badges, session validity and revocation. Include empty/partial registration and
same-key surviving global readers.

After F21/F22/F23, compare representative 1/5/20-event bursts before deciding
whether remaining snapshot work justifies F24 board deltas or F38 general GET
cancellation. Both need bounded evidence and an explicit disposition. The Docs
extension requires an admitted successful board pilot. No timing improvement,
poll removal or protocol deferral is claimed from this source inventory.
