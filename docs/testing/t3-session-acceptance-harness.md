# Session acceptance harness

This harness executes bounded comparisons; it does not supply missing production
authority. Live acceptance remains blocked at private `426cafa72642f6addd72712779e3da639bb26084`
and public `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. The existing 97 comparator
fixtures and five pinned original-order checks remain unchanged. New fixture
results must be recorded separately from those historical passes.

## Executable interfaces

All files below are in `scripts/t3-session-acceptance/`.

| Module | What it executes | What it does not establish |
| --- | --- | --- |
| `original-reads.mjs` | `createOriginalReadAdapter` invokes canonical original HTTP/RPC descriptors, decodes through this worktree's normal `@nessie/t3-session-source/contracts`, checks snapshot sequences and exhausts older-settled/history pages. | A supplied transport callback is not physical-source, human or server admission. No endpoint or credential is discovered. |
| `original-reads.mjs` | `createRetainedReadAdapter` invokes the actual built `readRetainedProjection`, `readRetainedSnapshotWindow`, `readRetainedHistoryPage` and original `ThreadStream.buildBoundedThreadStreamSnapshot`. | A locally ready capture is not a published Nessie catalog. This is target-side engine inspection only; using it on both sides is forbidden. |
| `three-source.mjs` | `collectSourcePages` exhausts each independently admitted native inventory; `compareThreeSources` checks original groups and row order against T3/Codex/Claude filters and labelled All sections. | Neither source labels nor provider choices prove original application ownership. An unavailable inventory blocks coverage. |
| `journeys.mjs` | `runReadJourneys` traverses shell, archive, older-settled, each retained family and activity/conversation/work history through API, WebMCP, internal MCP and external MCP. | It does not certify command execution, original client reduction, rendered grouping, history details, assets, streams or tombstones. Those remain separate acceptance obligations. |
| `journeys.mjs` | `createToolReadTransport` maps the registry owner's exact tool/input/result binding to the same canonical operation. | There is no new tool registration or tool-only authority bypass. Binding names and codecs must come from integrated production registration. |
| `journeys.mjs` | `runSourceFilterJourney` clicks the real entry point and four filters using Playwright, waits for the applied filter, then reads ordered source/group/row identities directly from DOM. | Locators and attributes are deliberately not guessed. Actual integrated UI binding and independent expected rendered identities are required. This function does not launch a browser. |
| `coverage.mjs` | `readCapabilityMatrix` derives canonical operation/input/result, finite/stream kind, grant/target, sensitivity and receipt fields from the committed protocol ledger. `assessCapabilityCoverage` checks every delivered operation across UI/WebMCP/internal/external MCP and five scenarios. | A registration, fixture, omitted scenario, unbound operation, missing exact revision or empty delivery list cannot pass. Caller evidence still needs independent review. |

`loadOriginalCodecs` resolves the contracts and Effect installation through this
worktree's executor package. It never installs, builds or borrows another tree's
outputs. Decoding uses the exact exported original schemas; it adds no product
DTOs or second engine. Source privacy projection must happen before these codecs
normalize records. The qualified unknown-value withholding policy remains in
force; it is not a reason to omit history or revive missing-mask refusal.

The HTTP adapter uses protocol header `2`, string query flags and original opaque
thread IDs/cursors. It explicitly disables deferred work and compact/deduped
bodies for this observation, retains each original page and its page-local
positions, and rejects sequence changes, cursor cycles and incomplete tails.
It does not concatenate or reindex inherited history. Full client-reducer and
detail/output verification still requires the original client owner's binding.
Different page sizes/selections are not a full-history equivalence proof.

The older-settled adapter uses the original `before: { settledAt, threadId }`
cursor, limit 50 and optional explicit `projectIds`. A full final page requires
another read. No array is sorted before comparison. The known original Unicode
tie disagreement is still detected, never normalized away.

Each read budget has at most 1,000 operations, 16 MiB of UTF-8 JSON and 45 seconds.
The complete read journey shares one budget across its callers, while each
adapter also bounds its internal pages. Bound exhaustion is incomplete coverage,
not permission to drop old sessions. Real transports must enforce signal/byte
bounds before allocating a response. An abort cannot revoke an already accepted
provider operation; these collectors invoke only reads. The CLI has an additional
hard process deadline. Retained wrappers keep their own callback-lifetime guards.

## Production handoff required before execution

Supply a reviewed in-process composition module to
`node --max-old-space-size=384 scripts/t3-session-acceptance/journey-run.mjs <module>`.
Its exports are harness composition seams, not new service endpoints:

- `openReadJourneys(bounds)` returns `source`, `targets`, `manifest` and `close()`.
  `targets` has `api`, `webmcp`, `internal-mcp`, `external-mcp` in that order.
  Each caller has `producer`, `computerId`, `environmentId`, `physicalSourceId`,
  `upstreamRevision`, `privacyRevision`, exact `watermark`, local `snapshotSequence` and a reader from
  `createOriginalReadAdapter`. `close` releases owned read resources, not sessions.
- `manifest` enumerates all admitted retained identities as
  `{ threadId, deleted }`, with `complete: true`, the same machine/source,
  revision/privacy fields and `{ generation, sequence }` watermark. It must come
  from actual complete admitted capture, not a Home/search/MCP catalog union.
  Deleted identities remain in the existing tombstone comparison; history reads
  must not resurrect them. All nondeleted entries are traversed independently.
- `readIndependentSources(bounds)` returns one record per computer, each with
  ordered `sources: [t3, codex, claude]` observations from independent source
  producers. Each has `computerId`, `source`, `producer`, `availability`,
  `complete`, `watermark`, `contract`, `privacyRevision`, `selection`, and `groups`.
  A group has its original `identity` and `rows`; each row has exact
  `[computerId, source, environmentOrNativeHome, originalId, ...accountOverlay]`
  identity and original projected `value`. Native links remain references in
  values; they do not replace either application identity.
- `readNessieSourceFilters(bounds)` returns `{ producer, computers }`, each with
  `computerId`, ordered `all` source sections and `filters.t3/codex/claude`.
  Section observations use the same shape. The expected original groups must
  come from the original renderer/reducer at the same explicit selection;
  neither side may be sorted to manufacture equality. Split groups require
  their owning reducer before this observation, not generic concatenation.

A different `producer` string only catches obvious accidental reuse. It is not
an attestation. Review the actual dependency graph to ensure source and target
are independent and every lease/transport is canonical. A fixture callback or
JSON authority label can never turn this module into a live qualification.

The actual missing symbols/contracts at this base are:

1. Bound `AdmittedT3SourcePort.withReadonlySource` and
   `RetainedOriginalOwnerPort.withReadScope`, plus revision-qualified full
   installation/root manifest and independent privacy-projected baseline.
   The physical-source worker owns the Windows held reader; this tranche does
   not duplicate it or read a source database.
2. Bound `T3CatalogPublicationPort.publishLocalCapture` and selected-team
   gateway read composition returning the original capture watermark. The
   local wrapper's hydrated destination sequence cannot replace source sequence.
   The exact wire-page journey requires matching local snapshot sequences in
   addition to a common original watermark. If hydration produces different
   local sequences or pagination, the original client reducer/export binding is
   required before semantic comparison; this harness blocks instead of removing
   or rewriting sequence/cursor fields.
3. Independently admitted native Codex and Claude inventory readers with exact
   continuation/history home and account-overlay identity, completion cursor,
   original-human continuity and current revocation. No guessed native endpoint
   or legacy scanner authority is used.
4. Tool owners' exact production registry mappings for `readHttp`/`readRpc`,
   including input/result encoding, current grant failures and bounded streams.
   `createToolReadTransport` refuses absent, wrong-operation or stream mappings
   in its finite read lane.
5. UI owner's actual entry-point roles/names, filter roles/names, loading/ready
   locator, applied-filter attribute, source/availability/group/row identity
   locators and attributes. `runSourceFilterJourney` consumes those reviewed
   bindings at both desktop and 390 px. No selectors are declared implemented.

## Capability and recovery matrix

`readCapabilityMatrix` includes every nonexcluded descriptor, including command,
resource and settings rows. A row without explicit input/result or finite/stream
kind remains `owner-contract-required`. Native operations need their canonical
owner descriptors added to the composition; they cannot be inferred from a T3
provider name. A dedicated worker must not treat an absent T3 ledger row as
permission to invent a native tool.

For **every** delivered operation, coverage requires independently reviewed live
records for **UI, WebMCP, internal MCP and external MCP**, each with success,
denied, revoked, same-operation retry and reconnect. Each execution record names
the canonical operation, kind and exact 40-character revision. The evaluator
does not authenticate self-reported evidence and always leaves parity unclaimed.
An unavailable surface remains open; it is not an exempt passed capability.

| Criteria | Canonical operation family / owning surface | Executable acceptance and remaining journey |
| --- | --- | --- |
| P01–P05, P22–P23, P28, P31 | Computer/Dev Sessions, original shell/archive/family/older-settled/history, native source inventory | New read and source-filter journeys plus existing 14-surface comparator. Full installation coverage, original groups, cold links, tombstones and legacy histories need actual bindings. |
| P07, P11–P14, P18–P21, P37 | Original launch/dispatch and receipt reconciliation | Capability matrix tracks canonical command fields. Disposable live create/send/queue/steer/stop/fork/rewind must observe original command IDs and separate admission/provider/completion states. No personal mutation is authorized here. |
| P08–P10, P29 | Original history/detail and subscribeShell/subscribeThread/command-output/wait | History read journey is authored. Replay, concurrent output, pruned/future cursor, slow reader and disconnect require original client/reducer + bounded stream handles; finite JSON calls cannot substitute. |
| P15–P17 | Original requests and canonical secret save/use/delivery | Exact field/choice IDs, competing responses, declined/stale/unknown delivery, canonical save retry and synthetic-canary absence require T13. No raw personal secret input or history harvesting is allowed. |
| P24–P27, P32–P34 | Original attachments/resources, workspace/review, terminals, preview/device/voice/schedules | Use owning resource receipts and bounded resource handles. Actual byte/range/cancel/revocation and native dependency paths remain unbound. A tool registration is not execution proof. |
| P02, P06, P30, P35–P38 | Mounted protocol, owner handoff, alerts, exclusion/authority and signed runtime | Cross-team/wrong-environment, fresh same-person admission, revoked stream/bytes and protected signed launch remain mandatory owner journeys. Source metadata cannot establish custody; no excluded statistics/usage surfaces are added. |

Read-only retained comparison never uses `t3_thread_read`: its child-result read
can acknowledge delivery. The baseline MCP inventory continues to use only
environment/list reads and explicitly does not prove archives or retained
coverage. No personal histories, IDs, titles, queries, values, raw errors or their
hashes are printed. Reports contain fixed classifications and aggregate counts.

## Focused qualification

Only after the coordinator grants the serial window, run from this assigned
worktree on Maxis:

```powershell
node --max-old-space-size=384 --test --test-concurrency=1 scripts/t3-session-acceptance/compare.test.mjs scripts/t3-session-acceptance/adapters.test.mjs
node --max-old-space-size=384 scripts/t3-session-acceptance/original-order.mjs C:\Users\ondre\Projects\t3code
node --max-old-space-size=384 scripts/t3-session-acceptance/run.mjs
node --max-old-space-size=384 scripts/t3-session-acceptance/journey-run.mjs
```

Both no-binding CLI invocations must exit 2. Their fixed blockers are
`missing-producer` and `missing-journey-bindings`. Exit 0 from a supplied binding
means only the bounded observations matched, never full live parity.

`original-codecs.test.mjs` is a separate gate requiring this tree's normal built
package. Before it runs, the coordinator must grant preparation/build resources;
use the public normal source-package Turbo prerequisite, concurrency 1,
compiler at most 5120 MiB, then tests at most 512 MiB. No dependency installation
or compiler is hidden in a test. The actual-engine retained-reader journey also
needs the owned normal executor build and real admitted ports; do not borrow
sibling outputs or replace its producers with success callbacks.

No root package, Turbo, UI registration or submodule pin hunk is needed for the
builtin scripts. Browser journeys remain local/headless and outside CI. The
public executor source is unchanged by this tranche. Final manual evidence must
record host/revision, real entry point, exact selected source/filter and observed
success/recovery; changed UI screenshots belong to the UI owner's PR evidence.
# Integrated builtin verification

On Maxis, 8 November 2026, private integration
`ed66ff51f882f6e841baeb9de64d4e2ddbe24dd5` ran the combined comparator and
adapter tests with Node 24.19.0, heap 384 MiB and test concurrency 1:
**125 passed, zero failures or skips**. The five pinned original-order checks
also passed against Git object `25bf84ab07f53f141c20239c63e383823a9d5ea0`.
The no-adapter CLI returned `missing-producer`, Node exit code 2, as required.
No original-codec package, engine, browser, provider or live-source gate ran.
These results qualify the bounded harness fixtures only, not live session parity.

