# Live document streaming

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **Live document streaming taps the model's own tool-call arguments, and its
  live path never touches durable storage.** `kb_document_compose` emits the
  document as its `markdown` argument; the enriched `tool_call.delta` events
  feed a per-run recorder whose *live* lane publishes each provider chunk over
  `publishSseEphemeral` (notify-only) and whose *durable* lane coalesces
  separately for bootstrap — two lanes precisely so a slow INSERT cannot delay
  a token. That split is also why the live lane takes **no** lock: a durable
  publish serialises per thread on `pg_advisory_xact_lock` so its id order is
  its commit order (horizontal-scaling invariant 9), while an ephemeral one
  writes no row and moves no watermark, so it must never wait behind that lock.
  The drain loop calls the recorder synchronously; anything that would
  make the provider read wait belongs on a lane, not in the callback. Session
  identity is `(runId, invocationId, toolCallId)` because indexes restart per
  attempt and retries re-issue the same iteration. Never publish a document
  delta durably, never emit a partial escape or lone surrogate to a client
  (`createPartialJsonScanner` owns that invariant), and never save a document
  the streamed text does not byte-match. Interruption of any kind saves
  nothing. **Editing an existing document is deltas, never a rewrite**
  (`kb_document_edit`): `{find, replace}` pairs anchored to an exact single
  match, streamed in document order, with the edit site published *before* its
  replacement text so a viewer can move there and wait. The streaming preview
  (`document-stream-edit.ts` tracker) and the save (`applyDocumentEdits`) are
  deliberately independent implementations and the save asserts they agree —
  never collapse them into one, or the check becomes a restatement. An
  ambiguous anchor is skipped in the preview and refused in words at save.
  An edit requires the `baseVersionId` of the text the caller read. The
  default `kb_page_read` prefers published text. When draft metadata is
  allowed, a different `latestVersionId` tells the caller which version to
  read explicitly and reconcile before editing. Compose returns its version ID.
  The preview and writer trim both IDs identically. The preview opens only
  for the requested base version. The writer checks the authorised space and
  latest version under the page lock. Upload failures and save conflicts close
  only that call with `save_failed`. Cleanup discards only an unreferenced upload.
  Run termination also closes incomplete calls that never opened a preview.
  Auto-publication checks both IDs again. A conflict reports whether the saved
  version is current or a newer version is published, based on the publication
  pointer under the lock. After a move the tool reports an unknown outcome
  without consulting the destination’s pointer. The session stays saved.
  **Every worker-side session write rides the session's own claim**
  (`run_document_sessions.claim_token`, `execute/document-session-claim.ts`):
  it must still name this execution AND the run must still carry the same
  `executor_token`, checked in one statement, so a worker whose run was taken
  over writes nothing and reports the refusal. The two saves are fenced on that
  claim **alone and never on the status** — by the time a save runs the document
  is filed, so a status written meanwhile is the stale fact — and a superseded
  save keeps the page and attachment it created. The rule and the reasoning:
  [horizontal-scaling/work-durability.md](horizontal-scaling/work-durability.md) → invariant 4.
  Spec: `docs/done/2026-08-13-live-document-streaming/overview.md`.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Live document streaming — watch a document being written".


`kb_document_compose` writes a markdown document as its own `markdown` tool
argument and saves it as a real **`.md` file node**; the person watches the
tokens arrive in a centered popup that renders markdown progressively. Core
invariants (two lanes, synchronous recorder, session identity, partial-JSON
scanner, byte-match save, interruption saves nothing, edits are deltas): stated above.
The mechanics beyond those —
restriction barrier, connector enrichment, lane details, cancellation, SSE
events and REST surface — are in
[docs/live-document-streaming.md](../live-document-streaming.md). Spec:
[docs/done/2026-08-13-live-document-streaming/overview.md](../done/2026-08-13-live-document-streaming/overview.md).

An edited document's authorized REST detail is a complete durable snapshot;
its advisory `lastSeq: 0` cannot order live splices. The client always adopts
that snapshot and never replays buffered edits into it. Frames received during
or after the read coalesce onto the existing 250 ms repair timer; a subsequent
quiet read settles ambiguity. New edits remain visible from durable snapshots
without duplicating an already included replacement. Saving requests one final
authorized snapshot, including when an earlier read is still pending: the
Saved popup must show the bytes that were retained. Per-thread lifetime guards
and source authorization apply to every such read.

A compose may stream its supplied title, but model-supplied destination IDs are
unvalidated until the final compose save. They are neither persisted as partial
targets nor resolved into metadata names. The final claim-fenced save records
the actual authorized filename and destination; independently authorized person
retarget overrides remain authoritative. Partial title writes require streaming
status, so they cannot overwrite final saved metadata.

REST target hydration uses the canonical current knowledge-space read predicate
inside the selected team, including legacy sessions with persisted guesses.
Unreadable targets expose neither IDs nor names; a parent is resolved only in
its admitted target space and under version disclosure. Session/run access and
executor claims are separate requirements, never destination authorization.

Retarget also admits its parent under current space/version disclosure before
persisting the override, then rehydrates the result under current authority.
The HTTP result is for that actor; the thread-wide target notification contains
only the session/run identity and `restricted:true`. Other room members hydrate
their own target through REST instead of receiving the actor's private names.
