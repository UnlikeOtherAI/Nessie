# Admin audit remediation verification

The parent-owned issue checklist is `docs/plans/2026-10-14-astra-audit-remediation.md`.
This guide describes the focused frontend regressions; source inspection is
never recorded as a browser or server pass.

Run the render-free regression gate through Turbo:

```powershell
pnpm exec turbo run test:audit-admin --filter=@nessie/admin --concurrency=1
```

It builds workspace dependencies and covers acknowledged create/publish retries
(N-31), discarded patch rollback (N-33), live entitlement application and saved
read scope (N-29), authenticated initial URL guards (N-55), correlated board
OAuth completion (N-54), and existing native callback/return-path rejection
cases (N-56). The gate uses no database; no PostgreSQL coverage is claimed.
The Markdown renderer and stable content-mutation tests (N-59) are UI tests
and run locally through `admin/scripts/run-tests.mjs ui
test/message-markdown-attachment-images.test.ts test/content-mutation-identity.test.ts`.

After building frontend dependencies, run the headless browser gate on this
worktree's own unused API/admin port pair:

```powershell
$env:NESSIE_API_PORT = '5584'
$env:NESSIE_ADMIN_PORT = '5585'
pnpm --filter @nessie/admin test:e2e:audit-admin
```

The gate refuses occupied ports. It runs the actual changed components in a
dev-only fixture and a controlled HTTP API, with desktop and phone screenshots.
It verifies a protected project refresh followed by a name save sends no
visibility change (N-27); rapid board bindings remain combined (N-32); pending
newsletter edits followed by undo are serialized and preserved (N-36); new
document drafts remain distinct across spaces and folders (N-34); discarded
optimistic switches all return to their confirmed state (N-33); standalone
document Edit saves the existing body and History opens (N-30).

It also observes zero external image requests from agent, unknown and streamed
Markdown while human, authenticated attachment and reviewed previews still
render (N-28). A separate browser context with no Playwright request routing
tests a real immutable HTTP attachment response, an account switch and a denied
second network read (N-50). Another real cross-origin HTTP hop proves authorized
signed downloads work and the object store receives no bearer (N-55).
Live `/me` role updates retire and reset content without signing out (N-29).
The shipped nginx CSP is applied to the rendered announcement Play flow and a
foreign-frame negative test (N-35). The provider frame is replaced with a local
controlled response; no live YouTube or OAuth provider is contacted.
The browser proves an authorized embed is rendered, not actual third-party
media playback. Vite's development-only inline React preamble is served as a
same-origin module for that case, without broadening the shipped CSP.
The publication is acknowledged exactly once (N-59), after mutation methods
were made stable through equivalent renders while retaining their generation
guards. Dialog evidence waits for overlay transitions and checks that the
active close control is above every backdrop.

Board sign-in uses one popup lifecycle in the project source dialog, integration
detail, account directory and account reconnect controls (N-54). An exact
popup/origin/attempt match triggers authorized refetch; Trello's intermediate
token additionally requires a Trello attempt and is submitted by the
bearer-bearing opener. The popup receives a bounded result acknowledgement
without credentials. Success, denial, replay rejection and all four doorways
are exercised; no real provider tokens are used. The server half must be
integrated before this new protocol can work against a real installation.

Evidence defaults to `~/.nessie/testing/admin-audit-20261014`, outside the
worktree; `ADMIN_AUDIT_EVIDENCE_DIR` can choose another durable directory.
No browser/UI suite is added to CI.

Usability invariants: human image sharing, authenticated attachments, authorized
signed downloads, document content/history, current destination drafts and
continuous signed-in access are preserved. Security completion notifications
only ask the existing authorized account read to refresh; they grant no access.
Partial publication recovery reuses a returned id; a lost creation response
before its id arrives is a separate unverified gap, requiring a server
idempotency contract rather than a guessed browser repair.

## 2026-10-14 local evidence

On Maxis, the full admin unit suite passed 2,625 tests with zero skips through
Turbo; the dependency build closure was restored from its shared cache. The
focused rendering/identity run passed 18 tests with zero skips. The final
admin typecheck passed all 11 tasks (10 dependency cache hits and the changed
admin compiler), at concurrency one with the existing 5 GiB compiler bound.
Changed-file ESLint, translations in all seven locales, navigation surfaces,
admin layer boundaries, Markdown structure, test discovery and diff whitespace
checks passed.

The headless Chromium HTTP fixture passed the desktop and phone scenarios and
the security cases above. It first primed an actual immutable HTTP response,
confirmed reuse without a network request and observed cross-account reuse
under the old browser policy using synthetic identities. The guarded helper
then bypassed that cache and received the second account's refusal from the
network. It also followed a real redirect to a separate fixture HTTP origin;
that origin received no Authorization header.

The announcement iframe response was controlled test content, and development
HMR sockets were refused under the unchanged production connection policy.
No live video playback, OAuth provider, PostgreSQL, native app build or
production deployment was exercised. Server OAuth/state/cache-header changes
belong to the boundaries branch and need integrated verification.

## Profile-cache retirement and lifecycle follow-up

N03/N29 remove UOA profile and organisation/team directory payloads from
read snapshots, including older owned account/team namespaces that are not
activated. Product-only projects, boards, cards, agents, favourites and
conversation lists remain; human-authored product text and subject references
are preserved. Agent-owner profiles and human card display names are removed.
Corrupt snapshots are retired; drafts and unrelated storage are untouched.

N64 fixes React StrictMode effect replay discarding hydrated product queries.
Ordinary teardown stops subscriptions and pending saves/queries; a real content
retirement still clears admitted memory and disk through the abort listener.
N65 uses existing sidebar loading/error/Retry states for cold directory reads.
N66 preserves a known ticket assignment while its canonical name is unavailable,
using the existing localized Assignee label; real unassigned and provider-person
presentation remain covered.

On Maxis, 54 focused cache/menu unit tests and two focused rendering tests
passed with zero skips via the lightweight direct runners. Changed-file ESLint,
Markdown structure, test discovery and diff checks passed. Final integrated
Turbo/typecheck validation remains queued under the shared compiler limit.

The real-app headless read-cache journey passed desktop and phone reloads,
background replacement, warm channels and cross-account isolation. Canonical
authentication/directory reads were live for board-placement checks; only board
and card refresh requests were held. A separate all-read delay proved disk
profiles stay absent; a controlled channel-directory 503 rendered Retry and
recovered on the same surface. Saved assigned cards retained assignment and
received the canonical name when refresh resumed. Screenshots live outside the
worktree at `C:/Users/ondre/.nessie/testing/admin-audit-20261014/read-cache`;
phone cached board and desktop retry/updated board were visually inspected.
No PostgreSQL, real UOA provider, production bundle or native build was used.

