# Current state, verified on 2026-10-12

The September observations are [archived](../../done/2026-09-29-prepared-runs/current-state.md).
The review snapshot used main `96dde695df3a012f4d89622dc0a00769733bccca` and
the parallel revisions below. A post-review refresh checked the PR #1212 merge
at `f93ef848e46f90966dddd8c7e8c9e5a81ddaa5df`. Open branches and merged
source are not proof of deployed behavior.

## Hosted Maxis sample

The read-only audit selected the older **General** conversation, created on
October 9, and excluded the newer **Hey** conversation. Its 40 human-triggered
runs through October 11 included 15 runs with tool calls; all 15 called
`tool_catalog`. Across them, 102 of 205 tool calls were catalogue calls, with
a median of six and a maximum of twelve per tool-using run; sixteen failed.
There were also seventeen executor program-catalogue reads and sixty-six
executor program calls, thirteen unsuccessful.

There were no saved specialists or delegation assignments for Maxis in the
audited state. Across its 58 recorded runs, `delegate`, `spawn_subtask` and
`specialist_delegate` were unused. A single handoff to another agent's chat is
not an isolated helper returning a result to the originating run.

The bound model was `qwen3.8-flash-next-gsq-rco-iq3_s`, Standard context, with
`num_ctx=262144`. The name does not establish the model's parameter count.
The worker image inspected was `2b99cf5bf917382d14ed0f07a18cb1a16ce609a4`.
The sample spans deployments and changes to compact search; it is historical
evidence of repeated discovery, not a controlled comparison of current code.

Calls, inference rounds, schema changes, local prefix reuse and provider cache
misses are different quantities. `search` can work without a capability ID;
`search` followed by `load` may suffice, and several tool calls may share one
inference response. Neither a universal two/three-round minimum nor a miss on
every load is established by this audit.

The parent repeated the scoped read-only aggregate on October 12 and reproduced
40 runs, 15 tool-using runs, 205 tool calls, 102 catalogue calls, sixteen catalogue
failures, median six/maximum twelve, and the seventeen/sixty-six program counts.
The query selects only Maxis and the older thread with `runs.created_at` before
October 12, joins `tool_calls` by `run_id`, and aggregates by run/tool name and
success. It reads no prompt, output or credential fields and runs inside
`BEGIN READ ONLY`/`ROLLBACK` with a 15-second statement timeout. Exact SQL/output
are retained in the audit artifacts; the model reviewers received counts and
source facts, without independently querying production.

## Merged source

| Area | Verified behavior | Remaining gap |
| --- | --- | --- |
| Lazy catalogue | `ToolCatalog` exposes `list/open/search/load/release`; schema allowance is 24,000 bytes and 6,000 estimated tokens; active descriptors are sorted | A fresh normal run does not retain its predecessor's selections |
| Capability directory | `snapshot().instructions` builds an unpaged scoped string with per-brief truncation and a 24 KB guard outside the gateway schema; voice consumes it | Typed `agent-loop.ts` omits it; R1 needs a new bounded/paged projection, not a verbatim insertion |
| Existing automatic loading | Concrete launched executor operations, required context operations and explicit Goal entry are loaded at their existing sites | There is no general September preparation implementation; DeepCRM routing only names IDs and asks the model to load them |
| Crash restore | Checkpoints contain active IDs and reviewed local program sources; programs are inspected again on resume | `restoreRunCatalog` uses a whole-catalog availability fingerprint, so unrelated changes can invalidate the whole selection |
| Local programs | `local-program-catalog.ts` creates operation identities from executor/server/tool/schema and maintains per-run mappings | IDs alone cannot recreate a fresh run's source mappings; ordinary turns do not carry previous source hints |
| Generic workers | `delegate` is isolated and inherits the task lane; `spawn_subtask` persists assignments, reports and interaction/resume | Defaults may expose broad capability discovery unless an explicit projection is supplied; no evidence Maxis chose these tools |
| Capability workers after PR #1212 | `capability_use` and per-run group sessions with crash-surviving working views are now merged at `f93ef848e` | Static planning still misses dynamically inspected local-program groups; exact child discovery projection remains R3 work |
| Product awareness | Compact concepts and live yes/no/partial access facts were merged on October 12 | This neither supplies the exact capability directory nor preloads schemas |
| Working context | Protected assignments/amendments, source gates, durable evidence, fenced views and wire receipts are present | Structural proof is not a completed paired real-model quality/economics gate |
| Conversation history | Ordinary `conversation-window.ts` still uses the stepped 20–39-message loader | Ordinary cross-turn checkpoints from September are not generally delivered |
| Context arithmetic | Nessie's `context-window.ts` still exists; actual configured local windows enter its plan | Do not claim the September upstream arithmetic migration or 0.75/0.5 thresholds shipped |
| Cache key | The current helper hashes model, sorted tool names and first-message content | Equal names/keys do not prove equal schemas, serialized prefixes or backend cache reuse |

