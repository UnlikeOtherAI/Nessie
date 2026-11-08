# Native Codex source handoff

The public executor Codex source reader is authored in
`src/t3-session/native-sources/codex`. It is passive and unbound. The
[public contract](../../../executor/docs/native-codex-retained-source.md)
documents finite operations, exact identity tuples, per-source watermarks,
paging, privacy projection and canonical admission requirements for UI,
WebMCP and internal/external MCP consumers.

It preserves the existing interactive Codex discovery/queue driver. Complete
retained reads use the new state-index reader, three-part catalog assembler
and full-prefix rollout reader. State-only and empty threads come from the
native index; active and archived rollout enumeration must also complete.
Incomplete sources retain earlier canonical index entries and cannot claim
absence. Native rows and exactly associated T3 rows keep separate identities.

The shared native-history owner must supply a real held readonly transaction
and byte-range resource under prospective source-owner import/read and physical-source admission.
The local data-plane interfaces `CodexIndexDatabase` and `CodexRolloutBytes`
are not authority producers. Their recheck callbacks cannot be exposed as
client assertions. The native physical-source producer, prospective read grant,
canonical catalog publication and existing facade/tool composition remain
required. No T3 runtime, UOA identity or native owner is invented.

Two public root registration hunks accompany this source: package script
`test:t3-native-codex`, and public Turbo task `//#test:t3-native-codex` with
the normal `//#build` prerequisite. The coordinator owns integration of these
shared registries and the private executor pin. The focused-gates guide links
that public task without registering an unbound private runtime. No pin
advancement is included.

The initial public checkpoint is `0b6d66bfc01140a1cc161e0ee98a8810646eff3d` on
`t3/codex-history-source-adapter`. Its twelve authored cases are unrun; the
follow-up adds a thirteenth cancellation case and the concrete producer plan below.

Qualification requested: frozen script-disabled public setup, normal scoped
build/typecheck, focused lint and the public Turbo gate, serially with the
documented compiler/test heaps. Only builtin source syntax parsing has run.
The fixture inventory includes 5,101 old/archived/state-only native rows,
multi-page history beyond the former tail, Unicode byte boundaries, alias
ambiguity, tombstones, cursor rejection, revocation, privacy and partial writes.
Actual Dev/WebMCP/internal/external MCP journeys remain pending and unclaimed.

## Held producer implementation plan

The shared contract was read directly from public
`d27c180b503c09459eb89e22b86a2bd5a5f3dc48`, without cherry-picking it.
`NativeHistoryResourcePort.withHomes({source, providerThread}, use)` supplies
`NativeHistoryResourceLease` and `bindNativeHistoryHomes` consumes that lease.
The tuple binds admitted/physical root, environment, app/provider thread,
driver/native ID and continuation/history homes. It grants no read access.
Its T3-thread target cannot enumerate native-only sessions before any T3
association exists. Keep that alias operation intact; add a separate native-home
capture doorway on the actual machine resource owner.

The inspected physical-owner checkpoint is public
`8dad49e` on `t3/physical-source-producer`. Its concrete ownership points are
`registerMachineT3Sources`, `machineT3Sources` and `MachineT3SourceOwner.recognize`
in `src/t3-session/source/owner.ts`. `openNativeT3Source` starts the packaged
`t3-source-read` helper; `heldSourceDatabase` maps fixed reads to named native
operations. The native `t3_source::{handles,resource,sqlite,lease}` modules own
held Windows objects, owner-only ACLs, physical file identities, change watches,
SQLite handle verification and lease lifetime. These are source observations,
not native qualification. They currently support T3 databases, not Codex homes.

Implement the Codex producer after the parent integrates and assigns the native
owner extension. Do not copy the sibling transport, borrow its output or open
a Node path as a substitute for its held resource.

1. **Admission and configuration.** The canonical prospective source-owner
   import grant selects an already admitted local Codex home and purpose.
   The actual native owner recognizes its issued resource lease; the canonical
   grant owner recognizes the live read grant. Wire IDs, arbitrary callbacks,
   current computer administration and parser success establish neither.
   Bind grant subject reference, selected team, executor, exact home/resource
   generation, scope and expiry. Recheck before metadata, history and publication.
   This authorizes the current import; it makes no claim about old authorship.
   Store no duplicate UOA profile/membership data. The canonical grant symbol
   is still a parent-owned prerequisite; no local grant constructor is proposed.
2. **Native-home resource registration.** Add Codex-owned registration and
   capture code under `native-sources/codex`, backed by the existing daemon
   registry and native owner. Native configuration must explicitly identify the
   shared continuation and history roots and admitted overlay aliases. An
   `authOverlay` configuration or equal paths alone proves no equivalence.
   Prove both physical homes, retaining independent history homes. Standalone
   native capture targets the admitted home, without inventing a T3 environment
   or app thread. The existing `withHomes` doorway remains the exact T3 link path.
