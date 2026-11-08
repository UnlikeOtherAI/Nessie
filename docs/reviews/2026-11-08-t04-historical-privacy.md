# Historical question privacy source checkpoint

Public `e6807fca397168348b630dea27b0e2d60b81dbf7` replaces the missing-mask
capture refusal with explicitly withheld unknown question values. This is an
unqualified source checkpoint. Parent integration requires runtime proof.

Work ran only on Maxis, in exclusive tool-created worktree
`C:/Users/ondre/.t3/worktrees/Nessie/t3-7c61670e`, private branch
`t3/redact-unknown-history`, public branch `task/redact-unknown-history` in its
`executor` submodule. Bases are private `95f4253fe37931d728f20a86439d7071e599b9d5`
and public `de04a67455297b1a5ade8fbcd87422f622ff156a`. The private gitlink is not
advanced. No parent/previous-owner checkout, sibling artifact, provider or
personal history was used. No subagents or PRs were created. ChatterBox discovery
returned no board tools. Unslop was read through the requested GitHub path.

## Evidence and change

The [public contract](../../executor/docs/historical-question-privacy.md) names
the exact original-codec/provider/persistence evidence and projection rules.
Original T3 `25bf84ab07f53f141c20239c63e383823a9d5ea0` loses the mask in both the
question codec and Codex's question construction. No inspected admitted field
recovers it. The [input registry](2026-11-08-t04-historical-privacy-inputs.json)
hashes 52 committed public inputs and nine original source files, read through
Git objects. Prior runtime/generated-output receipts are left intact and do not
qualify this source.

Capture retains catalog/session IDs and graph, request/question ordering,
original schemas and explicitly public typed values. Unknown initial-answer, option-value/preview and response payloads receive `[WITHHELD:UNKNOWN_QUESTION_PRIVACY]`;
known masks retain `[REDACTED]`. Exact request-linked asynchronous messages and
native tool copies are projected before persistence, including exact legacy
message copies and feedback on question-linked request kinds. Attachment references retain
IDs, types, sizes and ordering while names/MIME/snapshot metadata are withheld;
same-thread descriptor/context copies receive the same projection. No bytes are
opened. Original codecs validate projected data again.

Malformed/conflicting masks, missing declared questions, conflicting embedded
request or SQL/payload identities, conflicting public/private attachment reuse
duplicate groups with partial masks or changed multiplicity, and exhausted
correlation still refuse before inserts. All-unknown duplicate IDs retain their
original positions and receive unknown-value redaction. Unknown classification
does not authorize matching arbitrary answer keys across requests or threads.
Currentness guards, fingerprints, complete catalog ordering, frozen legacy
rules and unbound authority producers are unchanged. The shared live privacy
projector is unchanged; this policy belongs to historical capture.

The original schema cannot distinguish arbitrary prose/summary/tool echoes with
no structural request reference from unrelated ordinary text. No keyword search,
current-user inference or blanket prose redaction was introduced. Typed known
public values stay exact; opaque mixed tool/message copies are conservatively
withheld as documented, not advertised as full fidelity. An attachment ID is not
byte-access authority. These are explicit comparator/admission limits.

## Executed and pending

Only bounded source work ran: Git/source reads, a Node builtins parser probe of
three changed TypeScript modules and five fixture modules at 384 MiB on the
owned Node 22.23.1 interpreter, and
`git diff --check`. The probe imported/executed no product module or test.
No compiler, typecheck, Turbo, database, native or provider job ran. A later
bounded window permitted the owned frozen public install described below.
The first commit attempt lacked a Git identity; the successful commit used the
existing repository author identity with command-local Git options. No global
configuration was changed.

Authored and registered, but unrun: actual original-codec persisted questions;
destination SQLite tables and main/WAL/journal bytes; original event order,
replay, bounded export and repeated service-cache reads; resume and refresh;
native tool/message copies, file/image descriptors and copied context metadata;
exact complete catalog and ordered item comparisons; public values, missing or
conflicting provenance, repeated IDs and bounded metadata association.

## Bounded qualification attempt: blocked and released

The parent granted PRIMARY after UOA released new heavy starts. Official owned
Node 22.23.1 was downloaded into this worktree. The ZIP matched the official
SHA-256 `7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29`;
the executable matched
`f8d162c0641dcee512132f3bcf8a68169c7ecb852efd8e1a46c9fec5a0f469ed`
and had valid, timestamped OpenJS Authenticode. pnpm was 10.22.0.

The serial frozen public install ran with ignored lifecycle scripts/pnpmfile,
child/network concurrency 1, an owned store and 512 MiB heap. Its start recorded
12.4566 GiB free at 11:19:25 UTC; it exited 0 at 11:20:20 UTC after 54.5 seconds.
No repository lock resolution changed. Normal producer preparation had not run.

The guard for the first normal build/typecheck recorded **6.8536 GiB free** at
11:20:43 UTC, below the required 12 GiB. It threw before invoking Turbo or a
compiler. PRIMARY was released immediately to the parent before this evidence
closure. No further heavy start or memory query ran. The retained attempt and
parser records are under `executor/.artifacts/historical-qualification/`; their
hashes are in the input receipt. Preserve this worktree and its owned setup.

The later source review added exact legacy copies, duplicate-ID ambiguity
fences, request-index byte accounting and a real-codec Claude textual-identity
fixture. The parent confirmed the existing permitted-descriptor contract:
question IDs/answer-map keys, headers, question text, titles and ordinary option
labels/descriptions remain exact. Only response/default/value payloads and their
structurally correlated copies are withheld. Claude uses question text as the
ID; this does not warrant renamed IDs, cosmetic descriptor redaction or blanket
refusal. No concealment guarantee applies to wording embedded in identities.
An opaque payload cannot escape masking by being called a descriptor. This is
not whole-message confidentiality, retrospective classification or full fidelity.

## Remaining qualification prerequisites and commands

A new explicit PRIMARY handoff is required before resuming qualification. Work remains
in this checkout. Prerequisites: an owned Node 22 interpreter, pinned pnpm 10.22.0,
the already prepared owned frozen public dependencies and normal committed
engine-producer preparation, the verified original object reference, and an explicit owned
synthetic `DATABASE_URL`/artifact directory. No copied sibling dependencies or
outputs. Check/reserve host capacity at handoff; do not poll memory.

After dependency preparation, run sequentially from `executor`:

```powershell
$env:T3_SESSION_IMPORT_REFERENCE = 'C:/Users/ondre/Projects/t3code'
$env:TZ = 'UTC'
$env:NODE_OPTIONS = '--max-old-space-size=5120'
pnpm exec turbo run build typecheck --filter=// --root-turbo-json=scripts/turbo.public.json --concurrency=1
$env:NODE_OPTIONS = '--max-old-space-size=512'
pnpm exec turbo run test:t3-session-import-source --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
```

Use the existing declared `prepare:engine` prerequisite, not a replacement build.
The engine/patch bytes themselves are unchanged; if preparation changes them or
an unresolved package-identity concern appears, include the normal generated
package/strict consumer gate. Record exact source, command, prerequisite, output
and log hashes and every failure. The expired window is not permission to restart.
No changed UI or native component needs a build, screenshot or installed flow.