> **2026-11-10:** the lazy catalogue's schema allowance is now 64,000 bytes and
> 16,000 estimated tokens, capped at a quarter of the model's context window and
> never below 6,000 tokens; see the dated note in
> [tool-preloading.md](tool-preloading.md#budget-and-release).

Source anchors: `packages/runtime/src/tool-catalog.ts`,
`worker/src/run/tool-catalog-adapter.ts`, `worker/src/run/local-program-catalog.ts`,
`worker/src/run/execute/agent-loop.ts`, `worker/src/run/execute/product-awareness.ts`,
`api/src/services/voice/voice-context.ts`, and
[working context](../../standards/working-context.md).

## Parallel work at the freeze

| Work | Exact revision/status | Consequence for this plan |
| --- | --- | --- |
| [PR #1212](https://github.com/UnlikeOtherAI/Nessie/pull/1212) — local inference and capability workers | Open; `e12d128c60304009fd6d4ba684e22913481f5f4d` | Owns `capability_use`, per-run helper sessions and local transport improvements. Do not rebuild them here |
| PR #1212 dynamic group boundary | Same frozen head | The planner reads static `runCatalogMembers(catalogInput)`, missing dynamically inspected parent program groups. Child program discovery also needs an exact admitted projection |
| PR #1212 test correction | `e12d128c6`, after first reviews at `a5bdd89ae` | Removes the obsolete gate spy/assertion. The earlier stale-test finding is superseded; this rebase did not execute that branch's suite |
| [PR #1197](https://github.com/UnlikeOtherAI/Nessie/pull/1197) — unified browser control | Open; `32832341178db0bd225fa3144823d9ce347cadb7` | Reuse its cloud/executor/Kelpie target and session contracts; no separate browser worker router |
| Platform skills | Local integration branch `codex/platform-skills`, `2b3c0062eb62868990a117d149123c38284497ea`; runtime `f250f92f1a1925a2fe99d6c6e023116623728a9a` | Published metadata and on-demand readers replace the old skill registry/picker proposal; preview approval remained pending in its plan |
| [PR #1228](https://github.com/UnlikeOtherAI/Nessie/pull/1228) — system tool feedback | Open; `5cd190169bd27790e9fed68f35fea6034a4fcb8c` | Its intrinsic feedback operation must survive restrictive helper projections and count toward the mandatory schema reserve |

Refresh these heads before implementation. Integrate through their owners and
the repository PR workflow; no parallel session's worktree is changed here.
ChatterBox was unavailable in this audit session, so these are read-only Git/PR
observations rather than claims that the other sessions agreed to changes.
These branch heads start from different earlier main revisions; none of the
frozen pending heads contains the whole `96dde695d` baseline. Validate integrated
behavior after merging dependencies rather than assuming identical shared code.

## Post-freeze refresh

PR #1212 merged at 01:50:49 UTC on October 12 as `f93ef848e`. Its directory
omission and static dynamic-group planning gap were rechecked at the merge;
R3 now extends merged code rather than waiting for the adapter. This is source
status, not a claim that the hosted worker was promoted or Maxis used it.
PR #1228 advanced to `a2ed41842d00ccfd4c71e5b46745bcd809c81092`, still open;
its later changes affect admin queries/tests and one standards line, without
changing the intrinsic operation/projection contract reviewed here.

A later read-only container check found the hosted worker image tagged
`d4a5c67879a3a4a2d339805333ba8861b2b8e274`, newer than the initial `2b99cf5`
audit image but preceding the `f93ef848e` capability-worker merge. The historical
Maxis counts are unchanged audit evidence; no controlled rerun was performed on
that newer image. Do not infer that Maxis has received or used `capability_use`
merely because its implementation is on main.