This is not full offline-page support: live team/project placement and canonical
identity reads remain necessary for the complete sidebar and dependent pages.
Product bytes/drafts survive that dependency; no fake identity fields are
created to bypass it.

## Channel lookup follow-up (N67)

The channel workspace retains direct channel-read loading/error state and
places its existing conversation surface behind ChannelLookupBoundary. Pending
lookups render a skeleton; unavailable or unadmitted selected channels render
Retry. A null channel never advertises Members (0). Composer hooks and routed
overlays remain mounted in their owning workspace. A proven empty conversation
still renders normally. The workspace remains below the 500-line cap.

The focused rendering regression passed on Maxis (one test, zero skips). The
final headless read-cache journey passed desktop and phone, including a stored
unsent draft, selected-route recovery, zero message POSTs, generic-to-canonical
assignee labels and account isolation. Both sidebar groups' Retry controls are
asserted independently before the settled outage screenshot; clicking the
Projects group's Retry restores the shared canonical channel read and both
groups. The channel lookup boundary also recovers and restores the draft.

Evidence defaults to the current OS home outside the checkout, with the existing
NESSIE_AUDIT_EVIDENCE_DIR override. The settled desktop-directory-retry.png was
visually inspected with both sidebar Retry controls and the main lookup error
visible. The fixture serves the exact full channel-directory envelope and
current all-room/communications response shapes. Warm navigation asserts cached
messages remain visible while refreshes are held: read acknowledgements
intentionally invalidate history, so a zero-request count is not its contract.

Changed-file lint, test discovery and whitespace checks passed; final combined
Turbo/typecheck remains queued. No live UOA/provider, database, native build or
production verification is claimed.

## Team-only directory consumer (N08)

The existing picker derives local/supplemental rows from selectableTeams and
ordinary SSO rows from uoaTeams. It never reconstructs team doorways from a
project membership tree. Names and audience flags remain live memory data.
The optional Team.projectId represents only an explicit placement request;
team-only selections omit it. Response-loss recovery compares any requested
project with the authoritative returned session context. Existing account,
SSO, organisation-wide and invitation surfaces remain the owning doorways.

Maxis focused directory/account/recovery tests passed (17 tests, zero skips).
The headless `pnpm --filter @nessie/admin test:e2e:audit-teams` journey passed
desktop and phone: canonical named teams with empty visible project membership,
denied target admission retaining the original team, retry on the same row,
exact project-omitted request JSON, and a second signed-in account's current
team without an extra placement write. Eight settled screenshots were visually
inspected under the external team-directory evidence folder.

This journey drives the real app against controlled HTTP responses, not a live
API/UOA provider. Its existing NESSIE_AGENT_EMAIL_E2E_FIXTURE=1 dev flag aliases
workspace schemas/client sources so stale built declarations cannot strip the
new DTO. Other flag effects only select an unused fixture prebundle/build entry;
no product behavior reads it. No production build or compiler ran for this
journey. Final built-declaration/Turbo checks and integrated server admission
proof remain queued; backend source belongs to the identity branch.

## Existing realtime-gap client contract (N02)

The bootstrap regression parses canonical realtime.gap SSE bytes through the
actual stream reader, in fragmented chunks, for replay_truncated, replay_scope_missing and
replay_unavailable. Gap markers carry no id and do not advance the previous
replay watermark. The existing handler refreshes a mounted Infinity-fresh REST
query and marks dormant queries stale using a real QueryClient/QueryObserver.
Ordinary events do not bootstrap. API formatter tests cover the producing side
separately; the Admin test no longer depends on a server file's source syntax.

Maxis direct bootstrap/shared-stream/rotation tests passed (23 tests, zero
skips). The unchanged shell still mounts the recovery hook (manual source
inspection); no new UI or stream behavior was introduced. This is the client
contract proof, not a live-server legacy replay or database authorization proof.
Final integrated Turbo/typecheck and producing API gates remain separate.

## Pushed Admin checkpoint built validation

The clean source checkpoint `3157df711` was validated on Maxis with
NODE_OPTIONS=--max-old-space-size=5120, TURBO_CONCURRENCY=1 and TZ=UTC:

- `pnpm exec turbo run test:audit-admin --filter=@nessie/admin --concurrency=1`: 164 passed, zero skips; ten tasks succeeded, five dependency cache hits, 52.838 seconds.
- `pnpm exec turbo run test --filter=@nessie/admin --concurrency=1`: 2,631 passed, zero skips; ten tasks succeeded, nine dependency cache hits, 31.49 seconds.
- `pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`: all 11 tasks succeeded, four cache hits, 95.452 seconds. Changed schema/client declarations and Admin were actually compiled.

DATABASE_URL was exported only as a dummy for these frontend-only gates; no
PostgreSQL coverage is claimed. Unwired N60 preparation was excluded through
an exact owned stash and is not part of the verified source checkpoint. This
is Admin-branch evidence, not the final combined parent/server verification.
The compiler reservation was explicitly released after all jobs exited zero.

The producer's later replay_unavailable reason was added to the existing
client parser table and the four bootstrap cases passed directly with zero
skips. The event handler's behavior is unchanged for every reason; no broad
rerun or new UI was needed for that table-only follow-up.

## Document save ownership and durable creation (N60, N62, N68)

Documents owns the normal and standalone editor through KnowledgeEditorPane;
the existing New document doorway opens that shared PageEditor. Platform Skills
uses the same editor with its separate provider contract. A save clears and
closes only its submitted, still-mounted, uncovered editor with unchanged
human words. Typing stays available. A late success cannot clear another
scope, a replacement mount or newer text. Platform Skills retains acknowledged
creation IDs and original revisions for explicit retries while mounted; reload
receipts are not claimed for that provider. Save errors render beside the title.

Native creation durably stores the UUID and exact original input in the scoped
human draft and verifies that write before POST. Remounts and unknown outcomes
resolve the authenticated team/actor/space receipt; cached page IDs never choose
request targets. Initial content/version proof must match before adopting its
page. Unsupported providers and permanent deletion preserve the draft and key.
Acknowledged counters and pending commands use a separate scoped product record
through the same local-storage primitive as useDraft. A late acknowledgement
never rewrites human words. Pending commands persist before each write, and
recovery checks the exact prior baseline or one-step outcome. A newer writer's
state is a conflict, never a fresh overwrite baseline. Content updates use
If-Match; location-only retries use the move endpoint with If-Match and omitted
position, creating no content version and guessing no paginated sibling index.
Publish uses If-Match and expectedVersionId; the exact published version resolves
a lost response without another publication effect. Successful owning completion
retires the draft and recovery record. Replays require explicit Save/Publish.

