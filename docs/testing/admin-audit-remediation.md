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

The completed implementation, replay/URL race corrections, retained failure and browser evidence, and frozen gate results are fully preserved in [call-reader history](history/admin-call-readers-20261015.md). The original evidence section is unchanged in that history; wider N03 remains open.

## Clients historical assignee presentation

The completed source, frozen unit/typecheck gates, retained fixture failures and successful four-case browser evidence are fully preserved unchanged in [Clients assignee history](history/admin-clients-assignee-20261015.md). Other Clients scopes remain separate.

## Clients human message avatar presentation

The reviewed contract prerequisite a4673af5b / parent 28492d553 changes no DTO
shape: CommsMessage.authorLabel is already nullable and authorUserId remains
stable. Existing timeline grouping uses that human ID before the label; it
needs no refactor. CommsMessageGroup already uses the localized unknown-author
text for null outbound/note authors, with no roster/email/name fallback.

The initial concrete defect was its outbound avatar: it received that display
string and retained ID without suppressing image resolution. In the shared
CommsMessageGroup, explicit person authors with a
null canonical label now pass raw null to UserAvatar and avatarAvailable=false.
The existing Unknown sender meta text stays unchanged. Named and local human,
customer, provider, product-agent and note paths retain their behavior; no
grouping, action, preview or new UI is introduced. The current serializer's
explicit authorKind gives agent precedence and identifies a human from its
retained user ID, so this does not infer authorship from display text.

Mixed-page review also found that the first row in a human group could still
carry an older name while a fresh detail row for the same ID was null. The
shared pure projectCommsHumanDisplay now projects each loaded collection
before message-ID deduplication in both CommsTimeline and CommsSenderReader.
An explicit null person label suppresses named person projections for that
same retained ID, including separated groups and notes. Nonhuman and other
human IDs are untouched. It clones only the display field when needed,
preserves raw rows/query caches and all message facts, and retains no state
outside the current collection. Existing grouping, sort/dedup precedence and
actions are unchanged; the projection adds no authority or cache policy.

The home remains the existing conversation timeline and sender reader;
doorways are opening the Inbox conversation, Earlier messages and the
sender's existing conversation/history feed. Detail and cursor history use
CommsTimeline; sender entries reuse the same CommsMessageGroup in readOnly
mode. Focused authored render coverage exercises the actual group in both
modes, null human initials versus Unknown sender text, named/multilingual/local
humans and distinct customer/provider/agent/note rendering. Its exact-one-file
test:ui:comms-message-people gate is explicitly local-only; the ordinary unit
runner excludes react-dom/server files, keeping this UI test out of CI.

The authored bounded browser harness runs two widths (1280/390), with actual
useCommsConversation/useCommsEarlierMessages/useCommsSender hooks. It opens
Earlier messages through CommsTimeline, then renders the sender response with
the same readOnly CommsMessageGroup path as CommsSenderReader. This verifies
the shared renderer, not the sender composer or whole sender page. Named
human messages first resolve both relay pictures; a coordinated refetch then
loads the same detail/history/sender IDs with canonical null labels. Checks
cover Unknown sender text, bodies, message IDs, same-ID grouping across
history/detail, distinct null-human groups, no old image/new null-avatar
request and unchanged action counts. Customer/provider/agent/note examples
stay distinct, and no mutation is issued. Date/body facts share validated
fixture DTOs across reads; schema validation precedes process startup.

The exact-one-file test:comms-message-people unit gate covers the previously
missing null grouping cases, mixed named/null projection across separated
groups/notes, message-ID replacement order, nonhuman preservation and raw
facts/reference immutability. Actual group render coverage includes an older
named first row plus a current null in both regular/readOnly modes. Production
grouping code is unchanged. test:e2e:comms-message-people is explicitly local
and headless. Every browser run creates a unique external directory and
retains failures; browser launch/close and server shutdown use nested finally,
with each context closed independently. Source lint/whitespace checks pass.
No test/compiler/server/browser task has run for this source checkpoint;
combined backend/consumer review and explicit allocation precede runtime.
The completed call evidence moved to linked history with its full original
section verified unchanged.

