# Team-isolated client content

The existing team selector remains the only team-switch doorway. No additional
surface is introduced. Auth applies the freshly admitted API origin, human,
organization, real team, original session ID and server scope generation to
`team-content-context` before rendering product
content. Retirement aborts the previous generation synchronously. A return to A
creates a new generation even though A's durable storage key is unchanged.
The same human in the same team also retires the generation when that original
session or its scope generation changes. An ordinary bearer renewal with the
same original tuple retains the generation. The client reads presentation
metadata from the bearer and checks it against `/me`; this grants no API or
database authority. Missing, malformed or mismatched tuples cannot be adopted.

The authenticated shell and standalone document window mount one
`TeamQueryProvider` per generation. Each has its own QueryClient: a late optimistic
rollback or invalidation retains A's client and cannot touch B's cache. The auth
session coordinator remains outside this provider so switches and refreshes stay
serialized. Public identity-provider discovery uses the auth API directly.
Persisted read snapshots include the original session and scope generation so
permission changes cannot rehydrate an older session's reads. Draft and outbox
storage retains its stable API/human/organization/team key.

Content requests check their captured generation before dispatch and after success
or failure. SSE, activity sockets, thread thinking, spreadsheet presence/streams,
blob previews and downloads carry that same lifetime. Available transports abort
on retirement; other responses are discarded. Blob keys include the content
identity, and retired fetches cannot refill a cleared blob cache.

Drafts, workflow buffers, recents, OAuth connection markers, read snapshots,
voice installation references, usage and transcript outboxes, chat tool choices
and browser-share dismissals use namespaced keys. Unowned legacy keys remain
untouched and are not automatically imported. A voice controller's teardown
stores only into its captured origin context. Outbox drains stop when that
context retires. Returning to A can restore A's draft; B never reads it. Session
debug export enumerates only the current team's namespaced content storage.
Reconnect cursors also include the original session ID and scope generation;
replacement sessions start cold even when the human and team are unchanged.

Browser and Tauri OS notifications use generic text. Notification clicks retain
their originating generation; retired or legacy unscoped desktop pending paths
are refused. A permission request that finishes after retirement cannot show its
notification. Browser title and delayed accessibility announcements are retired
with the same content context. Deferred redirects also retain their original
generation, even when the URL has not changed. Generic native tab selection,
creation and hardware Back carry the same source generation; an unavailable
scoped navigation bridge has no direct-location fallback.

The native screen-bar contract carries `contentGeneration`, with source and sink
guards and retirement of cached descriptors. Native voice snapshots retain their
provisioning generation. The [native shell standard](../../navigation/native-shell.md)
describes the coordinated client rollout. This generation is not a database scope
proof and is not the authoritative server-issued installation selection generation.

## Verification boundary

Durable source tests cover A–B–A delayed result/error rejection, scope-key
separation, preserved A voice transcripts without B replay, late optimistic
rollback/invalidation, and native descriptor/transition replay. Existing admin,
mobile and screen-bar suites and type/lint checks are run through Turbo where
applicable. These source checks do not establish real API, PostgreSQL RLS,
rendered browser flows, push delivery, or installed native-device behavior.

Integration still must supply and verify authoritative owning organization/team
and installation selection-generation push contracts, generic OS payloads,
callback/asset server authorization, and real API + PostgreSQL scenarios.
The controlled headless browser flows below prove presentation retirement;
actual native builds and the production server cutover remain separate.

Source verification on the client tranche based on `62b09d0432c68c2235a7dba13ca5adee7faf7d17`:

- Turbo admin tests: 2,965 passed, zero skipped.
- Turbo mobile tests: 201 passed, zero skipped.
- Turbo screen-bar tests: 4 passed, zero skipped.
- Turbo admin/mobile typecheck passed with concurrency one.
- Changed TypeScript/JavaScript ESLint and `git diff --check` passed.
- Strict SwiftLint passed for `VoiceCallController.swift`.

These are source-only runs without a database URL: no database-backed suite was
invoked. SwiftLint is not an iOS compile or installed-device verification.

Designer streaming tool callbacks, browser-canvas frames and input, PDF rendering,
and attachment downloads also check their originating content lifetime. Retiring
a team aborts active Designer and canvas transports before callbacks can apply.

All admin mutation hooks now use the content-aware mutation adapter. It fences
hook-level and per-call success/error/settled callbacks and refuses stale mutation
initiation; absent error handlers remain absent so default error reporting keeps
working. Toast producers and redirects also retain their source context. The
adapter observes selection changes for UOA directory controls outside the keyed
product subtree; product observers themselves are remounted per generation.
The audited asynchronous mutation callbacks only invalidate their captured query
client, so they cannot mutate the replacement cache after awaiting invalidation.

The original-session presentation checkpoint passes 2,985 admin tests with
zero skips, 23 Turbo build/type/test tasks and all seven locale checks. Its
invalid-bearer or `/me` mismatch refusal uses the existing translated sign-in
message and occurs before retiring the still-current session. Headless desktop
and phone flows use the real picker, provider restore and refresh coordinator
with controlled HTTP responses: A–B–A preserves each draft, drops a held old
response, then same-team SID and scope-generation replacement each drops its
own held response and preserves the current team's draft. Ten screenshots
were preserved outside the worktree and visually inspected. These are browser
presentation proofs, not a live API, RLS or installed-native-device claim.
The new client requires the backend's original SID/generation contract and
ships with that contract; it is not a standalone compatibility fallback.