Maxis focused editor/recovery unit checks passed 26 cases, zero skips; seven
useDraft UI cases passed, zero skips, including quota/serialization refusal
before server work. Changed-file lint passed. The real Platform Skills router
journey and focused delayed-save recapture passed at 1280/390; six settled
screenshots were inspected. The shared KnowledgeProvider/editor headless
journey passed both sizes: lost committed creation followed by reload, restored
newer words/folder and exact same-page counts; lost publication followed by a
location-only Save as draft; quota refusal plus same-key retry. Its controlled
HTTP transport asserts page/version/move/publication counts and CAS headers.
Eight settled screenshots were inspected in the external admin-audit-20261014
directory. The completed fixture screenshot is only its saved-ID output.

Run only native recovery with ADMIN_AUDIT_CREATION_ONLY=1 and the existing
`pnpm --filter @nessie/admin test:e2e:audit-admin` on this worktree's fixed ports.
Platform Skills uses PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY=1 with its existing
headless command. UI suites stay outside CI. This is product-component evidence
against controlled HTTP effects; live provider, Postgres receipt/authorization,
final integrated Turbo/typecheck and CI remain separate gates. The native API
contract belongs to the workflow branch.


## Canonical nullable current-self name (N03)

MeUser.displayName follows the canonical UOA profile and may be null. Admin keeps
that raw nullable value in its DTO, account avatar inputs and native account
bridge. A presentation-only userDisplayLabel supplies the existing localized
Unknown user label for missing names on profile/account/chooser/self-directory
and current-self message surfaces. Known canonical strings remain exact; no
email-derived name, stored identity or editable email field is introduced.
UserAvatar accepts null and uses the existing absent-initials fallback.

Focused label/directory/menu/avatar checks passed 62 cases with zero skips,
covering null without identity mutation and exact canonical Unicode,
whitespace and email-shaped names. The affected rendered journey exercises
actual lazy routes, shell, profile, shared avatar, account menu and its Your
settings doorway against controlled HTTP responses at 1280/390. It uses the
existing NESSIE_AGENT_EMAIL_E2E_FIXTURE=1 dev source aliases so the nullable schema
is loaded without stale built declarations. No compiler or database gate is
claimed by this source-alias browser evidence; final integrated checks follow
the identity owner's schema/API prerequisite. Both null/non-null browser cases
passed at both sizes, including the existing account-to-profile doorway; eight
settled screenshots were inspected under the external nullable-self-name folder.
The self-directory retains raw null for the shared avatar so a neutral text label
never becomes different initials for the same person. UI checks stay local/headless.


The current UOA self row does not read avatarUrl or avatarAttachmentId from the
users directory: omitted canonical self fields stay absent and the shared avatar
still receives the self ID for its authenticated BFF. Existing local no-IdP
photo precedence remains unchanged. Focused positive/negative/current-self and
local-photo regression passed 18 cases, zero skips. The affected 390px headless
case injects stale directory URL/attachment fields and verifies zero requests for
either; its profile/account screenshots were inspected. Prior unrelated rendered
journeys were not repeated. Built-declaration verification remains coordinated.


## Final integrated Admin validation

Maxis validated frozen source 585cc92f106d6cab9c808343e8b915181b5b8556,
parent 34386bf4f plus the scoped UOA self-avatar correction (original 6103c164f).
The serial Turbo gates used concurrency 1, a 5 GiB Node heap and TZ=UTC:

- test:audit-admin on @nessie/admin: 182 passed, zero skips; 10 tasks succeeded, 3 cache hits, 53.262 seconds.
- test on @nessie/admin: 2,650 passed, zero skips; 10 tasks succeeded, 9 cache hits, 27.547 seconds.
- typecheck on @nessie/admin: all 11 tasks succeeded, 4 cache hits, 69.604 seconds.

Changed schema, database declarations, client-core, spreadsheet, runtime,
mock-LLM and Admin compiler inputs actually ran; unchanged dependency results
used the shared cache. DATABASE_URL was exported only as a frontend dummy;
these results claim no PostgreSQL or live-provider coverage. Server receipt and
identity authorization verification belongs to the respective owner gates.
Prior headless rendered evidence remains scoped as recorded above.
All three sessions exited zero. The assigned worktree had no remaining child
processes or listeners on its fixed ports, and its compiler lease was explicitly
released. This evidence-only follow-up changes no tested runtime source and
requires no repeat compilation or browser journey. Final CI/PR acceptance and
worktree/branch cleanup remain with the parent integration owner.


## Nullable historical message authors (N03 continuation)

The existing feed, reply/root fetches, author doorway and author drawer preserve
an explicit human author ID with a canonical null name. That name renders the
existing neutral label rather than the viewer or an older users-directory name.
Canonical labels remain exact in every language; no label text is classified.
The shared avatar interprets avatarAvailable structurally: false suppresses URL,
attachment, cached image and BFF sources immediately; true permits a canonical
image even when the name is null. Undefined availability and genuinely absent
optimistic author metadata retain local no-IdP behavior. The drawer keeps the
embedded canonical identity instead of reviving directory name/image/profile
fields; the reactor memo lets authoritative null replace a stale directory label.
The reduced thread-activity root/reply author type derives nullable displayName
from the shared message contract and leaves product history/read markers intact.

There is no new message persistence path or redaction policy. Thread reads in
facades/threads/queries.ts use ordinary in-memory QueryClient entries. The only
Admin query snapshot writer, createTeamQueryState/createReadQueryCache, projects
through read-cache-policy.ts's existing explicit allowlist. It excludes
threadKeys.messages, threadKeys.message, threadKeys.repliesOf and thread activity
along with all message bodies. The focused persist/hydrate regression proves
canonical author presentation never reaches that file, unsupported old message
snapshots cannot replace current history, allowed product directories survive,
and live product content/timestamps/message and author IDs are not rewritten.

Maxis focused author/cache/avatar/activity checks passed 31 cases, zero skips;
two actual reactor-hook UI cases passed, zero skips. Changed-file lint passed.
The headless historical-authors journey uses the real ChannelMessageFeed,
MessageAuthorAvatar, shared UserAvatar and ChannelUserInfoDrawer with a data
router and controlled HTTP responses. At 1280/390 it verifies an unnamed active
author with an image, immediate image revocation without stale URL/attachment
reads or another BFF read, exact non-English historical labels, preserved local
images, stale-directory refusal in the drawer, and the same stable-ID author
entry point. Six feed/drawer cases passed; only the two active cases were repeated
for positive image screenshots and the final BFF-read assertion. Eight settled
screenshots were inspected in the external historical-authors evidence folder.
The fixture's denied conversation is controlled transport evidence, not a live
API authorization claim. The existing UI suites remain local and headless.