3. **Named native reads.** Extend the actual native owner with fixed Codex
   operations: describe a held home; begin/end the readonly index snapshot;
   read one index page; enumerate one active/archive directory page; open a
   discovered rollout by opaque reference; read a bounded range; close/recheck
   the capture. These are proposed native ABI operations, not new MCP tools.
   Accept no SQL, arbitrary filesystem path, executable or credential-home
   override. Map the current `readCodexIndexPage` SQL shapes to those named reads.
   Keep database/WAL/SHM handles bound to the same admitted physical database.
   An unsupported index schema, unreadable directory or uncertain absence is
   incomplete; only verified absence of an optional store can be an empty part.
4. **Rollout identity and generation.** Enumerate only the two admitted history
   trees (`sessions`, `archived_sessions`), including old/nested entries, with
   bounded directory state and cancellation. A file gets an opaque resource
   reference from its held handle. Validate `session_meta` against the native
   ID before use. Retain index-only empty threads, all overlay resource references
   and canonical tombstones. Never use file names as ownership evidence or read
   `auth.json`, tokens, account stores, settings or model caches.
5. **Stable bytes.** Pin the actual rollout and directory handles. Reuse the
   native owner's change watches, including last-write changes, before reading
   any bytes. A signalled watch stays invalidated even if a file changes back.
   Capture the prefix length and issue a new resource generation on recapture.
   Active append/rewrite or replacement invalidates that capture rather than
   freezing a provider writer or returning mixed generations. If the native
   owner cannot prove the required stable prefix on a filesystem, report it
   unsupported; do not downgrade to path/mtime equality. Do not persist a raw
   transcript copy merely to manufacture a snapshot.
6. **Bounded scheduling and cancellation.** At most one native page/range is
   in flight per capture. Apply row, byte, directory-depth and outstanding-handle
   limits with explicit capacity/incomplete results, never a successful truncated
   catalog. The resource owner closes only its own statements, directory/file
   handles and helper work on cancellation or deadline. It never stops Codex.
   `CodexRetainedHistory.prepare(signal)` and `page({signal})` now check cancellation
   between chunks/records and before publication. The native transport must add
   its own interruptible exchange; caller checks alone cannot interrupt blocked I/O.
7. **Publication.** Feed held index and both rollout enumerators into
   `CodexRetainedCatalog` at one generation. Recheck the prospective grant and
   physical lease after all three parts finish, then use the existing canonical
   source-index publication transaction. Parser/projection success is only data
   validation. A later failed scan retains earlier entries under current grants.
   UI, WebMCP and internal/external MCP consume the same finite facade operations.

Native ownership changes belong to the physical owner's coordinated refactor;
Codex data extraction, schema mapping, enumeration and capture orchestration
belong to this tranche. Parent integration must provide both the shared home
contract and the actual native owner before final imports/binding are added.

## Existing discovery manager plan and ownership

This tranche accepts `existing-session/manager.ts` ownership for bounded discovery
and completeness. The present implementation eagerly calls Codex `listAll`,
truncates combined rows and its remembered identities at 5,000, and treats any
successful provider call as complete. Codex `listAll` also stops at 30 days,
5,000 entries and active-only inventory. Claude's separate scanner has its own
caps; the Claude owner must replace those in its source, not this tranche.

The replacement needs one provider page result: bounded rows, opaque next cursor,
capture/source watermark, exact coverage and incomplete reason. Use it for both
Codex and the Claude owner's adapter. A page result must carry its own cursor;
shared mutable `nextCursor` cannot correlate concurrent readers. Keep provider
and source order in explicit sections, rather than collecting and globally
sorting the complete inventory. A user request or daemon continuation advances
one bounded page. Searches are filtered reads, never complete inventory evidence.

The existing `list` becomes a bounded first observation, not an eager scan. Full
inventory travels through a new manager page method with cancellation and a
generation-bound cursor. No 30-day or 5,000-row retention cutoff remains on that
path. Memory bounds apply to the page/capture cache; cache eviction must not
delete canonical identities. Detail and control resolve an exact admitted
source identity from the canonical index, not whichever row survived `remember`.
Failure, cancellation, source change or missing provider page support keeps
completeness false and retains earlier canonical records. Existing interactive
queue semantics stay on the current driver; importing a history grants no input.

The bridge has a second independent truncation:
`coding-session/bridge.ts` builds `session_inventory` with
`openFirst(..., 5000)` and clamps its offset to 5,000. Its custody/catalog owner
must switch that path to the manager's finite continuation result after the
authority work lands. `session-view-relay.ts` already sends successive
`nextCursor` pages; preserve its pending-page retry and epoch reset behavior.
The bridge currently lacks a call cancellation signal and stamps external rows
with the global existing-session owner key. Those are integration requirements,
not evidence of source-owner admission. Removing the manager cap alone cannot
claim full remote inventory or repair that authority boundary.

Focused acceptance must cover more than 5,000 rows and older-than-30-day history,
archives, state-only threads, all admitted homes, concurrent cursor consumers,
cancel/retry, failed provider pages, cache eviction with exact cold detail reads,
disabled discovery mid-page, revision changes and terminal completion only after
every source part finishes. Native checks must additionally exercise actual held
handles, readonly WAL visibility, file/ACL change-and-restore, denied imports,
grant revocation and helper teardown without affecting the original client.
