# Admin mutation, image and announcement delivery

This independent batch starts at reviewed main
7e97acb58148869db62f5602a33d3acbeabf96ba. It extracts only N-27, N-28, N-32,
N-33, N-35 and N-36 from reviewed integration
cb0ef99402cc647dbbbcc333fdbe27bd38f3a669. Historical broad Admin passes belong
to their original frozen trees; this assembled main-based batch is unrun.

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

No unit/UI/typecheck/browser/server/build/install/database operation has run on
this assembled tree. Source/light verification and dependency review precede
parent review, exact freeze and a fresh sole runtime allocation. No old full
suite, Skills, Documents, Clients, native, UOA or provider acceptance is claimed.

Scoped ESLint passed for all changed TypeScript/test/fixture files. Node syntax
checking and git whitespace checks passed. Source discovery covered 2923 test
files across 41 packages; Admin layering checked 2267 files with seven existing
allowlisted edges. These checks execute no regression tests or compiler. The
only production change beyond the reviewed donor code is clarification of the
patch queue's existing rollback callback documentation.