Source prerequisite is identity acfee1a64; backend historical-reader integration
and actual built-declaration/Turbo gates are separate pending verification. The
prior 585cc integrated gate above predates this author-consumer continuation and
is not claimed for these new runtime edits. No compiler lease was used here.


The open-drawer lifecycle exposed a retained selection snapshot: revoking the
current row's image left the already-open drawer showing its cached image.
The drawer now resolves current admitted embedded author data by the selected
stable ID, without consulting a directory fallback or mutating the selection.
Its owning ChannelInfoDrawers supplies the current thread messages. Missing or
mismatched author metadata never substitutes another person's identity.
The DM effect remains keyed to the original selection, so a presentation refresh
does not close/reopen the drawer or issue another conversation request.

Six focused author-identity cases passed, zero skips. The active-only headless
transition passed at 1280/390 with the drawer already open and its image loaded:
current availability true-to-false removes row and drawer images, retains the
same dialog DOM node, and causes no further BFF or stale-source requests. The
stable-ID conversation doorway is invoked once. Two settled post-change images
were inspected; the exact pre-fix failure screenshot remains in external evidence.
Changed-file lint and whitespace checks passed. No unrelated UI journey or
compiler was rerun; integrated compiler/backend acceptance remains pending.


## Combined historical-author validation

Maxis froze a1b995530d36b405a3b9f974d4d41caca8bae35a, whose tree exactly
matches parent 72b086e57 including historical-author backend and held-open
drawer consumers. Serial bounded Turbo verification completed:

- test:audit-admin plus thread-activity-cache.test.ts passthrough: 194 passed, zero skips; 10 tasks succeeded, 0 cache hits, 36.683 seconds.
- Admin typecheck: all 11 tasks succeeded, 7 cache hits, 39.431 seconds; changed client-core, sign-in surface and Admin checks actually ran.

The installed Turbo CLI was invoked directly through Node to preserve its
passthrough separator after the pnpm/PowerShell wrapper rejected the initial
command before starting a task. Source inputs were unchanged. Both jobs used
concurrency 1, a 5 GiB Node heap, TZ=UTC and an exported frontend dummy
DATABASE_URL; no PostgreSQL/live-provider coverage is claimed. The ordinary
unit suite and unchanged headless journeys were not rerun. Previously recorded
affected author/drawer rendering evidence remains separate.
Both sessions exited zero; owned child/listener counts were zero and the
compiler reservation was explicitly released. This note changes evidence only.

## Agent-card canonical people rendering

The parent 9aff8ab29 checkpoint includes identity ccb2f9091's canonical
waiting/resolution/chat-answer readers. No Admin production change was needed:
the existing ChannelMessageFeed and AgentCardMessage renderers already consume
the unchanged presenter contract. The focused agent-card-people fixture renders
the actual card through both channel and reply-thread message surfaces.

On Maxis, headless 1280/390 checks passed all 14 distinct viewport/state
combinations (28 rendered surfaces): exact Czech/Chinese waiting names,
unresolved waiting names using the existing generic answer text, actionable
cards with unresolved people, named/null resolvers, and named/null chat answers.
The actionable case preserves the enabled control and sends exactly one POST
with the original card/action key; both surfaces refresh to the resolved state.
Card/message/thread IDs and resolution user IDs remain stable. No viewer-name
substitution, literal null/undefined, page exception or horizontal overflow was
observed in passing cases. All 14 settled screenshots were visually inspected
under the external admin-audit-20261014/agent-card-people evidence directory.

The first attempt corrected a harness-only expected POST payload to include
its existing empty values/secrets objects. A later full run passed seven desktop
and three phone states before a phone title-load timeout; the remaining four
phone states then passed in one targeted run with added diagnostics. This is
coverage across scoped runs, not a single uninterrupted full-matrix pass.
Changed fixture lint and whitespace checks passed. The controlled HTTP fixture
proves renderer behavior; it does not claim live UOA, database or authorization
coverage. No compiler, ordinary unit suite or previous UI journey was rerun.

## Machine-access human attribution

The parent 5b97030fa prerequisite carries identity a4f5ef1d1's nullable
TriggerMachineAccessView.author.name, ExecutorStandingPolicyRow.authorName and
ExecutorCodingSessionRecord.ticketWork.authorName contract. Stable IDs and action
fields are unchanged. The reachable computer Standing access panel uses the
existing localized neutral user label for a missing policy author in its setup,
preparing/suspended explanation and End confirmation. Computer sessions preserve
raw null in the page model and apply the same label only at the existing visible
and unreadable-ticket presentation. Canonical non-English names remain exact;
there is no directory, viewer or stored-name substitution and no identity writer.
The owning surfaces remain the computer's Standing access panel and Sessions
tab, reached through the existing computer detail page.

The trigger presentation helper already uses its existing ownerFallback and
omits a null ended-by label. Its focused regression includes canonical and null
names with stable author IDs and viewerIsAuthor preserved. This is **not**
rendered trigger acceptance: the bounded production reachability check found
TriggerDetailPage rendering TriggerDetail, whose ticket information comes from
useTicketTriggerFacts, with no machine-access section or equivalent inline
author/ended-by presentation. machineAccessStateLine and useTriggerMachineAccess
have no production caller. AgentTriggerPanel contains no such presentation
either. The current machine-access standard explicitly retires per-trigger pools
and the second permission card in favor of Computers assignments. These legacy
API/helper tests therefore do not justify recreating a retired trigger surface;
this attribution change adds no new screen, control or doorway.

Focused standing-presentation, trigger-presentation and computer-model regression
cases are added for the combined source checkpoint. They have not been executed
through Turbo yet because the shared compiler slots are reserved elsewhere.
No current compiled/typecheck or database coverage is claimed by this tranche.

The focused Maxis headless fixture uses the actual ExecutorStandingAccessPanel
and ComputerSessionsTab: named/null authors at 1280/390 passed with preparing
and suspended rows, readable/unreadable ticket labels, the same ticket link,
Watch/Close callbacks carrying the same session IDs, and one End POST carrying
the same policy ID and empty body. Two initial harness selector mistakes
(hidden responsive copies and combined ticket-link text) were corrected before
the full four-case pass. Eight screenshots were inspected. The phone suspended
explanation exposed the shared auto table's max-content sizing; the panel now
uses DataTable's existing fixed layout, bounded single-column tracks, wrapped
state text and an explicit End-column width. Span/grid-only constraints were
insufficient on visual review. A viewport-bound assertion caught the remaining
table overflow, and final desktop review caught the End-column sizing need.
The final full four-case rerun passed both authors at both widths with the
explanation and End control bounded inside the viewport. Its eight updated
screenshots were inspected. Session rows retain their existing single-line
truncation. No page exceptions or document overflow occurred in passing runs.
Changed-file lint and whitespace checks passed. Controlled HTTP/callback proof
does not claim live UOA, database or server authorization coverage. Vite/browser
children ended and owned ports 5584/5585 had no listeners.

