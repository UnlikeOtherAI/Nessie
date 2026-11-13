# T04 independent retained capture qualification

The passive importer and generated engine package pass the registered synthetic
Node 22 gates after correcting the package declaration boundary and fixtures.
Live retained-session parity remains blocked by unbound physical-source,
original-human and server gateway producers. The coordinator must decide whether
to accept this tuple; the private executor gitlink remains `5688c25`.

## Sources and ownership

- Maxis exclusive private worktree:
  `C:/Users/ondre/.t3/worktrees/Nessie/t3-27e962ac`.
- Private and public branches: `t3/t04-retained-session-qualification`.
  The public worktree is its `executor` subdirectory.
- Private integration base: `9848a0a9b77e15c87a28a79d6e8d65ebf04ab73f`.
  Recovered committed private checkpoints through `eab0e27` by cherry-pick,
  preserving integration changes, as `848a88cef4`, `38ffbb6c5d`, `1260536707`.
- Public recovered checkpoint: `8c691c88fa713ea2e0eda162e36f4ff60ff416cd`.
  Final public delivery: `0ec63c9d23ae44e12210d372ab200333ff1e9dca`.
  Its final code/test checkpoint is `c1f4556b251af2d88cd3ef6b179a830257486c7d`;
  the following commit changes documentation only.
- Original T3 source: `25bf84ab07f53f141c20239c63e383823a9d5ea0`, tree
  `b0ba4dad62fa11e0a1fd21f5d351d75926d7559e`, 2,859 files in the verified
  52,121,600-byte capsule. No personal session database was read or copied.

No delegation, PR, merge, native build/install, provider session, private package
producer, PostgreSQL service or sibling output was used. ChatterBox discovery
returned no tools. Resource evidence and all failures remain in
`.artifacts/t04-qualification/`; synthetic databases remain under
`executor/.artifacts/t04-engine/`. Preserve this worktree and its artifacts.

## Corrections and source review

The generator copied engine implementation `.ts` files into its public type
closure. The executor consequently compiled them under its existing ES2022,
Node 20 typings and unused-symbol rules: 175 diagnostics. Normal TypeScript emit
works for that engine closure. It now emits `.d.ts` files, resolves synthesized
directory imports through the checked compiler host, and shares the existing
contract schema source types. Only those contract schemas retain the documented
TS7056 source-type representation. The engine entry declares the same array
library requirement as the contract barrels. Executor settings are unchanged;
strict consumer library checks stay enabled. Runtime bytes are unchanged by the
declaration repair. Producer-input hashes cover both changed generator modules.

The strict consumer compiler now gets the standard 5120 MiB allowance instead
of inheriting the test runner's 512 MiB heap. Replay assertions use the original
`{ sequence, commandId, event }` envelope. The append-refresh fixture now dates
its new message after existing history. An added valid masked-attachment case
tests the second preflight; each failure asserts zero destination session rows.
The complete original catalog and ordered thread/message/turn-item payloads are
compared independently with destination records, rather than checking counts
alone. Scoped lint corrections change formatting and explicit iterator use.

Source inspection confirms raw mask classification occurs before original codec
normalization. Keys bind thread, request and question; absent markers can resolve
only through an exact occurrence in the same snapshot. Unknown/conflicting
classification and bounded exhaustion refuse the capture. Both complete passes
precede insertion, and insertion repeats projection inside the transaction.
The source generation/sequence comes from the pinned read snapshot and journal,
not destination legacy hydration. Errors expose fixed failure classes.
Synthetic callback ports test mechanics only; they do not establish authority.

## Executed gates

All package runtime gates ran on official Node 22.23.1, pnpm 10.22.0,
TypeScript 5.9.3 and Effect 4.1.2 on Maxis, sequentially with Turbo concurrency 1.
The owned ZIP matched official SHA-256
`7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29`;
the executable matched
`f8d162c0641dcee512132f3bcf8a68169c7ecb852efd8e1a46c9fec5a0f469ed`
and had Valid, timestamped OpenJS Authenticode. No interpreter was installed.

Each top-level job recorded host load and at least 12 GiB free memory; subsequent
compiler launches also used a startup memory guard. Tests used 512 MiB;
compilers never exceeded 5120 MiB. A dedicated owned SQLite `DATABASE_URL` was
exported. Selected tests use real disposable SQLite, not PostgreSQL.
Frozen installs disabled scripts, used owned dependency trees, and changed no
repository lock resolution. Reference/integrity audits found zero missing or
invalid entries across 407 public, 231 producer and 149 final-consumer packages.
The public/consumer stores were separate; normal producer preparation reused
registry content from pnpm's content-addressed store, not sibling build outputs.

