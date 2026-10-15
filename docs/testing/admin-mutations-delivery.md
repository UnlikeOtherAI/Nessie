# Admin mutation, image and announcement delivery

This independent batch starts at reviewed main
7e97acb58148869db62f5602a33d3acbeabf96ba. It extracts only N-27, N-28, N-32,
N-33, N-35 and N-36 from reviewed integration
cb0ef99402cc647dbbbcc333fdbe27bd38f3a669. Historical broad Admin passes belong
to their original frozen trees. The source assembly was initially unrun;
its subsequent focused results and retained failure are recorded below.

## Existing homes and behavior

- N-27: Project Settings → General owns project visibility and name editing.
  Untouched fields follow refreshed project data; editing a name after a
  protected refresh sends only the name. The existing project update facade
  installs the acknowledged row before invalidating its reads.
- N-28: Existing channel messages, agent cards and streamed prose share
  MessageMarkdown. External images default to inert placeholders; authenticated
  attachment images resolve through the existing authorized blob path. A
  reviewed image inventory retains its explicit renderer. ChannelMessageBody
  opts in only for role=user with a nonempty userId, matching author.id and no
  agentId. Absent/mismatched author IDs and agent messages remain denied.
  This uses the existing structural author contract; no directory/profile
  reader, endpoint, grant or held identity projection is introduced.
- N-32: Project Settings → Boards keeps binding buttons responsive while a
  prior update is pending. The shared patch queue combines the latest bindings;
  the board mutation lane serializes writes and installs the acknowledged
  column before refetching. Failure returns bindings to the last confirmation.
- N-33: The existing usePatchQueue reports every field from the failed request
  and discarded queued patches, so callers can roll back all optimistic fields.
  A later deliberate retry can enter the released lane.
- N-35: Announcements keep their existing Play doorway and privacy-preserving
  YouTube embed. The shipped CSP adds exactly frame-src self, blob and
  https://www.youtube-nocookie.com; other frame origins remain refused.
- N-36: Existing newsletter saved fields serialize campaign patches. Returning
  to the original value while an earlier write is pending sends a corrective
  write; stale completions do not replace newer edits or selection errors.

No new UI is added. All twelve initially named paths are scoped to these fixes;
ChannelMessageBody is the necessary additional direct N-28 consumer seam.
useContentMutation and content-mutation-identity are already identical to main
and are unchanged. N-59 is not copied or separately retested. API/schema
producers already support the same project/board/campaign patch contracts;
there is no backend dependency or migration in this batch.

## Focused verification after parent freeze and allocation

Normal Turbo prerequisites remain intact, with concurrency 1, max 5120 MiB,
TZ=UTC and an explicitly exported frontend dummy DATABASE_URL. Proposed gates:

1. `pnpm exec turbo run test:admin-mutations --filter=@nessie/admin --concurrency=1`
   selects the one discarded-patch unit case and seven entry/CSP cases.
2. Local-only `pnpm exec turbo run test:ui:admin-mutations --filter=@nessie/admin --concurrency=1`
   selects six existing Markdown renderer cases. The ordinary Admin test
   command continues to exclude component rendering; UI tests stay outside CI.
3. Normal `pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`
   verifies changed component and facade types against the existing schemas.
4. Headless `pnpm --filter @nessie/admin test:e2e:admin-mutations`, using the
   allocated fixed API/admin pair, runs only these six scopes at 1280/390.

The focused mutations runner/HTML/fixture extract the real-component HTTP and
assertion blocks from the historical audit journey. They do not replace the
current Documents or identity bootstrap/runners, change their defaults, or
import held people/history contracts. Existing form assertions retain the
exact project patch, combined A/B board binding, serialized newsletter undo
and three-switch rollback. The image case retains zero beacon requests plus
human opt-in, authenticated attachment and reviewed-image rendering. The fixture
also renders the actual ChannelMessageBody with typed messages, inert metadata,
zero attachments and existing providers. Its confirmed human preview must load;
missing/mismatched author, assistant and agent-attributed user messages must
render blocked placeholders and issue no foreign image request. The assistant
case deliberately retains a conflicting human author projection, so the role
itself must refuse the opt-in. The existing task-list component reads projects
even with absent list metadata; exactly that read and the authenticated image
read are permitted, with no identity/profile/directory, attachment-list or
additional API reads. This is actual body coverage, not a full
channel-page browser claim. The six-scope run and expected 14 screenshots are
unchanged; caller assertions extend the existing image checkpoint at both widths.