The exact three-file Admin gate is `test:machine-attribution`, using the existing
unit-only run-tests runner. Export DATABASE_URL and TZ=UTC, then invoke
`pnpm exec turbo run test:machine-attribution --filter=@nessie/admin --concurrency=1`.
It retains the normal `^build` prerequisite and dependency caches, passes those
two environment variables and disables caching of the test result. It does not
append these files to the ordinary full suite or audit gate. This command is
configuration checkpoint; execution and the subsequent Admin typecheck awaited an
explicit compiler allocation. Its frontend tests do not claim database coverage.

### Combined machine-attribution validation

The allocated Maxis gate froze b64e0a5dce7537a948e8022930b6eb69537c6091,
tree 49c4b5839b5e18f22b7f240e70b7ff51a7ff7c4c, identical to parent ee5f05d2f
including the canonical machine readers and shared historical-person projector.
The dedicated three-file `test:machine-attribution` gate passed 21 tests,
zero skips: all 10 Turbo tasks succeeded, 7 cached, in 8.045 seconds.
Subsequent Admin typecheck passed all 11 tasks, 9 cached, in 36.156 seconds;
client-core and Admin checks actually ran. Both sessions exited zero.

The normal dependency chains remained intact. Commands used the installed
Turbo CLI through Node, serial concurrency 1, a 5 GiB heap, TZ=UTC and the
exported frontend dummy DATABASE_URL. No PostgreSQL/live-provider coverage is
claimed. Source stayed frozen throughout; no ordinary/full/audit unit suite,
completed headless journey or native build was rerun. After both gates, the
worktree was clean, scoped owned child count and 5584/5585 listener count were
zero, and the compiler reservation was explicitly released. This follow-up
changes evidence only.

## Admitted DM people and nullable PA presence

The reviewed contract prerequisite is identity 1b89004a8 via parent 044fd692a.
Existing sidebar people and quiet starred-person rows now consume admitted
directMessageParticipants independently of broad UserRecord membership. Explicit
null/false defeats directory names, stored channel labels and stale image URLs
or attachments. Current-self presentation still comes from canonical me; an
omitted local no-IdP projection retains its prior behavior. SidebarNav supplies
its existing structural UOA context so an unprojected bound mutation ACK remains
neutral and does not request a portrait. Generic channel ACK cache updates retain
an existing canonical label/participant/PA projection; an explicit new projection
replaces it, including null/false or an empty array.

The existing PA feed, reactor, member-avatar label, participant drawer and mention
picker use canonical names or their existing generic Personal Assistant label.
Own PA presentation retains its translated product label. A null mention token
never enters token-string sorting/matching, while picker selections retain the
agent/principal address and binding identity. The renderer also handles a channel
whose only mentionable entities are PA presences. No new surface or identity
writer is introduced. Existing canonical server channel labels continue to name
person/group DM views and group/sidebar entries; the broad UserRecord contract
is unchanged.

Four focused presentation/cache-merge cases and one enriched-channel persistence
regression are authored. The existing allowlist is unchanged: channel list and
single reads, including participant names/availability and PA names/tokens, are
excluded from disk. The regression pins serialization exclusion and refusal of
old enriched snapshots without rewriting current admitted IDs or product data.
These unit checks await the combined compiler allocation; no execution is
claimed yet.

The Maxis source-backed headless fixture uses actual SidebarMenu/channel-menu
rows, useChannels/useStartChannelConversation, ChannelMessageFeed, the PA member
row, useChannelMentions and MentionInput. Named-to-null/false updates and uncached
neutral ACK-to-canonical-read journeys passed at 1280/390. It uses the existing
development-only source aliases so the new schema is read without a compiler.
Assertions pin current-self labels, stable person/channel/favorite/mention IDs,
current selection, unread count, exact conversation POST, image revocation without
new BFF/stale-source reads, and structured PA mention selection after null names.
Group fixtures carry the real list contract's isGroupDm flag and canonical/generic
labels. They are controlled HTTP evidence, not live list-producer or UOA proof.

Initial screenshots exposed a quiet starred ACK portrait before canonical
admission. Those two before-fix images are preserved. After the structural UOA
fallback correction, only the affected ACK journeys were repeated at both widths,
including the favorite-target assertion. Eight final-state screenshots were
inspected under external admin-audit-20261014/dm-people evidence. Fixture output
showing callback IDs is diagnostic-only. No unrelated UI journey or heavy gate
was run. Changed-file lint/whitespace checks passed; browser/Vite children ended
and owned ports 5584/5585 had no listeners.

The dedicated `test:dm-people` Turbo gate selects exactly
dm-people-presentation.test.ts, sidebar-dm-conversations.test.ts,
channel-mentions-agent-entitlement.test.ts and read-query-cache.test.ts through
the existing unit-only runner, with normal `^build`, cache false, DATABASE_URL
and TZ environment forwarding. It avoids adding unrelated full/audit tests via
passthrough. Execute only after the combined checkpoint receives a compiler
allocation; the new focused task has not yet run. A separate drawer-only journey
passed at 1280/390 using the actual PA participant drawer after canonical null,
with its generic title/name, existing Close action and no stale agent name.
Those two settled screenshots were inspected alongside the eight source-state
screenshots. No completed journey was repeated for that drawer-only proof.

### Combined DM/PA validation

The initial exact four-file gate on frozen 692230c1e passed 36 tests and failed
one new fixture assertion, zero skips (9/10 Turbo tasks, 8 cached, 6.368 seconds).
TanStack structurally shared the value when it was inserted, before hydration.
The corrected fixture captures admitted list/single cache values after insertion
and proves hydration preserves those references plus the complete expected data.
No product behavior changed for that repair.

On frozen 0f5d9bb5f78d8f550d3dd3fda31588f56e856f94, matching parent 0407b2f81's
tree 5750ab64845f2879013a6c2818d1e5c3a88d1a01, test:dm-people passed all 37
tests, zero skips: 10/10 tasks, 9 cached, 3.602 seconds, exit zero. Admin typecheck
then reported branded map/array inference, an unbranded fixture self ID and an
optional avatar-name type (10/11 tasks, 9 cached, 36.336 seconds). Reviewed typing
corrections use explicit string lookup keys, the same canonical self ID bytes and
the existing pure name helper inside the already-guarded PA branch. The next
typecheck on da0c48d2a found only the standalone fixture's omitted required
channelId (10/11 tasks, 10 cached, 33.803 seconds); explicit null preserves the
previous standalone behavior. Both unsuccessful typecheck sessions exited 2.

