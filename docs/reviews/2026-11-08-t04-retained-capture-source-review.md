# Retained T3 capture privacy review

The T04 source checkpoint is not ready for integration. Its privacy preflight
receives values after the original codecs have removed an explicit mask marker.
A synthetic resolved masked answer then survives the exact row projection that
precedes destination insertion. The shared projector separately missed
`initialAnswer`; that smaller defect has a pushed source correction.

## Exact scope

Reviewed public T04 commit
`e538dd9d4715c1bedbb81a5b365fa2342318b41f`, including capture, snapshot, layout,
materialization, privacy, codecs, read wrappers, journal and continuity ports.
The historical shared projector is from integrated executor
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`, request manifest
`85f076324103220a4dce9358684899de8f6cfa3eb4121fcf88a6dd8bfdf13a04`.
The original contracts are pinned T3
`25bf84ab07f53f141c20239c63e383823a9d5ea0`.

This is root's source review on Maxis, not a second agent's review or a
full capture, destination-database, compiler, provider or canonical-owner run.
All data used in the probe is synthetic. No retained user history was opened.

## F1 — P1: codec normalization removes mask classification

`CapturePrivacy.preflight` calls `storedPayload` before the registered projector.
`storedPayload` round-trips the original `OrchestrationV2TurnItemJson` codec.
The original `OrchestrationV2UserInputQuestion` admits `initialAnswer` but has no
`isSecret` field. Its round-trip removes that extra native mask flag before the
projector can associate the question ID with a secret field.

The adjacent probe loads the complete original contracts with actual Effect
4.1.2, then executes the exact committed T04 `original-codecs.ts`, `privacy.ts`
and `sqlite.ts` modules after built-in type erasure. It gives preflight a
synthetic question with `isSecret: true` and a later runtime-request answer with
the same question ID. Both rows pass their original codecs. The resulting
runtime-request row still contains the synthetic answer. The native mask flag
is absent. Supplying that same flag directly to the registered projector does
correlate and redact the later answer.

The result is already the output of `CapturePrivacy.row`, which
`materializeSnapshot` passes to its destination insertion. This probe does not
run that SQL insertion. It proves the source-level write-boundary defect rather
than claiming a live capture or provider leak. It also does not establish that
every historical provider persisted a mask flag: sources that already lost
classification need a separate honest policy, not invented sensitivity or
current-login ownership.

Required correction: preserve exact structural privacy classification through
validation and both capture passes, before any secondary write. Keep the
original codecs for the final persisted shape. Passing only their normalized
output to classification is insufficient; merely adding a field to the shared
projector also does not restore a removed marker. Do not classify ordinary
questions by their wording. Extend the real capture fixture with masked
initial values, resolved answers, cross-record ordering, replay and destination
main/WAL absence checks. Existing original-owner and physical-source producers
remain required and unbound.

## F2 — P2: initialAnswer was absent from sensitive fields

The historical projector recognizes the explicit `isSecret` marker and redacts
later answers, but leaves the original question's `initialAnswer` untouched.
The probe demonstrates this separately before T04's codec is involved.

Root corrected that exact structural field in public branch
`t3/masked-question-initial-answer`, pushed commit
`7567a431d3404a0c3a2610c23bebbc4e8eb6ff5f`. The existing masked-question
regression now supplies `initialAnswer` as well as the other sensitive fields.
Original operation input and ordinary unmasked fields retain their semantics.
The regenerated 26-operation privacy manifest is
`98310d0219cab3a2183a9cb5ca9215823a42afb66bd9a0a830aed59f19b0a3c9`;
the fresh 177-operation composition is
`8abd5bb0fd7818503b849a65a05440c1522fcdc1001b4fbd91f106e9cd65b6f1`.

Its registered Turbo source gate passed 14 checks and its fixture gate passed
27, all without skips. These gates overlap; they are not 41 distinct cases.
The frozen single-Effect fixture was prepared in root's own ignored directory
with pnpm 10.22.0 and scripts disabled. Jobs ran sequentially with a 512 MiB
heap and a fresh 12 GiB host-memory guard. No sibling dependencies or generated
outputs were copied. Markdown, syntax and whitespace checks passed. Full
ESLint, engine co-build, portable type consumers and Node 22 were not rerun for
this changed helper. The commit stays isolated; the integrated executor pin
remains `5688c25` until the updated runtime is qualified.

## Reproduce and remaining boundaries

Prepare the existing fixture from root's executor checkout:

```powershell
node test/t3-session-requests/prepare-dependencies.mjs
corepack pnpm --dir .artifacts/c05-requests/dependencies install --frozen-lockfile --ignore-workspace --ignore-scripts --ignore-pnpmfile --child-concurrency=1 --network-concurrency=1
```

Then from the private root, using its read-only reference:

```powershell
$env:NODE_OPTIONS = '--max-old-space-size=512'
$env:T3_REQUEST_PRIVACY_SOURCE_REPOSITORY = (Resolve-Path '.artifacts/t3-reference').Path
node --experimental-vm-modules docs/reviews/2026-11-08-t04-retained-capture-source-probe.mjs
```

The probe deliberately selects the historical committed privacy manifest, so
it remains evidence of the reviewed defect after a current helper changes.
It reports source hashes and six observations. Its successful callback fixture
does not establish any human, source or session authority.

The six earlier source-only capture tests remain limited evidence: supported
read-only WAL behavior, synthetic fixed schemas, physical rechecks and local
journal transitions. This review does not invalidate those results or turn them
into full importer acceptance. The full registered importer gate, updated normal
package/Node 22 qualification, actual physical and original-human producers,
T07 publication races, canonical secret save/use/delivery and the original-client
user journey remain required.
