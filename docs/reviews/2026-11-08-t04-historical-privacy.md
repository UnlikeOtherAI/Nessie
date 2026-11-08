# Historical question privacy source checkpoint

Public `f36f983d92224921d6166229c85b8447593e50da` replaces the missing-mask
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
original schemas and explicitly public typed values. Unknown question text,
defaults/options and answers receive `[WITHHELD:UNKNOWN_QUESTION_PRIVACY]`;
known masks retain `[REDACTED]`. Exact request-linked asynchronous messages and
native tool copies are projected before persistence. Attachment references retain
IDs, types, sizes and ordering while names/MIME/snapshot metadata are withheld;
same-thread descriptor/context copies receive the same projection. No bytes are
opened. Original codecs validate projected data again.

Malformed/conflicting masks, missing declared questions, conflicting embedded
request or SQL/payload identities, conflicting public/private attachment reuse
and exhausted correlation still refuse before inserts. Unknown classification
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
three changed TypeScript modules and four fixture modules at 384 MiB, and
`git diff --check`. The probe imported/executed no product module or test.
No install, compiler, typecheck, Turbo, database, native or provider job ran.
The first commit attempt lacked a Git identity; the successful commit used the
existing repository author identity with command-local Git options. No global
configuration was changed.

Authored and registered, but unrun: actual original-codec persisted questions;
destination SQLite tables and main/WAL/journal bytes; original event order,
replay, bounded export and repeated service-cache reads; resume and refresh;
native tool/message copies, file/image descriptors and copied context metadata;
exact complete catalog and ordered item comparisons; public values, missing or
conflicting provenance, repeated IDs and bounded metadata association.

## Requested bounded qualification window

Request PRIMARY only after the parent coordinates release from UOA. Work remains
in this checkout. Prerequisites: an owned Node 22 interpreter, pinned pnpm 10.22.0,
fresh owned frozen public and engine-producer dependencies prepared by the normal
committed scripts, the verified original object reference, and an explicit owned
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
and log hashes and every failure. The window request is not permission to start.
No changed UI or native component needs a build, screenshot or installed flow.