Final Admin typecheck on frozen d5a995f2ef36d96513af4494c2c73f803e3e04cd,
tree 01569a945beaedd4e376899cc3c9f3ef22f1aeb2 identical to parent 5500cc9e2,
passed all 11 tasks, 10 cached, 35.542 seconds, exit zero; Admin actually ran.
The passing unit gate and completed UI journeys were not repeated for the
reviewed typing/fixture corrections. All gates ran on Maxis through normal
Turbo prerequisites, serial concurrency 1, a 5 GiB heap, TZ=UTC and the exported
frontend dummy DATABASE_URL. No PostgreSQL/live-UOA coverage is claimed here.
The source stayed frozen during each runner. After the final runner, the owned
worktree was clean, child count and 5584/5585 listener count were zero, and the
compiler reservation was explicitly released. This checkpoint changes evidence
only; the wider N03 audit remains open.

## Ticket assignee and source-owner presentation

The existing nullable TaskRecord.assigneeName/ownerName and
BoardSourceRecord.connectionOwnerDisplayName contract needs no new DTO. One
concrete client fallback was in TaskDialogMeta: its ordinary retained human
selection used the assignee directory's label, or looked unassigned when that
person was absent. The dialog now uses its admitted ticket name or the existing
neutral user label for the unchanged bound human draft selection and matching
option text. The small canonicalTaskAssigneeLabel presentation rule is shared
by those two uses. No former person is added to assignable options. Choosing
another person retains their normal label and assignment action; delegated,
agent and local no-IdP behavior keep their existing treatment.

The board/list TicketAssigneePill and three source-owner captions already use
canonical nullable fields with neutral text. Their runtime code is unchanged.
Ordinary ticket ownerName has no additional UI consumer in this scope. Task
update/assignment and source mutations ignore full acknowledgement records and
invalidate their reads; no DM-style upsert correction is needed here.

The cache policy is unchanged. Board-card human assignee/owner names are already
redacted, while source list/detail, source connections and presented-ticket reads
are excluded. A new serialization/legacy-hydration regression pins those facts,
preserving stable IDs, authored title and timestamps, and admitted in-memory
data. Its ticket fixture is factored for reuse by the existing metadata test.
Two focused presentation cases cover exact non-English/null names and the
unchanged local/delegated/agent/changed-draft rules. They await the combined gate.
The dedicated unit-only test:ticket-people selects exactly
task-assignee-presentation.test.ts and read-query-cache.test.ts through normal
Turbo ^build, cache false, DATABASE_URL and TZ forwarding; no compiled check
has run for this tranche yet.

Maxis headless verification used the actual TaskDialog/AssigneePicker and
SourcesSettingsSection/SourceMappingPanel plus TicketAssigneePill at 1280/390.
All 12 focused cases passed in one final run: named, null, retained former and
local assignees; named/null source owners. It checks canonical resting/option
labels, no added former option, changed-draft presentation, one assignment POST
with the same ticket and selected person IDs, nullable comment-audience text,
source captions, retained assigned state and one Pause POST with the same source
ID/body. Initial harness corrections waited for the picker options, used the
existing Save changes label and asserted the existing separate /assign POST.
No product change was needed for those harness corrections.

Twelve settled source/dialog screenshots were inspected. Four caption-only
captures at both widths and two phone-only mapping-caption captures completed
the nested-scroll visual evidence without repeating assignment/source actions;
all six additional screenshots were inspected. External evidence is under
admin-audit-20261014/ticket-people. These are controlled API/session/provider
fixtures, not live UOA, entitlement or server-reader proof. Attachment/comment
author attribution is outside this slice. Changed-file lint/whitespace passed;
the browser/Vite children ended and owned ports 5584/5585 had no listeners.
No DM, machine-access, historical-author, full unit or native journey was rerun.

### Combined ticket/source validation

The exact two-file test:ticket-people gate on frozen
5dfa2fd86afc3a65cb702f87bac405ecc4e7f908, tree
fb3c6f91927ed2b369a5c309616b2c276ca69ac8 identical to parent 8f80070d7,
passed 20 tests, zero skips: all 10 tasks succeeded, 9 cached, 3.767 seconds,
exit zero. The initial Admin typecheck reported only a fixture's type-only
TaskRecord import from the wrong module (10/11 tasks, 10 cached, 33.318 seconds,
exit 2). The reviewed correction imports the existing shared schema type;
it changes no emitted behavior, so the passing tests and headless evidence
were not repeated.

Final Admin typecheck froze 9c818fca4008fba13d4e2338cb8a6b2cab084ea0,
tree 801fe6689b68fd29debee3c48e54e4f18aec5446 identical to parent 49f9768c8,
including the reviewed backend and Identity's focused evidence. All 11 tasks
succeeded, 10 cached, 33.838 seconds, exit zero; Admin actually ran.
Both gates used Maxis, the normal Turbo dependency chain, serial concurrency 1,
a 5 GiB heap, TZ=UTC and the exported frontend dummy DATABASE_URL. No PostgreSQL,
live UOA or server-reader coverage is claimed by these frontend commands.
Source stayed frozen during each runner. After the final gate the worktree was
clean, owned child count and 5584/5585 listener count were zero, and all compiler
and test children plus the allocation were explicitly released. This follow-up
changes evidence only; wider N03 attribution remains open.

## N03 interactive call readers

The owning surfaces remain the app-wide IncomingCallProvider dialog and the
existing channel caller dialog/banner. Their doorways are incoming user-scoped
events, the existing internal incomingCall/acceptCall navigation intents and
the channel Call/Join controls. No additional screen or identity store is added.
The nullable contract prerequisite is Identity de80de31c / parent b164c5af7.

Bound live and replay incoming frames are reduced synchronously for ordering
and terminal tombstones, then held out of presentation and sound until the
current channel-call GET supplies an admitted caller and caption. A separate
admitted action never advances the SSE cursor again. Per-call incoming event
IDs fence superseded reads, including equal revisions; unrelated newer call
facts do not invalidate an otherwise valid admission. URL intent reads also
check that incoming generation before publishing. Account, selected-team
generation and session are checked before presentation and late callbacks.
The existing quiet-hours, focus, local event behavior and meeting actions stay
in their original paths. The nullable caller uses the shared unknown user
label. Null names no longer remove the channel Join banner; caller invite rows
use the same label and the caller caption comes from its admitted CallRecord.

