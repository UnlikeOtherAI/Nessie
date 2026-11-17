# Shell directory, attention and realtime qualification

Tranche C, edited on Minis. B's neutral composite helpers are merged through
749075b1e9. Integration qualification owns the final build, package tests,
Postgres chaos/recovery tests and browser runs. No final browser outcome is claimed here.

## Operations and outcomes

GET /api/shell/directory composes people, products, retired ids, channels,
projects, teams, favorites, personal assistant and active agent identities.
People have a display-only key; addressing retains its independent current-roster key.
Other members keep their existing facade keys. The shell frame renders while its
observers wait for these seeds; a composite transport failure enables their
independent recovery reads. Each member has exactly its DTO or its own refusal.
Unknown member faults use the shared normal error resolver, become generic 500
refusals, and leave other members usable. Serializer faults are server faults.

GET /api/shell/attention carries full sessionMe, billingAccess, alert summary,
unread DMs, bounded thread activity, presence, archive access, failed workflow
runs, banner and bounded news preview. Billing attention uses the existing
overview/reconciliation operation; its outcome is independent too. Its query
input activityLimit is explicitly validated and passed as the activity reader's
limit. Single routes retain their inputs and activity pagination metadata.

Both composite routes perform selected-team admission themselves, like boot,
so an ordinary billing hold becomes member refusals rather than preventing
recovery reads. Entitlement operations remain authoritative. No handler receives
a composite request/reply as a stand-in for another endpoint. shell-read.ts was
removed. HTTP adapters only serve their own single endpoints.

B's seedCompositeMember/data/refusal and refusal subscription bridge own cache
publication. Retry-on-mount is disabled for refused facade observers. Session
me reaches the session QueryClient above the team provider; billing reaches both
clients at the exact user/org/team/session key. An observed carrier marker stops
B's me/billing fallback timers only while a succeeding attention owner is mounted;
a transport failure or unmount restores them. No protected B provider was edited.

## Timer coverage

| Removed recurring read while carrier succeeds | Existing immediate events | Fallback without a complete event source |
| --- | --- | --- |
| alert summary, 15 s | alert.created, alert.read | attention every 60 s |
| unread DMs, 15 s | message.new, message.reply, message.deleted, thread.read | attention every 60 s for membership changes |
| shell thread activity, 15 s | alert.created, message.reply, message.reply.meta, message.deleted, thread.read | attention every 60 s |
| presence list, 20 s | manual presence mutation invalidates its key | attention every 60 s for other people and expiration |
| archive access, 30 s | no complete event source | attention every 60 s; archive writes still re-authorize |
| banner, 60 s; shell news, 30 s | local mutations invalidate existing key families | attention every 60 s for remote publications/preferences |
| invisible billing capability/overview, 60 s | no complete source notification stream | existing authoritative reconciliation inside attention every 60 s |
| session me, 60 s; billing access, 60 s | local preference mutations update session cache | full authoritative projections inside attention every 60 s |

The full News page retains its owning feed. Shell badges/notification previews
use a separate bounded preview key under the same news family. Closed alert rows
are disabled; opening the bell retains its normal owning list behavior. Inbox
pagination retains its owning page refresh. These are not hidden shell reads.

Presence activity plus push-surface reporting share POST /api/shell/heartbeat,
at 25 seconds while foreground. Their previous writers, suppression semantics,
logical sequence and lifecycle clearing remain. Hidden/unfocused recurring
heartbeats stop; hiding sends one lifecycle clear. React Query recurring reads
pause while hidden. The local activity detector is not network traffic.

Expected steady visible shell traffic is attention once plus at most three
heartbeats in a minute. This is a budget assertion, not a final measurement.
Agent surface polling belongs to E/F and must also be integrated before measuring.

## Fresh streams, recovery and rolling deployment

A new page opts into start=head. The new server acknowledges its organization
watermark with realtime.cursor; only then do initial shell snapshots start.
Live notifications queue during hydration. A frame crossing a snapshot causes
reconciliation through the existing coalescer. One page life retains its cursor
for reconnect/token rotation. Last-Event-ID takes precedence over start=head;
retention gaps and LISTEN recovery keep their existing behavior. Older clients
keep replay; an older server ignores the opt-in and the new client safely uses
its legacy readiness/replay path. The control event is inert for older clients.

The coalescer waits for an existing request and schedules a trailing read without
canceling the request in flight. DM read acknowledgements and events share it.
The original runtime replay and pruning implementations moved into focused files
without changing their public methods, locks, caps or SQL.

## Identity audit