Announcement cases apply the exact nginx policy to the actual NewsContent Play
flow and retain the foreign-frame negative test. Only the Vite development
inline preamble moves to a same-origin module; the policy is not relaxed.
The existing one-read acknowledgment assertion remains an incidental flow
invariant, not a repeat of the separate N-59 gate. Controlled iframe content
proves embed rendering rather than live third-party media playback.

Each run gets a unique external directory under
`~/.nessie/testing/admin-mutations-delivery-20261015` (ADMIN_AUDIT_EVIDENCE_DIR
can choose the external parent). HTTP 200 and @vite/client are checked in-run;
failures and screenshots remain intact. Browser contexts and HTTP/Vite servers
close on exit. Inspect every produced PNG and audit all owned descendants,
wrappers, PID creation times, gate-window candidates and fixed listeners before
recording runtime release and editing evidence. Stop at the first failure.

At the initial source-only checkpoint, no unit/UI/typecheck/browser/server/build/
install/database operation had run. Source/light verification and dependency
review preceded parent review, exact freeze and the sole runtime allocation. No old full
suite, Skills, Documents, Clients, native, UOA or provider acceptance is claimed.

Scoped ESLint passed for all changed TypeScript/test/fixture files. Node syntax
checking and git whitespace checks passed. Source discovery covered 2923 test
files across 41 packages; Admin layering checked 2267 files with seven existing
allowlisted edges. These checks execute no regression tests or compiler. The
only production change beyond the reviewed donor code is clarification of the
patch queue's existing rollback callback documentation.

## First assembled verification and exact-image locator correction

Normal serial Turbo verification on frozen
7fcdbe8e899d0df325a975b2500d2d5d52208d54 (tree
00e28bff913cd5abb9b17321cbd7c9ae6da93bfb) passed on Maxis:

| Gate | Actual result | Turbo tasks/cache | Time |
| --- | --- | --- | --- |
| Unit | 8 passed, zero failed/skipped/cancelled | 10/10, 0 cached | 44.357 s; tests 421.8847 ms |
| Local renderer | 6 passed, zero failed/skipped/cancelled | 10/10, 9 cached | 7.146 s; tests 6533.1709 ms |
| Admin typecheck | Passed | 11/11, 0 cached | 1m13.15s |

Normal dependency builds actually ran. Commands used concurrency 1, max
5120 MiB, TZ=UTC and the explicit frontend dummy DATABASE_URL. No database,
generation, install or cache workaround occurred.

The headless journey then exited 1 after all four 1280 form scopes passed:
protected project name-only patch, combined board bindings, serialized
newsletter edit/undo and discarded optimistic rollback. Its first Markdown
checkpoint stopped at the original `getByRole('img', { name: 'human' })`
lookup: the newly added actual channel image's alt text also includes human,
so Playwright correctly refused the ambiguous two-image match. The existing
attachment lookup had completed. The actual caller admission assertions,
foreign-image request assertion, API-read assertion and Markdown checkpoint
completion were below that failing lookup and were not reached. Neither CSP
case nor any 390 case ran. No complete browser pass is claimed.

The inspected failure PNG shows the confirmed channel preview and blocked
missing/mismatched-author, assistant and agent placeholders, along with the
existing image examples. That observation does not substitute for the
unreached assertions. The bounded harness correction adds exact:true only to
the original human and reviewed image locators. The actual channel locator was
already exact. No timeout, assertion, fixture behavior or product source changes.

The run's HTTP 200/@vite/client health JSON, four form PNGs and failure PNG
remain at `C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/run-PtN4cL/`.
Raw logs and release inventories remain in its external parent directory:

| Artifact | SHA256 |
| --- | --- |
| gate-7fcdbe8e8-unit.log | C4356A5A5E918940274034538B659CC25210E74E560B5FB09FDCCB54D0436225 |
| gate-7fcdbe8e8-ui.log | E852DB17038EBB63E7C6AD5EB6F3EF0FB487655DAADBCBC3370CEF9521FA0F1A |
| gate-7fcdbe8e8-typecheck.log | 50CAD5034C869C3F8C4A3127DF8BFE587C628C56980415226C1E4022E23A86DD |
| gate-7fcdbe8e8-browser.log | F87C19E19C676D6BF5F4D9CFB14E3F145187E7669765C4F3EEB21C7897B7EA6F |
| gate-7fcdbe8e8-release.json | 5D3ABA48B783817E1676B890D0361C7361D4126608193A98F3CAE5F0F5BEE4E4 |
| gate-7fcdbe8e8-release-followup.json | 24A721BF593130986BA4D6F0D6A74060DF2404D8910036F4358740707678116A |

