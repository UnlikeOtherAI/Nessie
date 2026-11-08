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

## Execution status

The registered source gate passed 11/11, zero skips, including pinned fingerprint
stability and durable journal key/baseline checks. Scoped source/fixture ESLint
passed. Both used the owned verified Node 22.23.1 and existing owned dependencies.
The source gate ran through Turbo with a dedicated exported SQLite DATABASE_URL.

Public source checkpoint: `71b374f2fcdc9a7849be69965ae988821c796b24`.
The [input receipt](2026-11-08-t04-currentness-inputs.json) binds all 50 changed
source/patch inputs with map SHA-256
`c09a512e717a0aef0b3eb35764fe428d0d91c9997a35bd9088cb00add7bb4510`.
An independent local hash pass verified 29 unchanged engine authored/type/producer
inputs and all 396 existing generated engine files against the previous receipt.
Those are unchanged dependency bytes, not evidence for the new importer runtime.
No new engine export or original codec/Context identity change was needed.

Ordinary build/types and the 27-case registered real importer/page gate (12
existing scenarios plus 15 new currentness/refresh scenarios) are pending.
Four guarded build attempts were refused before launch at 8.54, 11.50, 11.40 and
9.24 GiB free; the required threshold is 12 GiB. Source/tiny work continued.
The coordinator confirmed host-wide pressure and is arranging a natural
completion window. No process was cancelled, no threshold lowered, and no heavy
work moved elsewhere. There is no polling for a window.

The exact next commands, after a relayed window and a fresh successful guard,
are run from the private root with the owned Node 22/dependencies and exported
dedicated DATABASE_URL configured by the retained runner:

```powershell
./.artifacts/t04-qualification/run.ps1 currentness-build exec turbo run build typecheck --filter=// --root-turbo-json=scripts/turbo.public.json --concurrency=1
./.artifacts/t04-qualification/run.ps1 currentness-importer exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
```

Fix any actual failures before claiming qualification; retain each attempt's
log, refresh this receipt with the new executor runtime/declaration hashes and
run any newly affected normal package checks. No old engine or importer result
qualifies these changed importer bytes. Logs and prior failures remain under
`.artifacts/t04-qualification/`. PRIMARY priority remains reserved within this
task pending the coordinator's window; no heavy process is running here.