Sidebar menus, direct-message shell rows, AgentIdentityProvider, HelperOf,
Designer identity labels, AgentCardMessage labels, mailbox headers, knowledge
comment authors and account access-check selectors use the identity directory.
It selects scalar display fields plus entitled binding ids, with the catalogue's
selected-team/system entitlement. Retired ids reuse their existing separate
operation and key. No instructions, model or tool policy are selected.
Provider/binding ids remain because sidebar availability treatment reads them.

All remaining useAgents callers still get the unchanged full catalogue hook:
agent todo/history pages; workflow designer/installation, trigger,
task-set, SMS, Kanban, executor, knowledge-space/document-trigger/comment,
other connection/account, search, local people roster, address-book and Threads
consumers. No slim record was substituted into their full-record inputs.

## Qualification commands for the integrator

Run the integrated production admin build first. Browser configuration:

- NAV_E2E_API_PORT=5631, NAV_E2E_ADMIN_PORT=5632
- NESSIE_API_PORT=5631, NESSIE_ADMIN_PORT=5632
- NAV_E2E_ADMIN_MODE=preview
- CHROMIUM_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe on Maxis

Run pnpm --filter @nessie/admin test:e2e:shell-traffic. It starts its own bounded
SSE stand-in and production preview, checks one directory and attention request,
no duplicate member reads, first connection head mode, a real idle minute <=4
requests, and a hidden minute with zero recurring requests. It uses synthetic
HTTP fixtures, not UOA or a database. Do not run it against occupied ports.

Also run the existing test:e2e:shell-boot, test:e2e:sidebar-menus and
 test:e2e:selected-team-recovery commands in @nessie/admin with their documented
fixture configuration. No screenshots or manual browser results were produced
in C; all browser runs were explicitly deferred by the orchestrator.

Package gates: test:shell-traffic in admin/api/runtime/team-admin;
test:shell-recovery in api/runtime. Use the integrated Turbo path, isolated
migrated DATABASE_URL, bounded concurrency and --no-daemon. Runtime/API recovery
covers Postgres replay ordering, scope, retention gaps and LISTEN recovery.
The new member tests cover typed refusal isolation, a generic unknown fault
reported once, explicit inputs, and refusal seeding into canonical query keys.

## Checks actually observed

- Final changed-source/test ESLint (direct executable, --max-warnings 0): exit 0.
- TypeScript transpileModule syntax check over 134 changed TS/TSX files: 0 diagnostics, exit 0.
- node --check admin/e2e/shell-traffic/run.mjs: exit 0.
- git diff --check: exit 0.
- Earlier Maxis filtered typecheck at 9711498668: exit 0, 92 tasks. This predates the composite carrier and does not qualify the final code.
- Earlier pure shell-traffic gate: exit 0, 14 tests, zero skips; head/coalescer negative controls exited 1 as intended. These predate final member tests.
- Later direct API tsc: exit 2 on a product-reader syntax error, subsequently fixed. No final full typecheck pass is claimed.
- Earlier Minis full typecheck was intentionally stopped when work moved to Maxis; its exit 1 is cancellation, not a code failure. A direct admin attempt interrupted by the provider outage has no completed outcome.
- Final package tests, Postgres migrations/tests/chaos, full typechecks, builds and browser suites: NOT RUN under the final integration-only qualification instruction.

No final database-query/UOA-round-trip/239-KB payload comparison was measured.
The head mock asserts one organization-scoped aggregate; the identity fake
asserts its projection and operations, not production SQL timing. Do not present
those as a real-stack performance result.

## Integration overlaps

Preserve A's request-read scope changes in alerts/billing and archive access.
The composite uses A's ForDisplay reader; GET /api/users uses the current
listSelectedTeamPeople/listCurrent path. Recipient freshness is unchanged. C's agent-index
change only delegates retired identities to its exported operation. C's alert
summary change delegates the HTTP-free admitted operation and preserves the
existing authority/materialization reader. C changes HelperOf's import and call
in E's About file. Keep B's boot exports and provider implementation when
resolving overlaps. C adds the carrier/fallback seam in B's me and billing hooks.

## Integration follow-up

C merged origin/t3/agents-fast at 078d734bb5. The merge preserves D's
list-row hook/projection and E's page reads/keys. Other useAgents readers
retain the integrated catalogue hook; directory seeds never write list/detail
or availability keys. HelperOf and B's carrier-controlled fallbacks survive.
A's user GET behavior (including unbound installations), alert capability cache,
and archive request-read scope are preserved in their shared operations.

ESLint checked 189 merge-touched/C-seam files: exit 0. TypeScript parser syntax
check on those files: exit 0, zero diagnostics. Both package script inventories
and both barrel inventories are retained. No Turbo, tests or browsers ran.