Bound start/cancel ACKs retain structural success but never enter the call
query as display data. They await the existing invalidation/refetch before
caller presentation; null/refused reads clear old data. Local ACK behavior is
preserved. The persisted-query allowlist is unchanged, with an explicit
memory/legacy-hydration exclusion regression for call people.

Maxis local headless verification passed all 26 focused cases with the actual
provider, shared SSE fanout, dialogs, useChannelCall hooks and CallBanner:
named/null incoming and caller/banner at 1280/390; 403/404/503/null admission;
terminal-vs-read and same-revision superseding reads; account/team/session
changes; real Last-Event-ID replay; terminal incoming/accept URL intents and
superseding URL reads; late accept/decline session completions; focus/quiet
hours and local no-IdP behavior. The suite checks no copied event/ACK caption
or stale avatar request, no pre-admission sound/dialog, and stable meeting URI
and action IDs. HTTP/render barriers settle delayed completions before race
assertions. Ringtone evidence uses an AudioContext stub, not physical audio.
Harness corrections supplied the real event envelope/caller ID, used existing
localized text and activated fixture controls behind a modal directly.
All eight settled incoming/caller screenshots were inspected. A four-case
caller-only follow-up closes the existing dialog to expose the banner; its
four additional screenshots were inspected at both widths. The close selector
was narrowed to the existing labelled header control after the two Close
buttons made the initial screenshot-only assertion ambiguous. Evidence lives
outside the worktree under admin-audit-20261014/call-readers. Changed-file
lint/whitespace passed; browser/Vite children and 5584/5585 listeners are zero.

The focused unit gate is Admin test:call-readers (exactly call-reader-admission,
read-query-cache and shared-event-stream); the browser entry is
test:e2e:call-readers and stays outside CI. Unit/typecheck results are pending
the shared compiler allocation. Controlled API/session fixtures do not prove
live UOA, server admission or background publisher/push storage; those remain
separate work. Wider N03 remains open.

### Same-event replay verification race

Parent review identified a separate case from equal-revision/new-event-ID
replacement: reconnect can replay the identical SSE ID while its first GET is
still pending. A second refused read then left the older successful read able
to admit and ring. The actual shared-stream reconnect fixture reproduced the
dialog reopening after the second GET returned 403 and the first returned a
newer revision. Its failure screenshot is retained externally as
390-same-event-refusal-failure.png.

Scoped incoming state now increments a per-call verification attempt on every
verification, including replay of an unchanged SSE ID. Admission checks that
attempt as well as the original event/revision/scope guards; sound is enabled
only when that exact admitted object survived the reducer. SSE ordering and
tombstones are unchanged. The focused unit regression covers null/403/503
replacement results and the current attempt's valid newer GET. Only the
affected same-event reconnect browser case was rerun: it passed with no dialog
and zero oscillator starts after both reads settled. The settled screenshot
was inspected; the original failure image remains. No 26-case matrix,
unrelated journey, unit/compiler or native task was rerun for this correction.
Owned browser/Vite child and 5584/5585 listener counts returned to zero.

### URL intent versus same-event replay

Follow-up review found the equivalent race in URL intent GETs, whose old guard
captured only the incoming event ID. The controlled shared-stream fixture
first observes SSE ID 1, starts and holds an incomingCall URL GET, renews the
connection with Last-Event-ID 1 and replays the identical ID. After the newer
replay GET returns 403, the older URL GET returns revision 9. This reproduced
the reopened dialog; the inspected failure image is retained externally as
390-url-same-event-Incoming link-failure.png.

Bound URL reads now begin a verification attempt through the same scoped
reducer and per-call sequence as stream reads. The URL result must match that
attempt before either displaying a dialog or initiating acceptCall's POST.
Deep-link presentation retains the attempt for render-time checks, and late
URL accept completions check it as well. Starting a newer URL verification
also fences an earlier SSE read; successful acceptance keeps its existing
terminal-invite/open-call behavior because completion checks the attempt,
rather than interpreting that acceptance as a fresh admission failure.

The added focused unit regression covers null/403/503 replacement results,
unchanged SSE ID/cursor, pre-presentation/pre-accept eligibility and the
reverse URL-over-SSE ordering. It is authored, not yet run. Only this affected
headless race ran after the fix, in Incoming link and Accept link variants:
both passed after all three reads settled, with no dialog, zero oscillator
starts and zero mutation writes. Both settled screenshots were inspected and
the original failure image remains. The 26-case matrix, earlier passing
journeys and unit/compiler tasks were not rerun. Changed-file lint and
whitespace checks pass; owned browser/Vite children and listeners on 5584/5585
are zero. The shared compiler allocation remains pending.

### Combined call-reader validation

Both frontend gates ran on clean frozen
da212151c6f264df8478639f1cfc6adcf99e5c6e, tree
af9d283e8e96cb527d57fd22e1cdafb3e777fa08 identical to parent d5ea98ea5.
Admin test:call-readers selected exactly call-reader-admission,
read-query-cache and shared-event-stream: 41 tests passed, zero failures or
skips; all 10 Turbo tasks succeeded, 8 cached, 7.238 seconds, exit zero.
Client-core's dependency build and the focused tests actually ran. This
includes the same-event replay and URL-attempt regressions, refused/null
refresh behavior and call-cache serialization/hydration exclusion.

The subsequent serial Admin typecheck passed all 11 tasks, 9 cached,
35.257 seconds, exit zero. Client-core and Admin actually ran. Both commands
used Maxis, the normal Turbo dependency chain, concurrency 1, a 5 GiB heap,
TZ=UTC and an exported frontend dummy DATABASE_URL. No PostgreSQL, live UOA
or server-reader coverage is claimed by these frontend gates. No source
changed while either gate ran, and no earlier suite, browser matrix or native
task was repeated. Logs are preserved externally with the call-reader browser
evidence as test-call-readers.log and admin-typecheck.log.

After completion the frozen worktree remained clean, both runner sessions
exited, owned-worktree node/pnpm/Turbo child count and 5584/5585 listener count
were zero, and the compiler/test allocation was explicitly released. A
premature message incorrectly stated that the global process list was empty;
it was corrected immediately. The release audit is scoped to this worktree's
owned processes, not unrelated machine activity. The held UOA reservation
was untouched. Wider N03/background attribution work remains open.

## Clients historical assignee presentation

Prerequisite Identity 0237eff4a / parent b4dbdc515 keeps the existing nullable
assignedUserLabel contract and stable assignedUserId after admitted historical
display lookup. The owning surfaces remain the Clients Inbox row's assignee
slot and the conversation reader header's assignee picker; the existing row
link is the in-context doorway. No screen, roster source or action is added.