The full manifest is
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/gate-7fcdbe8e8-manifest.json`,
SHA256 E8BBA98F76F04CC27AFE395773230BABD9BCF3034AA88E9E2911494107069EEE.
It preserves every raw evidence file's hash and size, including the observed
compiler/wrapper PID/creation-time inventory. No artifact was overwritten.

All-child release at 20:32:26Z found zero owned roots/recursive descendants,
zero 5584/5585 listeners and none of the six observed compiler/wrapper PIDs.
Two gate-window PowerShell candidates, 40564/57432, had null command lines;
the read-only followup confirmed both gone. Their parent 61636 was the
unrelated check_mk_agent.exe created on October 14 and remained untouched.
Runtime was released before this source/evidence correction. Passing
unit/UI/typecheck gates are retained without repeats. Only the failed focused
headless journey needs a new parent freeze and separately allocated runtime.

## Second browser attempt and existing projects-read contract

The browser-only attempt on frozen
182f0c002dd60d6ea19fbb5e2eba6ac4eaec5973 (tree
c94f699daea50d37a246f6728608eab562fabfad) exited 1 at the strict API-read
assertion. The four 1280 form scopes passed again. Unlike the first attempt,
the exact image lookups completed, the confirmed actual channel preview
finished loading, all four negative caller cases rendered blocked placeholders
with zero images, and the foreign beacon-request array was empty. Those
assertions preceded this failure. The actual requests were one /api/projects
and one /api/attachments/10000000-0000-4000-8000-000000000002; the harness
incorrectly expected the attachment read alone. Neither CSP case nor any
390 case ran, and no complete browser pass is claimed.

Source review traced the extra read to unchanged TaskListPresentation:
useProjects() executes before its absent-list return. ChannelMessageBody
unconditionally mounts that existing component. The controlled fixture already
serves the project response, so no endpoint, response, provider or product
change is needed. The bounded correction compares sorted copies of the actual
and expected request arrays, requiring exactly one existing projects read and
one authenticated image read regardless of arrival order. Duplicate or other
API reads still fail. Every caller/placeholder/beacon assertion is retained.

All five produced PNGs were inspected. Four form captures and the failure PNG,
plus HTTP 200/@vite/client health JSON, remain in
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/run-nlak9Z/`.
The first run-PtN4cL and all its artifacts remain intact. The second raw files
are in the same external parent directory:

| Artifact | SHA256 |
| --- | --- |
| gate-182f0c002-browser.log | 8664F2078C7DC67A1E656E31C59D7409F2E07DFD27C64E37F6F9C7D39B570809 |
| gate-182f0c002-release.json | 025462F6F9C8F91A4A0A652F61E51DBBB2E4A24466E216056C414BF2DFAECE68 |
| gate-182f0c002-release-followup.json | 788895B57A3FA1CA539B8BF2900628E22853B28B6BFEC137816012309EF835C5 |