The browser harness now explicitly pauses an earlier-history refresh while
fresh detail null settles. Before releasing that request it asserts neutral
text/no images in the actual timeline, including older separated groups and
notes. The sender equivalent loads a fresh canonical-null older page while
its existing named page remains cached, exercising the shared collection
projection before per-message readOnly rendering. Fixture counters confirm
that raw history is still named and raw sender pages contain both named/null
people at this checkpoint; it cannot pass merely by coordinating all reads.
Mixed-phase screenshots are authored in addition to named and fully refreshed
null views. Only after these assertions does the harness release history and
perform a final full refresh, checking stable existing IDs and action counts.
The bounded runtime results for this connected-boundary correction follow.

### Combined Clients message verification

All checks froze clean bdd9143ac9b95e34d28924652fda0fd5254d3978, tree
d74d5f680e553c16cce388020627ed01629dec7b identical to parent 15945c438.
The exact-one-file test:comms-message-people gate passed 4/4 pure tests, zero
skips/failures, all 10 Turbo tasks successful, 8 cached, 4.027 seconds, exit
zero. Client-core's dependency build actually ran. The separate local-only
test:ui:comms-message-people gate passed all 4 render tests, zero skips,
10 tasks successful, 9 cached, 4.009 seconds, exit zero. Serial Admin typecheck
passed all 11 tasks, 9 cached, 38.287 seconds, exit zero; client-core and Admin
actually ran. Commands used Maxis, normal Turbo dependencies, concurrency 1,
a 5 GiB heap, TZ=UTC and an exported frontend dummy DATABASE_URL. The UI
render gate was local, outside CI. No source changed while any gate ran.

The single allocated headless journey passed both 1280/390 named-to-null
transitions, exit zero. All 12 screenshots in external
comms-message-people/run-WhUDom were inspected: named, mixed-held and final
null states for the actual CommsTimeline and sender real-query/shared
readOnly-group fixture at both widths. This does not claim full sender
composer/page coverage. The mixed checkpoint proved that an earlier-history
GET was still pending and its raw cache retained 3 named human projections,
while the sender cache held 4 named and 3 canonical-null person projections.
Both rendered neutral names/avatars with no old picture or new null-avatar
request before releasing that history read. Body/message IDs, same-ID and
distinct-ID grouping, notes and nonhuman distinctions remained intact.
Existing action counts stayed stable after the final refresh; no mutation
was issued. Full retained logs use the gate-bdd9143ac prefix in that evidence
root. These controlled HTTP fixtures establish no PostgreSQL/live-UOA proof.

The in-run startup fetch confirmed Vite HTML containing @vite/client. A
separate manual health probe happened after the successful runner had already
closed Vite and was refused; it is not reported as a captured HTTP 200.
Runner/browser/Vite sessions exited and the final owned-worktree command-line
count and 5584/5585 listener count were zero. Time-window candidates included
unrelated Codex MCP helpers and later node/Turbo chains started over two
minutes after the headless run ended; these were not this run's children and
were left untouched. The owned compiler/browser slot was explicitly released
before this evidence-only update. No old assignee/call suite, native task,
production bundle or UOA work was run.

## Announcement confirmation people

Reviewed prerequisite e73b520d5 / parent 9698b4fef makes confirmation-status
displayName nullable while retaining each subject/local-user ID and receipt
facts. The owning surface and doorway remain AnnouncementConfirmationControl
inside the announcement message and its existing View confirmations button.
No extra roster enumeration, avatar, surface or status group is added.

The single production consumer's inline Person type now accepts string|null,
and its existing list renders userDisplayLabel for canonical null. The shared
localized Unknown user caption replaces blank text. IDs, group sizes, receipt
timestamps, eligible/live intersection, visibility-driven Seen, acknowledgment
and manual reminder authority/actions stay in their existing paths. Reminder
ACKs contain queued counts only; no copied person data enters the status query.