Remaining cadence decisions belong to D/E: agents/list.ts still polls every
60 seconds; the single-agent availability hook in agents/queries.ts still polls
every 30 seconds for local/system agents. These can exceed the idle-four
budget alongside attention and 25-second heartbeats. They were not removed
on faith during conflict resolution.

## People policy correction (17 November)

The original optimization of GET /api/users was reversed under the identity
policy ruling. It uses listSelectedTeamPeople/listCurrent again, with no completed
roster reuse. The service's listCurrent implementation was not changed. Existing
uoa-identity-users-route tests remain unchanged.

The composite people operation uses listSelectedTeamPeopleForDisplay/list and
rebuilds every response with toMemberDirectoryView, including administrator
responses. The fallback display endpoint is GET /api/users/display. Display
people seed userKeys.display (users/display), never userKeys.all (users).

A display row names the selected team's live rooms only. Both people may be
members of a room in another team, or of a deleted room; neither id is sent
(`memberChannelWhere` in `api/src/services/users.ts`, with
`api/test/people-display-team-boundary-db.test.ts` in `test:fast-shell`).
`GET /api/users` still loads memberships by organisation; narrowing that
inherited read is a separate change.

The addressing hook has staleTime:0 and refetchOnMount:always so opening a
recipient/management surface asks for a current roster. It is not seeded from
the shell and does not wait for the display composite.

All users-query consumers were classified:

| Consumer | Source and purpose |
| --- | --- |
| useShellDirectoryReads / useUserNavigation | Display; sidebar DM rows and saved navigation labels |
| ActorName/useActorNames | Display; audit/approval labels |
| ThoughtPersonRow | Display; thought author name/avatar |
| useAnnotationAuthors | Display; comment author identity |
| AccessReadoutDialog | Display; name of the person who shared a document |
| useAdministratorContacts | Display; advisory names, never permissions or recipient selection |
| useNavigateToDm | No users-query subscription; POST /api/dm/:userId resolves and authorizes the current recipient |
| useChannelConversationAddressBook | Current; opened Message recipient picker |
| ChannelWorkspace | Current; open channel membership/mention addressing |
| useMentionInviteGate | Current; mention recipient and invitation checks |
| ThreadsPage | Current; inline reply composers and mention choices |
| search/hooks | Current; active person search/DM destination choices |
| ComputerDetailPage | Current; computer sharing recipient choices |
| BoardWatchersEditor | Current; watcher selection |
| ProjectPeopleSection | Current; membership management |
| SpaceSettingsDialog | Current; sharing/access management, enabled only when open |
| ShareDialog | Current; share recipients, enabled only when open |
| MailboxSignatureSection | Current; mailbox ownership selection when enabled |
| ExecutorReviewDialogs | Current; review of a proposed person assignment when open |
| useAddComputer | Current; computer enrollment selection after an attempt starts |

The People admin roster keeps its existing current membership facade/key.
The task's remaining users-key consumers are cache maintenance, not readers:
DirectoryRealtimeBridge, directory-realtime, member-roster, statuses/hooks and
channels/hooks. Their invalidations still reach active current reads. Realtime
identity repair also updates an existing display cache, removing deactivated
people and preserving previously permitted channel ids; it does not copy
management fields or a current admin's private channel ids into display data.
Saved navigation references the display source. No display snapshot creates or
overwrites a current-roster cache entry.

Regressions added: shell-people-policy.test.ts checks the production composite
operation uses only list, shapes administrator/local display rows as members,
and the single route uses only listCurrent with a new read after completion.
The original four failing identity tests were not modified.
shell-composite-cache.test.ts checks display seeding cannot create/overwrite the
current key. The shell-traffic browser fixture now uses Create new > Message
to assert cold/idle users requests =0 and opening the picker users requests =1.
These tests were written but not run locally under the qualification rule.

Architecture correction: announcementKeys now lives in
facades/announcements/keys.ts and shellKeys in facades/realtime/keys.ts; display
people are declared in facades/users/keys.ts. Imports were updated. No introduced
key-family declaration remains outside a facade keys.ts.

The orchestrator reported earlier integrated gate exits of 0 for shell-traffic,
shell-recovery, selected-team-admission, request-timing and live-entitlements.
Those precede this policy correction. Final qualification must rerun fast-shell
(including unchanged identity tests and the added policy tests), shell-traffic,
admin-architecture and the browser suite. Local typecheck was not run because
team-admin/executor-manage dist declarations are missing; dependencies were not
built. No Turbo, package tests or browser suite ran during this correction.