Manifest:
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/gate-182f0c002-manifest.json`,
SHA256 A7AC115DA92F1044B9D7A2308EA383A280F573130FBAADAC9752005BC4EB0EE5,
preserves all nine artifact lengths and hashes. The all-child release at
20:36:47Z found zero owned roots/recursive descendants and zero 5584/5585
listeners. Gate-window PowerShell 46832 and node 67472 had null command lines;
the 20:36:58Z followup confirmed both and parent 27656 gone. Nothing was
killed, and no unrelated process, tunnel, database or UOA state changed.
Runtime was released before this two-path source-only correction. Passing
unit/UI/typecheck/build proof was not repeated; the failed focused browser
journey awaits a new parent freeze and separately allocated runtime.

## Third browser attempt and news fixture admission

The browser-only attempt on frozen
17276f5d8f61eff91b008977538f2446f2fbc5a3 (tree
4c574ab14269e42d32865525ede26b6aafc242f0) exited 1 waiting 30000 ms for
Play Announcement video. Its actual NewsContent body remained Loading news.
All four 1280 form scopes, the complete image/caller/network assertions and
the raw shipped-CSP provider-frame/foreign-frame test had passed. The actual
Play/embed and one-read acknowledgment assertions were not reached, and no
390 scope ran. Seven produced PNGs, including the loading failure, were all
inspected; no complete browser pass is claimed.

Source review found useNews enabled only when useAuthSession.me.user.id is
present; useMarkNewsRead and useSetNewsMuted use the same user-scoped query
key. The extracted fixture had retained token/sessionState but omitted the
original controlled me facts. The correction supplies a typed MeResponse:
user ID, fixture email/display name, owner role, false superAdmin and empty
preferences; organisation/project/team IDs and bootstrapMode=false; fixed
session ID/issued/expiry; local provider identity/autoRedirectToSso=false; and
empty memberships. All IDs match the existing activated content context.
These are controlled local fixture facts, not production authority, a new
profile reader or a copied broad authentication bootstrap.

The remaining news producer/consumer shapes were inspected: GET /api/news
already supplies articles, unreadCount and notificationsMuted with all fields
read by NewsContent. The poster is the existing controlled same-origin image;
the authorized iframe remains a controlled provider response under exact CSP.
POST /api/news/read sends throughVersion and the real server returns readThrough.
The fixture now asserts POST and exactly throughVersion=1 and returns
readThrough=1, preserving its existing exactly-one-read counter assertion.
Notification preferences are not changed by this journey; no preference-write
or live-provider acceptance is claimed. No production hook, guard, timeout,
CSP policy or unrelated fixture response changes.

The raw third run remains at
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/run-aC5mvp/`,
with HTTP 200/@vite/client health and all seven PNGs. The two earlier failed
runs remain intact. Raw evidence in the same external parent directory:

| Artifact | SHA256 |
| --- | --- |
| gate-17276f5d8-browser.log | E2DEB6AA6863909D6714791F5FA3B1D9208CA5121B546E06FDBA1FD3A76F5059 |
| gate-17276f5d8-observed-processes.json | 3EA28FC128232E469B418554B685D42DB3FBDB6AF85179BA0ACA88FC9CB1B7A9 |
| gate-17276f5d8-release.json | CF2994808523BC3AA2F064823102818FD90E1560462C0C678B12D72AEE751BC0 |
| gate-17276f5d8-release-followup.json | 80FE7EDDADA8E91623E8225D09735E3928B3A10FBCD46FA718707F753EB2E791 |

Manifest:
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/gate-17276f5d8-manifest.json`,
SHA256 FFFFDD2D16205A3B335A1191952FA4D582327EF4EF76C3E6273146A2C5444C23,
preserves all twelve artifact lengths and hashes. Release at 20:40:37Z found
zero owned command-line roots/recursive descendants, zero fixed listeners and
all observed node/conhost/esbuild/parent PIDs gone. The initial gate-window
inventory retained conhost 61932 (parent 20524), PowerShell 57484 and its
conhost 61404/node 69332 (parent 48520); the 20:40:49Z followup confirmed all
six gone. No process was killed or unrelated tunnel/database/UOA state touched.
Runtime was released before this three-path fixture/guide-only correction.
Source/light checks precede parent review and a fresh browser-only allocation;
passing unit/UI/typecheck/build proof remains retained without repeats.

## Completed frozen browser verification

The normal focused headless journey passed, exit 0, on Maxis at frozen
f2177f7c5529c01f2821ed7190bd3b53bcbc76a4, tree
d7b9c4affe58e6f82434d1b438396642d6446160. All six scopes completed at both
1280 and 390 pixels. The existing dependencies, fixed API/admin ports
5584/5585, TZ=UTC and max 5120 MiB heap were used. No unit, renderer, typecheck
or dependency-build gate was repeated for the fixture-only corrections; the
recorded 8-unit/6-renderer/11-task typecheck passes remain unchanged.

At each width the journey asserted the exact name-only project patch after a
protected refresh, combined A/B board bindings, serialized pending newsletter
edit followed by its original value, and rollback of all three optimistic
fields. The actual ChannelMessageBody confirmed-human preview finished loading;
missing/mismatched author, assistant and agent-attributed user messages showed
blocked placeholders with zero images. Agent-card, unknown and streamed prose
issued no beacon request. The explicit human preview, authenticated attachment
and reviewed inventory still rendered. The exact request multiset contained
one existing projects read and one authenticated attachment read, with no other
API reads.

The shipped CSP admitted the controlled youtube-nocookie frame and refused
the foreign frame. The actual NewsContent Play flow also loaded that controlled
iframe under the unchanged policy. Exactly one POST throughVersion=1 received
the readThrough=1 fixture receipt per width. Page-error assertions passed.
Expected development HMR connection refusals remain in the redacted console
log because the production CSP was enforced; the policy was not widened.
This proves controlled embed rendering, not live media/provider/UOA behavior.

All 14 produced PNGs were individually inspected, including phone form controls,
caller placeholders and the actual announcement embed. HTTP 200 and @vite/client
were captured in-run. The complete run is preserved at
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/run-kQpgoR/`.
Raw log creation/last-write timestamps span 20:45:14.900–20:45:36.490Z
(21.5895674 seconds of log capture, not per-case timing).