The authored exact-one-file local-only UI gate
test:ui:announcement-confirmation-people mounts the actual control and its
query, opens View confirmations, refreshes named data to null for the same
three IDs and compares unchanged DTO facts/group counts. It then checks the
same reminder POST/body and queued/pending behavior. It is a UI test excluded
from the ordinary unit/CI runner. The authored headless entry
test:e2e:announcement-confirmation-people plans four named/null cases at
1280/390, named-to-null refreshes, retained group IDs/counts, one visible Seen,
one acknowledgment and one reminder action with unchanged message ID/body.
Runs use unique external directories and nested browser/server/context
cleanup; startup status 200 plus @vite/client is captured explicitly.

Source lint/whitespace checks pass; no UI-test/compiler/server/browser task has
run for this checkpoint. Runtime allocation and combined review remain
pending. The successful Clients proof was not repeated: its completed assignee
section is preserved exactly in linked history to keep this active guide
within its size limit. Clients message proof and its archived call history
remain unchanged. No broad announcement/audit suite or UOA/Store work is added.

### Announcement UI fixture timer correction

The first allocated UI gate froze clean ed0f5a072e9943eeb42a563bb1f18fc8ac1dc8e4,
tree 8f65d49bf896a41eb4b2cdf87975724c757990ea identical to parent db09adc4d.
Its one actual-consumer test printed an assertion pass (1038.254 ms), but the
runner did not exit, so this is not a completed green gate. The original log
is retained externally as announcement-confirmation-people/gate-ed0f5a072-ui.log.
Admin typecheck and the browser journey did not start.

Source inspection of the installed TanStack implementation identified the
fixture's browser mutation GC timers: mutation observer removal schedules the
default five-minute timeout, while MutationCache.clear clears its sets without
destroying those timers. The fixture had set query gcTime to Infinity only.
It now also sets mutation gcTime to Infinity, preserving normal unmount/cache
cleanup without a blanket process force-exit or product change.

Before repair, the exact owned PNPM wrapper/task and descendant worktree
ancestry were verified and saved as gate-ed0f5a072-owned-hang.json. Only that
ephemeral test tree was stopped; the interrupted runner exited 1. Follow-up
inventory found zero recorded-tree survivors, zero owned worktree children
and zero listeners on 5584/5585. The slot was explicitly released before the
test-only correction. Unrelated processes and the held UOA reservation were
untouched. No runtime retry occurred at this correction checkpoint; source
lint/whitespace checks pass and fresh review/allocation precede a rerun.

### Completed announcement consumer verification

The corrected allocation froze clean e42b1330de5b1a6a09333c410de947314bd03013,
tree acbd8f3cdf07a90d04d38033cf784aee4f2b1f35 identical to parent d7f9fa662.
The one-case local-only actual-consumer UI gate passed with zero skips and
exited normally: all 10 Turbo tasks successful, 9 cached, 4.249 seconds,
exit zero. The mutation timer correction fixed fixture cleanup without a
forced process exit. Serial Admin typecheck passed all 11 tasks, 10 cached,
35.346 seconds, exit zero; Admin actually ran. Both used Maxis, normal Turbo
dependencies, concurrency 1, a 5 GiB heap, TZ=UTC and an exported frontend
dummy DATABASE_URL. Source stayed frozen through every check.

All four authored named/null headless cases passed at 1280/390, exit zero.
All ten screenshots in external announcement-confirmation-people/run-fekTUk
were inspected: status, named-to-null refresh and reminded/acknowledged states.
The existing View confirmations doorway rendered three honest groups with
the same stable subject IDs and counts. Null names used Unknown user while
reminder markers remained. Each case issued one visibility-driven Seen, one
acknowledgment and one manual reminder POST to the same message ID with the
same empty bodies. Queued feedback, pending-reminder button removal and the
disabled acknowledged control remained intact. The run's health.json records
HTTP 200 and @vite/client startup verification. Controlled API fixtures are
not PostgreSQL or live UOA/eligibility proof.