queueRowOwner now gives a retained human ID priority over answering/helping
agents even when its canonical label is null. Text/title uses the shared
localized unknown-user label; raw nullable names go to UserAvatar, with image
resolution suppressed immediately for null. This also removes an already
resolved picture when the same holder's admitted name becomes null. The
picker's current roster options, selected-ID checks, permission gates and
claim/assign/unassign ID/revision payloads are unchanged. A former assignee
remains displayed but is not introduced as a selectable roster entry.

ACK inspection found no identity cache insertion: existing useCommsMutation
ignores ACK display data and invalidates list/detail queries. Comms queries
remain outside the persisted-query allowlist. Neither path needs a cache-policy
change, fallback or new authority. Other Clients author/preview/roster work is
outside this slice, as is Agent Store.

The focused unit gate is Admin test:comms-assignee-people, selecting only
comms-channel-presentation.test.ts. Its authored regressions cover null-named
human priority across agent states, multilingual/local names, absent-ID stale
labels, genuine agent/help and unassigned distinctions. The authored local
headless fixture uses the actual list/detail hooks, CommsQueueRow and
CommsAssigneePicker at 1280/390 for named/null holders, a same-ID named-to-null
transition, current eligible options and stable assignment/unassignment writes;
it supplies copied ACK labels to prove they do not become presentation data.
Changed-file lint and whitespace checks pass. Unit/typecheck and Vite/browser
execution await explicit shared-resource allocation; no runtime proof is
claimed at this source checkpoint.

Before runtime allocation, harness review tightened evidence/resource handling:
every Clients assignee run creates a unique run-* directory under its existing
external evidence root, so reruns retain earlier failures. Browser startup is
inside the server's try/finally, and nested cleanup stops Vite even if browser
startup or close fails. Per-context cleanup remains in place. Source lint and
whitespace checks pass; no server, browser, unit or compiler was started for
this correction. The Admin gate signpost shares the existing related people
paragraph in AGENTS.md instead of increasing its line count.

### Clients focused gate and initial browser fixture correction

On clean frozen 9df0582e891ed91db7d0b66fc72acbe764b0643c, tree
8ec187d477a8b52721ca4068a3ffc8288a4b94cc identical to parent 6f806b397,
Admin test:comms-assignee-people ran exactly comms-channel-presentation.test.ts:
7 tests passed, zero skips/failures, 10 Turbo tasks succeeded, 9 cached,
1.693 seconds, exit zero. Serial Admin typecheck passed all 11 tasks,
10 cached, 32.988 seconds, exit zero; Admin actually ran. Both used Maxis,
normal Turbo dependencies, concurrency 1, a 5 GiB heap, TZ=UTC and an exported
frontend dummy DATABASE_URL; no PostgreSQL or live UOA coverage is claimed.
Source remained frozen throughout both gates and the subsequent browser run.

The single allocated four-case browser run stopped at its first 1280 named
case: the fixture displayed its read-failure alert instead of the assignee.
The inspected screenshot is retained under external
comms-assignee-people/run-dHjXvU/1280-named-failure.png; gate logs are preserved
under the same evidence root with the gate-9df0582e8 prefix. Own Vite health
was 200 with @vite/client before the failure. This was a fixture protocol
error: open is a list filter, while the DTO's actual state must be needs_reply
(or another declared conversation state). Only that fixture DTO value was
corrected; the request's open filter and production source are unchanged.

After the failed run, both runner/browser sessions ended and the owned-process
and gate-window ancestry audit found zero compiler/test/Vite/browser children,
zero descendants of scoped shells and zero listeners on 5584/5585. The slot
was explicitly released before source repair. No subsequent headless, unit,
typecheck or earlier suite was rerun at this correction checkpoint; browser
verification awaits a fresh explicit allocation. The held UOA reservation
and unrelated processes were untouched.

The corrected browser-only retry froze fead3cf10ec7e6b7c7a36505ec89b9ab46465414,
tree b7497689603f05718d6cc7b90ee029d6501ee426 identical to parent 27e013883.
Its unique run-b48qVR retained the 1280 named resting, same-ID canonical-null
and failure screenshots; all three were inspected. The name and portrait
retired correctly on null and the picker visibly offered Assign to me, the
eligible person and Unassigned. The run stopped before mutation because its
eligible-person selector incorrectly anchored the accessible name at the
visible label. Avatar/presence accessibility content precedes that label.
The harness now matches the eligible person's name anywhere in its accessible
name, as the established Clients presence journey does; production code is
unchanged. Both old failure directories remain preserved. Own Vite again
returned 200 with @vite/client. After runner exit, the owned command-line and
browser-window ancestry audit returned zero children, zero descendants of
scoped shells and zero 5584/5585 listeners; the slot was released before this
selector repair. No browser rerun or unit/typecheck repeat occurred at this
correction checkpoint. The original 7-test/11-task typecheck passes remain
recorded; four-case browser completion still awaits explicit reallocation.

### Clients completed browser verification

The final allocated browser-only run froze clean
26844f9b3b123984cde255ea8f79a1d593887f9f, tree
e1bd656ca97795e79027581227676f840385d281 identical to the integrated parent.
All four named/null cases passed at 1280/390, exit zero. Own Vite health was
200 with @vite/client; the documented source aliases ran the fixture without
a production bundle. All ten new screenshots in external
comms-assignee-people/run-5NsM7A were inspected: named/null resting holders and
menus at both widths, plus both same-ID named-to-null transitions. The menu
is the existing popover on desktop and bottom sheet on phone. Neither
previous failed run was overwritten or removed.

The run verified the retained human slot with an answering agent attached,
localized unknown-user captions, immediate removal of a resolved picture on
canonical null and no new avatar request for that null holder. A retained
former holder was not offered as a roster option, Unassigned was not falsely
selected, and current eligible people and Assign to me remained available.
Choosing the eligible person or Assign to me used the existing PATCH endpoint
with the selected stable ID and expectedRevision 7; a retained null-named
holder was not mistaken for a claimable unassigned conversation. Unassigned
then sent null with revision 8 and restored the genuine agent owner slot.
Copied ACK labels never appeared; the real hooks reread list/detail data.

The runner and browser/Vite children exited. The final command-line/ancestry
audit found zero owned worktree children and zero 5584/5585 listeners. Its
time-window candidates included platform MCP helpers; their commands and
parent chains were inspected, attributed to Codex connector launchers and
left untouched. No owned test/compiler/browser descendant remained, and the
browser slot was explicitly released. Only evidence changes followed.
The previously passing 7-test focused gate and 11-task Admin typecheck were
not repeated for either harness-only correction. These controlled frontend
fixtures do not establish live UOA, API/entitlement or PostgreSQL coverage.
Other Clients author/preview/roster work, Agent Store and wider N03 remain
outside this completed consumer slice.
