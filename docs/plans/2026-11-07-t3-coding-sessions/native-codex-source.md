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
and byte-range resource under original-human and physical-source admission.
The local data-plane interfaces `CodexIndexDatabase` and `CodexRolloutBytes`
are not authority producers. Their recheck callbacks cannot be exposed as
client assertions. The native physical-source producer, original-human binding,
canonical catalog publication and existing facade/tool composition remain
required. No T3 runtime, UOA identity or native owner is invented.

Two public root registration hunks accompany this source: package script
`test:t3-native-codex`, and public Turbo task `//#test:t3-native-codex` with
the normal `//#build` prerequisite. The coordinator owns integration of these
shared registries and the private executor pin. The focused-gates guide links
that public task without registering an unbound private runtime. No pin
advancement is included.

The public source head is `d5a3b0c0606da3a0c469d2f179d07b2af8f37a72` on
`t3/codex-history-source-adapter`. Its twelve authored cases are unrun.

Qualification requested: frozen script-disabled public setup, normal scoped
build/typecheck, focused lint and the public Turbo gate, serially with the
documented compiler/test heaps. Only builtin source syntax parsing has run.
The fixture inventory includes 5,101 old/archived/state-only native rows,
multi-page history beyond the former tail, Unicode byte boundaries, alias
ambiguity, tombstones, cursor rejection, revocation, privacy and partial writes.
Actual Dev/WebMCP/internal/external MCP journeys remain pending and unclaimed.