Logs use the gate-e42b1330d prefix under that external evidence root. The
original interrupted ed0 timer-hang log and owned-tree diagnostic remain
preserved. No old Clients/call suite, broad announcement/audit suite, native
task or UOA work was repeated. After normal runner/browser/Vite exit, the
scoped command-line, gate-window and ancestry audit reported zero owned
children, zero scoped-shell descendants and zero listeners on 5584/5585.
The compiler/browser slot was explicitly released before this evidence-only
commit; unrelated processes and the held UOA reservation were untouched.

### Invitation display and refetch-error admission follow-up

The invitation home remains the existing Alerts bell and `/alerts`, sharing
AlertRow and the existing acceptance hook. Nullable canonical team/organisation
labels use the existing localized team noun or generic invitation caption;
null inviter uses the existing anonymous branch. Stable invitation,
organisation and team IDs, expiry, mark-read and acceptance navigation remain
unchanged. The acceptance hook accepts its actual three-ID target instead of
requiring presentation fields from the switcher's pending-invitation DTO.
Named switcher labels retain their existing output.

The bell previously rendered retained successful query data after a later
403/503. It now uses the same QueryState error/retry branch as `/alerts`, so
cached invitation people and Accept are hidden until a successful read.
Announcement status had the same distinct gap: its error sentence appeared
beside cached groups and reminder actions. Its status body now also uses
QueryState. Neither change deletes cached facts, rewrites metadata or changes
authorization, cache policy, invitation membership or the separate own
announcement Seen/acknowledgment path.

Authored focused gates: `test:invitation-people` covers alert exclusion from
durable read-cache serialization/hydration, current canonical-null retention
and rejection of a late prior-recipient API response. Local-only
`test:ui:invitation-people` covers the actual row's named/null captions and
metadata/Accept preservation. `test:e2e:invitation-people` uses the real bell,
query and acceptance navigation at 1280/390, with named/null and targeted
403/503→Retry recovery cases. Session switching is recorded by the fixture;
it does not contact a real IdP. Acceptance bodies and destination IDs, one
mark-read and absence of unintended writes are asserted.

The existing local-only `test:ui:announcement-confirmation-people` has a
separate refusal case checking cached raw facts, hidden groups/reminders and
Retry recovery. Run the existing headless command with
`ANNOUNCEMENT_REFUSAL_ONLY=1` for only the two targeted 1280/390 refusal cases;
each also checks own acknowledgment remains available and subsequent actions
keep the same message ID and bodies. Do not repeat the completed four-case
named/null matrix above for this follow-up. Its prior evidence remains valid;
the newly identified refetch-error gap is open pending these focused checks.

Changed-source ESLint and whitespace checks pass. No invitation unit/UI gate,
new announcement refusal gate, typecheck or browser run has executed at this
source checkpoint. Combined source review and explicit runtime allocation
must precede those checks. All UI gates remain local-only; no broad suites,
native builds, background UOA work or production actions are included.

### Invitation navigation fixture correction

On frozen e43cbb15c (tree abfb76e61c000f2f7b68313b932ab3ddf8035e0d),
invitation unit 2/2, invitation UI 5/5, announcement UI 2/2 and Admin
typecheck 11/11 passed, zero skips. Turbo times were 3.77/2.68/4.497/34.961s;
cached task counts were 8/9/9/9 respectively. All exited zero on Maxis with
the allocated concurrency/heap/env discipline. The first 1280 named browser
case reached null refresh, mark-read, acceptance and `/channels`, then failed
the unexpected-request assertion: the fixture omitted GET `/api/hosts/address`.
All three screenshots in invitation-people/run-uglntZ were inspected; its
health.json records 200 and @vite/client. Logs use gate-e43cbb15c prefixes.
The failed run remains evidence, not a completed browser gate. Announcement
headless did not start. Fresh scoped descendants/listeners were all zero and
the slot was explicitly released before repair (gate-e43cbb15c-release.json).
The fixture now returns the actual `{ url: null }` no-team-address contract
and asserts that navigation reads the accepted team ID exactly once. This
removes reliance on the production helper swallowing the prior fixture 404;
it changes no product code. Review/fresh allocation precede a browser retry.
