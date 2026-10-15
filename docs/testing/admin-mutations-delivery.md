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
itself must refuse the opt-in. No identity/profile/directory or card reads are
permitted by these inert messages. This is actual body coverage, not a full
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
