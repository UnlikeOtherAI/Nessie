# Historical question privacy qualification

The historical privacy correction passes the requested synthetic original-engine
gates on Maxis. Final public delivery is
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`; tested code/fixtures are
`e6807fca397168348b630dea27b0e2d60b81dbf7`. The intervening commit changes only
three public documentation files. Physical-source admission, original-human
authority, gateway integration and live all-machine parity remain unbound.

## Ownership and exact evidence

Exclusive tool-created worktree:
`C:/Users/ondre/.t3/worktrees/Nessie/t3-7c61670e` on Maxis. Private branch:
`t3/redact-unknown-history`; public branch: `task/redact-unknown-history` in
its `executor` submodule. Bases are private
`95f4253fe37931d728f20a86439d7071e599b9d5` and public
`de04a67455297b1a5ade8fbcd87422f622ff156a`. The private gitlink stays at that
public base for parent review/integration. No PR, main push or subagent.

The [input receipt](2026-11-08-t04-historical-privacy-inputs.json) binds 52
committed public inputs, nine original T3 source files, 421 built engine/importer
outputs, exact job commands/results and 24 retained artifacts. Output-map SHA-256:
`48fde48e1ce8b0404abd8190028310fad3d56df6a9d229ab3a924694968744db`.
Earlier failure records and receipts remain intact. No sibling build output,
parent checkout, provider or personal history was used. UOA services 5199, 5201,
5203 and PostgreSQL 55487 were untouched. ChatterBox discovery had no tools;
coordination went to the designated parent. Unslop was read as requested.

## Preserved and withheld data

The [public contract](../../executor/docs/historical-question-privacy.md) records
original T3 `25bf84ab07f53f141c20239c63e383823a9d5ea0` evidence. Its codecs and
Codex question construction discard masks. No retrospective non-secret
classification is inferred.

The implementation retains complete catalog/session identities and graph,
request/question/item ordering, original schemas and known-public typed values.
Permitted IDs, answer-map keys, question headers/text, titles and ordinary option
labels/descriptions stay exact. Claude uses question text as its ID; that wording
remains visible by contract. This is not whole-message confidentiality or a
claim that identifiers have been semantically proved secret-free.

Unknown initial-answer, option-value/preview and response payloads receive
`[WITHHELD:UNKNOWN_QUESTION_PRIVACY]`; explicit masks retain `[REDACTED]`.
Exact request-linked message/legacy text, feedback and native tool copies are
projected before persistence. Opaque mixed payloads are withheld as a unit;
value-bearing content cannot escape masking by being called a descriptor.
Attachment IDs/types/sizes/order remain while names, MIME text and snapshot
metadata are withheld, including scoped descriptor/context copies. No attachment
bytes are opened or made deliverable by retaining a reference.

Malformed/conflicting masks, missing declared questions, SQL/embedded identity
conflicts, mixed public/private attachment reuse, partial masks on duplicate IDs,
changed duplicate multiplicity and exhausted correlation refuse before inserts.
All-unknown duplicate IDs retain their original positions. Unknown provenance
never permits broad answer-key matching. Currentness, fingerprints, frozen
legacy handling and full catalog ordering are unchanged. The shared live
projector and transport/authority/gateway/native boundaries are unchanged.

## Executed verification

Official owned Node 22.23.1, pnpm 10.22.0, normal frozen public/producer setup,
serial Turbo concurrency one, compilers capped at 5120 MiB and tests at 512 MiB.
The Node ZIP matched official SHA-256
`7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29`; its
executable matched `f8d162c0641dcee512132f3bcf8a68169c7ecb852efd8e1a46c9fec5a0f469ed`
and had valid timestamped OpenJS Authenticode. The runner exported an owned
synthetic SQLite DATABASE_URL, TZ=UTC and the pinned original object reference.

- Normal producer preparation/build/typecheck: 11/11 tasks passed, zero cache
  hits, 156.139 seconds. No diagnostics suppressed or compiler settings weakened.
- Registered import-source gate: 15/15 passed, zero failures/skips.
- Registered original-engine importer gate: 32/32 passed, zero failures/skips,
  45.983 seconds of tests (48.629 seconds total). Five unchanged build prerequisites
  replayed this worktree's own cache; preparation and tests executed.
- Bounded parser and whitespace checks also passed; these are supplementary.

The machine-only supported capture/read interfaces exercised actual original
SQLite migration/hydration, raw destination main/WAL/journal and logical exports,
answer-before-question replay, repeated service-cache reads, bounded exports,
resume/refresh, exact full catalog/item order, opaque/Unicode IDs, lineage and
archived/deleted/empty histories. New cases exercise actual codec-erased questions,
permitted Claude descriptors/textual IDs, copied messages/tools/attachments/context,
legacy answer copies, value canary absence and identity refusals. Currentness,
source fingerprint, generation/revocation races and frozen-legacy regressions
also passed. No code or fixture repair was needed during this execution.

Executed from the public root through the retained runner:

```powershell
pnpm exec turbo run build typecheck --filter=// --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-import-source --root-turbo-json=scripts/turbo.public.json --concurrency=1
pnpm exec turbo run test:t3-session-import --root-turbo-json=scripts/turbo.public.json --concurrency=1
```

## Failures, resource release and limits

The first window's public frozen install passed; its build start was refused at
6.8536 GiB free. That window was released without compiler/Turbo execution.
After a new explicit grant, the first launcher retry failed before Turbo because
Windows backslashes were consumed in NODE_OPTIONS' preload path. The untracked
runner was corrected to forward slashes; the failed log remains. No product
source, test, schema or build prerequisite was bypassed.

Successful job starts recorded 20.07, 18.38 and 18.68 GiB free. Every compiler
entry also checked the >=12 GiB floor; the minimum recorded was 16.57 GiB.
The terminal importer result ended at 2026-11-08T11:52:28Z. PRIMARY was released
immediately to the parent for UOA and cb34 before hash/docs closure. No further
heavy job or memory poll ran. Preserve this worktree and
`executor/.artifacts/historical-qualification/`, including failed attempts.

No native/provider/personal-history, production-authority or gateway journey ran.
The separate packed strict-consumer suite was not rerun for this unchanged engine;
normal generated-package and executor typechecks did run. The original schemas
cannot identify arbitrary uncorrelated prose/summary echoes without interpreting
content or redacting ordinary history. This implementation does neither. Real
comparison must retain every session identity/order and allow only the documented
field-level privacy differences; this is not byte equality or full fidelity.