| Artifact | SHA256 |
| --- | --- |
| gate-f2177f7c5-browser.log | 08A4F59DA369C84C2944D4C9C292E5D26C95D627AEC64223EC9F178F113EF9B9 |
| gate-f2177f7c5-release.json | E3FD4BE33BC3CBD675942382778DCC64EDF9E43B05E6B0524882AB0DAA1313CE |
| gate-f2177f7c5-release-followup.json | DCFD04F518B30CDDFEBE0CBC34DF0A115343BF0E1B71016BE363A56A80335D97 |

Full manifest:
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/gate-f2177f7c5-manifest.json`,
SHA256 189EEBE652FBD70622E366E7C4005F20C39912498B50569FC4A222E7F30798BE.
It hashes all eighteen raw artifacts: fourteen PNGs, health JSON, stdout/stderr
and both release inventories. All three failed runs, raw logs, manifests and
release evidence recorded above remain intact.

The all-child release at 20:46:00Z checked owned command-line roots and recursive
descendants, compiler/browser/server/wrapper gate-window candidates with
PID/parent/creation-time fields, and fixed listeners. Owned processes and both
listeners were empty. A short-lived conhost 9916 (parent 11612) remained in the
initial gate-window inventory; the 20:46:09Z followup confirmed both gone.
No process was killed, and unrelated processes, tunnels, database and UOA state
were untouched. Runtime was explicitly released and every PNG inspected before
this documentation-only checkpoint. No further runtime or manual CI action ran.

## CI runner line-length correction

PR 1350's CI run 38804403900 failed Lint (116661792208), Build
(116661792363) and the Admin production image (116661792103) on the same
two max-len violations in mutations.mjs. The combined CSP-context/page
declaration was 129 characters and the announcement-context/page declaration
was 156 characters. Earlier scoped ESLint covered changed TypeScript/fixture
files but missed this JavaScript runner. This was a lint prerequisite failure,
not a browser or product failure.

The correction splits only those two declarations onto separate lines,
preserving their tokens, semicolons and behavior. Targeted ESLint now includes
the actual .mjs runner, alongside node --check and git diff --check. Existing
f217 browser evidence and the evidence-only dcb0136ae checkpoint are retained;
no browser/unit/UI/typecheck/build gate is repeated for this whitespace change.
All runtime remains released; the parent owns the PR update and automatic CI.

The complete failed CI logs remain in the parent integration worktree:

| Artifact | Bytes | SHA256 |
| --- | --- | --- |
| .codex-admin-ci-38804403900-lint.raw.log | 107322 | D818A4616D54C48FC6D1E3B1702B007E2D812093779E7628DBF048F6C4BE113B |
| .codex-admin-ci-38804403900-build.raw.log | 107279 | 6F03C0E0C6865514955A58697EC71EDE40B59B4225790EB782C14D3A825DC717 |
| .codex-admin-ci-38804403900-admin-image.raw.log | 101243 | 63035DB7FA83AB3A4D2413E23073A69933A33EB0966D48FCC876E9DB21038E94 |

## CI fixture identity-type correction

CI run 38805436008 on a244e5b4e1b53b3f0b6b523bc68621d374fb1637 failed
Type Check (116664943420) on the controlled fixture's MeResponse declaration.
The user/organisation/project/team IDs were plain strings rather than the
schema's branded ID types, and providerType=local was outside the allowed
response enum. The complete failed log remains in the parent integration
worktree as .codex-admin-ci-38805436008-typecheck.raw.log (106914 bytes),
SHA256 B05115618808B1FD087A7B4FC6080A6C050CEBD8B5068150776800B379BC87FA.

The fixture now constructs those four IDs through the existing exported
parseUserId, parseOrganizationId, parseProjectId and parseTeamId schema parsers.
Each parser validates the same unchanged literal UUID. The MeResponse type
annotation is retained without a new cast. The actual local auth contract is
providerId=local and providerType=local-bootstrap, matching the server's default
local provider type and existing local auth fixtures. Only providerType changes;
the controlled user, roles, context, session and token facts remain the same.
NewsContent's hooks consume the same user ID and token; the content context
keeps the same organisation/project/team UUID values. No production identity
authority, hook or guard changes.

Scoped fixture ESLint and git diff --check pass. This source-only correction
does not claim a new compiler pass. The minimal required follow-up is normal
`pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`, with the
existing dependency chain, max 5120 MiB, TZ=UTC and explicit frontend dummy
DATABASE_URL, after parent review/freeze and a new allocation. Prior browser,
unit and renderer evidence remains preserved without repeats. No runtime,
install, database, provider or manual CI action was performed for this checkpoint.

## Verified fixture type correction

The normal Admin typecheck passed on frozen
9ea65af8594b1a9b093ce097c9dd4bf9234466a9 (tree
59d024c143146d0c768925be00804824ca053067): exit 0, 11/11 tasks successful,
10 dependency cache hits, 34.562 seconds. Admin's compiler actually ran
(cache miss ba3cd19c792537b8). The command was
`pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`, on Maxis
with normal prerequisites/cache, max 5120 MiB, TZ=UTC and the explicit frontend
dummy DATABASE_URL. No separate build, install, generation, database operation,
browser, unit or renderer gate ran. Existing browser/unit/UI evidence and both
CI failures remain preserved.

Raw evidence under
`C:/Users/ondre/.nessie/testing/admin-mutations-delivery-20261015/`:

| Artifact | SHA256 |
| --- | --- |
| gate-9ea65af85-typecheck.log | FF09839110A6D110862451D8A1817851C3DC97B01FAE4A5D0337CF700E79BD02 |
| gate-9ea65af85-observed-processes.json | 6BD078AF34EA4D3EDA9788494B1A558B91DF68BE2B08F4F5C52A00CD43BC517D |
| gate-9ea65af85-release.json | BC0172C3489737801D4C3959BF7740F85343722AFC90DF96A09E958FFD9E3242 |
| gate-9ea65af85-release-followup.json | 507A7B2C1AC0F01C4F44EC6275D636E4E1FCC14A7DCC9ADA8A0511E02EDC7113 |

The full gate-9ea65af85-manifest.json hashes all four raw files and lengths;
its SHA256 is EED08D8F56A040386579A589B2E3B7F73902E34BD664164A8CF2F90382DEBF80.
Release at 21:01:04Z confirmed all observed compiler/wrapper PIDs
61084/42600/63080/34980/24204/65780 and parent 63836 gone, with zero owned
command-line roots/recursive descendants and zero 5584/5585 listeners.
The gate-window audit retained conhost 20236 (parent 49216), PowerShell 34316
and its conhost 56064/node 64028 (parent 67620); the 21:01:14Z followup
confirmed all six gone. PID creation times remain in the raw inventories.
Nothing was killed or cleaned; unrelated processes, tunnels and UOA state were
untouched. This evidence-only guide update followed explicit runtime release.

## Merged and production-confirmed

PR1350 merged at21:10:17Z as ec1ddd69b9f58d3fa2496fd1841cf6bc2e17b73a after
all twelve required checks passed on exact9ea65af85/tree59d024c14. Delivery
CI38806356037 and Desktop38806355926 succeeded, including actual delivery
aggregate Test116669341310. The accepted local proof above retains its precise
source and coverage limits.

MainCI38807802183 succeeded. AutomaticDeploy38809190722 then completed
successfully on exactec1: actual admin/app/web Publish verified CI image steps
and jobs116677929737/116677929833/116677929898 succeeded, followed by
Hetzner116679629139 Deploy prebuilt images at21:29:26Z. Parent fetched exact
origin/main ec1 and verified ancestry. This is actual production delivery.
InitialDeploy38807802119 remains preserved: its gate116673083554 succeeded but
actual Publish116673213359 and Hetzner116673213512 skipped. No manual dispatch,
rerun, cancellation or runtime repetition was used. Whole audit findings remain
open until their individual acceptance gaps are resolved.