From the public root, with those environment variables and the owned Node on PATH:

```powershell
pnpm exec turbo run build typecheck --filter=// --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-import-source --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-engine --filter=@nessie/t3-session-source --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-requests --root-turbo-json=scripts/turbo.public.json --concurrency=1
```

`T3_SESSION_IMPORT_REFERENCE` names the read-only committed T3 repository.
Request source variables name this worktree's verified bare cache and capsule.
The retained `run.ps1` and per-job logs record complete paths, arguments and exits.

| Gate | Actual result |
| --- | --- |
| Normal engine/executor build and typecheck | Passed; no changed compiler options or skipped diagnostics |
| Import source | 11 passed, 0 failed, 0 skipped |
| Original-engine importer | 12 passed, 0 failed, 0 skipped; final independent-record comparison included |
| Normal engine package | 6 passed, 0 failed, 0 skipped; strict ES2022 consumers and library checks |
| Request privacy | 14 source and 27 overlapping fixture cases passed; 0 skipped |
| Scoped first-party lint | Passed |
| Forced normal regeneration | All 396 distribution file hashes identical |
| Two ordinary packs | Identical 1,363,610-byte archives |
| Fresh packed strict consumers | Bundler and NodeNext passed; all 583 files contained in that installation |
| Fresh packed runtime/history/helper | Passed; 323/324 runtime/history module files contained; 396 installed outputs rehashed |

Importer checks exercised 5,007 complete catalog identities/states; exact ordered
original thread/message/turn-item records; 360-message pagination; interrupted
hydration/resume; appended refresh; independent lineage and native aliases;
response-before-request and repeated-ID classification; masked defaults,
options and answers; unknown/conflicting markers, orphan answers, exhaustion
and masked-attachment refusal. Synthetic canaries were absent from destination
SQLite main/WAL/journal and logical exports, original replay, caches, bounded
exports and captured diagnostics. Ordinary values remained intact.

The separate normal and packed engine history proofs ran all 80 migrations,
162 catalog rows, 10 archived, 60 older settled, 360 messages across nine pages,
360 inherited rows, replay/live handoff with zero duplicate events, prune/future
cursor reset and reopening. Provider services/effect consumers started: zero.
Node 22's expected checkpoint warning remained; installed runtime eligibility
was explicitly false.

## Hashes and remaining limits

The [input receipt](2026-11-08-t04-retained-qualification-inputs.json) records
all 49 changed-source/patch inputs, the four authored engine type/runtime inputs,
producer inputs, original capsule identity and final output hashes. Its source
map SHA-256 is `c3870990c3908ea2f9622d21740a6e1b81a7d148b3cced4a823dc53c62a178db`.
The full 396-file distribution map and complete engine provenance remain in
`.artifacts/t04-qualification/evidence.json` and the final packed archive.

| Output | SHA-256 |
| --- | --- |
| Engine entry | `9bbd362cac09c4ef3738f8c6b529fddb55f429af61330a50da06329f58e6b51d` |
| Engine declaration map | `5404a594f8a8ef223d935a450442eced4626a8992ebc70937f3893aeb98f27f1` |
| Engine provenance | `e92026dde457c934a113eef00dac20fe821eb49f9329449cb3fbef473e1c6dd0` |
| Distribution map | `e1a03d84639d83cf25b104681aed44b0fe7312a3d1b0ea0e52ac42ff049071b6` |
| Package | `353561ffa84a805888f47158befafaa561592c62b58f3503554cba29a57adfc4` |

Earlier failures remain retained: compiler heap exhaustion; 175 executor type
diagnostics; five generated directory-import diagnostics; replay fixture shape;
backdated refresh fixture; initially invalid attachment fixture ID; scoped lint.
No failed attempt is counted as a pass. Backdated legacy insertion still fails
through the original importer's ordinal constraint; it is not qualified refresh
behavior. The first pack command resolved its output outside the worktree; that
new artifact was immediately moved into the owned artifact directory. All later
pack commands used explicit owned absolute destinations.

Original-human and physical-source producer bindings, all-machine installation
coverage, native history-home custody, canonical vault save/use/delivery, T07
PostgreSQL publication races and selected-team gateway/client parity remain
unverified. No arbitrary callback is accepted here as proof of a real owner.
No UI changed, so no screenshots or native/UI builds apply. The next integration
step is coordinator review of the public/private tuple; advancing the parent
gitlink is not part of this qualification task. PRIMARY is released at handoff.
