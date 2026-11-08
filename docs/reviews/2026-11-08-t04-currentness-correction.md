# T04 currentness and refresh correction

Implementation is in the exclusive Maxis worktree
`C:/Users/ondre/.t3/worktrees/Nessie/t3-27e962ac`, private/public branch
`t3/t04-retained-session-qualification`. The parent executor pin remains
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`. This corrects the integrated
`76887e7d9933196d61a4525147cdac4b0e20a173` review read through parent Git object
`1138c5d138:docs/reviews/2026-11-08-t04-final-source-review.md`.

## Contract

Projection, history-page and snapshot-window wrappers return only the available,
ready, currently published local capture. Entry and final-return arbitration
check the requested generation against current/catalog/hydrated generations.
Old captures cannot silently serve as current during or after refresh failure,
advancement or revocation. No historical-generation API is introduced.
Capture/resume also arbitrate their ready receipt after all final lease awaits.

The journal records versioned HMAC fingerprints under a random journal-local
key. Complete admitted ordered rows and the complete fixed legacy tables are
covered. Resume requires matching source identity, layout, event high-water and
both fingerprints from a fresh pinned transaction. Sequence zero is not a
version for legacy content. No raw values are persisted in the fingerprint
journal. Equality is scoped to that pinned transaction; this is not a claim that
the live source stops changing or a substitute for source/human authority.

The first materialized V2 snapshot establishes the frozen legacy-copy baseline.
Later captures refuse any legacy thread/message/pull-request mutation, including
append, backdated and equal-timestamp additions. Failed captures cannot discard
that baseline. This does not prove that the source was never modified before
baseline capture: authoritative original frozen-copy provenance remains a
physical-source admission requirement. Legacy-54 fresh captures instead start
without copied V2 ordinals and use the actual original importer to order all
messages by timestamp and ID. No source timestamps or ordinals are rewritten.

Historical question codecs may have removed every `isSecret` marker. Refusal is
unchanged and remains an ALL-session blocker pending authoritative classification
or a justified safe representation. Physical/original-human producers, server
gateway, native custody and real-machine parity remain unbound/unverified.

## Qualification result

The bounded Maxis window completed with ordinary executor build/typecheck and
**27/27 registered real importer cases passing, zero skipped**. The three
currentness wrappers actually ran their original engine queries and final-return
arbitration. Fresh legacy-54 backdated/equal/appended histories retained exact
original timestamps, message order and positions. V2 frozen-copy mutation and
unchanged-sequence resume refusals passed. Existing complete catalog, privacy,
cache, replay, export and interrupted-hydration cases also passed.

Public delivery: `de04a67455297b1a5ade8fbcd87422f622ff156a`.
Runtime/test checkpoint: `2e1cf7e`; the final commit changes documentation only.
Ordinary build/typecheck ran on `71b374f2fcdc9a7849be69965ae988821c796b24`:
11 successful tasks, eight cached dependency prerequisites; executor build and
typecheck executed. Git comparison confirms production/build inputs unchanged
through final delivery. The registered importer also ran its normal build
prerequisites on the final test checkpoint. No strictness, heap ceiling, target,
codecs, Context identities or normal build routes were changed.

All runtime gates used owned verified Node 22.23.1, pnpm 10.22.0, owned existing
dependencies, serial Turbo concurrency one, exported dedicated SQLite
DATABASE_URL and the retained compiler memory guard. Fresh launch guards were
19.07, 19.62, 20.15 and 19.42 GiB free; compilers stayed at or below 5120 MiB.
UOA PostgreSQL 55487 and HTTP 5199/5201, sibling services and personal data were
untouched. No native/provider work ran.

The first importer attempt was 21 passed/6 failed; the second was 24 passed/3
failed. Those logs remain. Fixture comparisons initially treated original Effect
DateTime values as ISO strings; they now use `DateTime.formatIso`. The page
fixture also truncated its snapshot to five rows before the original cursor
builder, producing no cursor. It now uses the engine's exported snapshot budget
with 360 source messages. No timestamp, row, ordinal, runtime behavior or failure
assertion was weakened to obtain the final 27/27 result.

The registered source gate's 11/11, zero-skip result remains recorded from the
source checkpoint. Final scoped ESLint and Markdown structure checks passed.
The [input receipt](2026-11-08-t04-currentness-inputs.json) binds exact revisions,
50 committed source/patch hashes, per-file executor outputs and log hashes:

| Map | SHA-256 |
| --- | --- |
| Committed source/patch inputs | `46c735d37f6461e2965a2ad908b32f9acfeccf1a93583f2f7ba3af12009e15f3` |
| 13 executor runtime/manifest files | `033fe7e4b8d8d6df6ada0ee7af2f65edb9428bb809bb8160e619f43b5fe0b50d` |
| 12 executor declaration files | `89b2c6205bb96137518007205a3f018e3720761af2cf861e5e10c53cc3dca50c` |
| All 25 executor outputs | `4fb8dcfaaaaafab2fc545865ab62b7d5062b5cc007fdd97f4a03cf39e5aa0154` |

The engine package did not change: all 29 authored/type/producer records and 396
existing generated files were rehashed against the earlier receipt. Engine entry
`9bbd362cac09c4ef3738f8c6b529fddb55f429af61330a50da06329f58e6b51d`,
declaration map `5404a594f8a8ef223d935a450442eced4626a8992ebc70937f3893aeb98f27f1`
and provenance `e92026dde457c934a113eef00dac20fe821eb49f9329449cb3fbef473e1c6dd0`
remain exact. Earlier packed/strict-consumer qualification applies only to those
unchanged dependency bytes; it was not rerun or presented as new importer
coverage. No regeneration or new packed engine was necessary for this change.

Exact commands from the private root (the retained runner sets owned Node,
DATABASE_URL, source references, heap guards and the public working directory):

```powershell
./.artifacts/t04-qualification/run.ps1 currentness-window-build exec turbo run build typecheck --filter=// --root-turbo-json=scripts/turbo.public.json --concurrency=1
./.artifacts/t04-qualification/run.ps1 currentness-window-importer exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
./.artifacts/t04-qualification/run.ps1 currentness-window-importer-fixed exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
./.artifacts/t04-qualification/run.ps1 currentness-window-importer-final exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
```

The first two importer commands failed as recorded; only the final command
passed. The earlier four memory refusals also remain in `resources.log`.
`currentness-evidence.mjs` and `currentness-final-evidence.mjs` under the owned
artifact directory reproduce the source/dependency/output receipt without
reading personal data. Preserve this worktree and all prior artifacts.

PRIMARY and the coordinated heavy window were RELEASED immediately after final
runtime completion, before hash/document closure. The parent was notified to
release UOA's next heavy starts. The parent pin remains unchanged; coordinator
acceptance is still required before integration. ALL-session classification,
first-baseline frozen-copy provenance, physical/original-human admission,
gateway and real-machine parity remain the explicit blockers above.
