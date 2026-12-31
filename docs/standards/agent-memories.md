# Agent memories — the Memories view and the memory service connection

**Scope:** remember.ninja pairing, local Windows pipe relay, source-authorize callback, Memories UI/API, learned recall & admission, team practices, save-check & unfollowed-wish tracing, replaced/standing/preference/local memories, original message indexing.
**Gate:** `test:remember-protocol` (`@nessie/memory`, `@nessie/worker`, `@nessie/api`), `test:local-memory`, `admin test:e2e:local-memory`, `admin test:e2e:agent-memories`; `packages/memory/test/save-check.test.ts`, `consolidation-candidates.test.ts`, `consolidation-writes.test.ts`, `worker/test/db/local-personal-*.test.ts`, `standing-facts-recall.test.ts`, `memory-gating.test.ts`.

## Home and doorways

- **Memories view:** `/admin/agents/:agentId?tab=memories` (Advanced → Memories, renders `AgentLearningPane` without Designer; built-in agents keep supported tabs only; Documents & Knowledge Finder have no switch).
- **Connection page:** `/admin/apps/integrations/memory` (slug `memory`, AI group) shows pairing state + **Check connection**. Memories view omits connection state.
- **Boundary:** remember.ninja stores/embeds/ranks learned memories via `@remember-ninja/learning` (always bundled; remote pairing optional). Nessie keeps no duplicate learned store and owns authorization ([disclosure-boundaries.md](disclosure-boundaries.md), [team-model.md](team-model.md#the-team-is-the-data-boundary)).

## Pairing

- **Env-only pairing (`loadRememberConnection`):** `NESSIE_REMEMBER_URL` (HTTPS origin, sole switch), `NESSIE_REMEMBER_SECRET` (≥32 chars), `NESSIE_API_PUBLIC_URL` (pinned in `infrastructure/compose/docker-compose.prod.yml`; secret via `set-remember-secret.sh`). Remember mirrors `RN_LEARNING_NESSIE_ISSUER`, `RN_LEARNING_AUDIENCE`, `RN_LEARNING_SECRET`. Unset = disabled; partial/malformed = throws at API & worker boot naming the variable only (never value).
- **Signed requests:** `signLearningToken` (`@remember-ninja/learning`), typed by purpose (`context`, `maintenance`, source request, source decision). Calls use pinned `safeFetch` and refuse redirects; Nessie never sends `seal` or source-`maintain`.
  - `X-Nessie-Memory-Context` (30 s): `binding` = UOA subject/org/team/credential epoch, local org & selected team, agent, destination (`knowledge:<agentId>` or `channel:<id>` + `runId`), exact body hash.
  - `X-Nessie-Memory-Maintenance` (edits' fence, no person): external UOA `organizationId`/`teamId` (never local UUID), `endpoint: fence`, review/epoch event, exact body hash; refuses missing cohort ownership before signing.
- **Cohort:** every memory belongs to org + team + agent; shared team roles (`knowledge`, `experience`, `procedure`, `template`, `example`) are readable by every agent in that team.

### Same-machine development pairing

- Windows dev only (`pwsh` ≥7.6, same user account); setting local pipe vars outside Windows dev fails config load. Relay forwards encrypted bytes only to `127.0.0.1:<port>` (Maxis: Remember TLS `18481`, Nessie callback TLS `18482`; IP SAN `127.0.0.1`). Callback: `POST /api/internal/remember/source-authorize` (5 s timeout, rejects redirects).
- Env (same in relay, API, worker, CLI): `NODE_ENV=development`, `NESSIE_REMEMBER_URL=https://127.0.0.1:18481`, `NESSIE_REMEMBER_LOCAL_PIPE=<fresh GUID>`, plus `NESSIE_REMEMBER_LOCAL_CA_FILE=<abs PEM path>` (pipe-only trust).
- Start `./scripts/remember-local-pipe.ps1` (first-instance pipe, protected owner DACL denying network logons, reads no HTTP); verify via `node packages/memory/dist/remember/pairing-check-cli.js` (exit 0: `paired with` or `None configured`). Stop clients before Ctrl+C.
- Gate: `pnpm --filter @nessie/memory test:remember-protocol`.

### The pairing check

- `checkRememberPairing` (`packages/memory/src/remember/pairing-check.ts`): probes `health` via `createRememberClient().probe` (`MEMORY_PAIRING_PROBE`, no person/writes). Deploy (`redeploy.sh` → `verify_memory_pairing`) fails on broken pairing, logs & passes on unreachable service.
- `POST /api/v1/agents/memory/connection/check` (**Check connection**): runs `health` (`memory.read`) + `writeHealth` (`memory.write`) separately as caller (no memory created). Statuses: `not_configured`, `identity_required`, `not_paired`, `refused`, `unavailable`.

## The one gate

- `resolveMemoryReadableScopeKeys` (`api/src/services/memory-gate.ts`): runs `resolveAccessibleScopes` as caller in selected team → `channel:<id>`, `project:<id>`, `team:<id>`, `organization:<id>`, `user:<id>`. No memory-specific permission exists.
- Search/card pass `filters.scopeKeys` (filtered before ranking); inspect/correct/forget call `materialise` → source callback.
- Team boundary re-applied on return: mismatched cohort UOA refs, other users' personal memories, sourceless/keyless memories, or revisions with any unreadable source are dropped. Card entries carry no cohort (bound by Remember keyed team read).

## What a person can do

| Action | Route | Contract |
| --- | --- | --- |
| List / search | `GET /api/v1/agents/:agentId/memories?scope=personal\|shared` (`query`, `cursor`, `limit`) | `limit` ≤100; opaque `cursor` (no totals; independent URL cursors/page trails/sizes for saved prefs vs learned). Personal page 1 leads with 4 card slots (`form_of_address`, `language`, `tone`, `answer_format`, team-wide), then gated card entries, then learned. Shared includes shareable lessons from other agents (marked). |
| Inspect | `GET …/memories/:revisionId` | Full text, kind, state (`candidate` for draft), readable named/linked sources (`describeMemorySources`). |
| Correct | `POST …/memories/:revisionId/revisions` | Fence + `admit` with `expectedRevisionId`; saves unverified draft (never activates; thought stays live — activating a correction must update thought atomically). |
| Forget | `POST …/memories/:revisionId/forget` | Retires Nessie thought **first** (`forgetThoughtOfRecord`: `deleted_at`, `remember_admission: forgotten`, keyed by `nessie-thought:<id>` / `thoughtRecordId`), then forgets whole remote record (every version). Scoped to matching org/team/agent (string card slots belong to global personal cohort). Malformed thought IDs retire nothing. Retry finishes partial failures. |

- Write gate (`memoryCohortWritable`): own personal memory = self; team memory = agent Save authority (`resolveAgentEditAuthority`) + same agent. No approval step.

## The per-agent switch

- `Agent.memoryEnabled` (default `false`; `GET`/`PUT /api/v1/agents/:agentId/memory`, Save authority): gates Remember recall/admission and local procedure/template/example capture + auto index suggestions. Memories view and ordinary Thoughts pipeline (fact/episode capture, thought recall, explicit reads) run regardless.

## The source callback

- `POST /api/internal/remember/source-authorize` (bypasses session middleware; self-authenticated):
  - **Remember proof:** `X-Remember-Source-Request` (`verifyRememberSourceProof`), ≤30 s old, bound to shared secret, issuer, request hash, and subject.
  - **Original authority:** opaque `grantId` ends `.uoa.<assuranceCredentialId>`. Resolves `User.uoaSub` and consumes exact encrypted original via human-authority factory (missing/revoked/expired fails; no local mirror or later login fallback). Local org/team must match external refs; learning writes match run's immutable original capture (final receipt check fences withdrawal).
  - **Decision (`decideMemorySources`, `signRememberSourceDecision`, 30 s):** returns readable sources/revisions in matching cohort; `mayForget`/edit `admission` for `memoryEditGrant`/`memoryForgetGrant`; active supported `admission` for `memoryLearnGrant` (requires `runId`, matching cohort, all sources readable, no Save authority; marks own personal pref explicit); `mayProcess` for configured `jina` processor. Pairing probe returns allow-nothing decision. Stateless (no grant/replay table, no consent table).

## Learned recall and admission

- Worker creates `ExecutionDependencies.learnedMemory` via `loadLearnedMemoryService` (null if URL unset; fatal if partially set).
- **Who asks (`runMemoryPerson`):** acting person + turn's UOA session identity where it equals `Team.externalTeamId` (else skipped).
- **Recall (`recallMemories`, `worker/src/run/execute/learned-recall.ts`):** parallel keyed `card` + `discover` beside thought search under `LEARNED_RECALL_BUDGET_MS` (800 ms; continues without on timeout). Sends `filters.scopeKeys` (room contained scopes for auto; reach minus other private rooms for `memory_search`) + `queryVector` (`loadQuestionVector`, else Remember embeds). `LearnedMemoryService.cards` is a read-through cache validated every read.
- **Gate:** 4 card slots load in any room (add no sink scopes); other card entries require all sources in sent scopes. Discovered `recordId` `nessie-thought:<id>` uses thought's live/team/agent/audience/lineage containment (enters sink). Unplaced discovered memories are dropped on auto recall (allowed in `memory_search` inside sent scopes). Team boundary re-applied.
- **Context (`memorySectionBudgetTokens`, `worker/src/run/execute/memory-budget.ts`):** `240` (≤32,768) / `480` (≤98,304) / `900` (>98,304) tokens; verified by `test:prompt-budget`. `packMemorySection` packs whole entries (≤220 chars, `[memory <id>]` intact): 5 newest wishes lead (later wishes before procedures/facts only while wishes <½ budget), card slots, procedure index lines, thoughts & learned alternating by rank, standing facts last. Dedups against recalled thoughts; only fitted items marked injected. Agent-managed views emit one group per memory ([working-context.md](working-context.md#recalled-memories)).
- **Use & applied (`thought_recalls`, keyed by `run_id`):** reports `use` (`retrieved` auto / `selected` search) fire-and-forget. `memory_search` calls `markRecallsReferenced`. `markRecallApplied` records once per `(run, thought)` on body read (`memory_read`/page/search body — never index alone), reply `[memory <id>]` citation, or Agent-managed keep (`recordKeptMemories`); bumps `thoughts.applied_count` and stores `remember_revision_id`, `remember_bundle_hash`. Parallel tool calls in one run lock rows in deterministic `thought_id` order (`bumpThoughtAccess`, `markRecallsReferenced`/`markRecallsInjected`, and `lockRecallApply` on sorted `thoughtId`s) and resolve concurrent applies to `{ fresh: false, recallId }` rather than misreporting live memories as withdrawn.
- **Outcome (`recordRecallOutcome`, applied only):** `pass | fail | unknown`. Sources: verifier (`PUT /api/v1/agents/thoughts/recalls/:id/outcome`, super-admin), Jev `correctsPreviousReply` (`fail` only), 👍/👎 on `postedByRunId` (removing thumb withdraws nothing), `terminal` failed/cancelled (`fail`). Later `fail` replaces `pass` (updates `passed_count`/`failed_count` atomically; cannot be erased). Legacy `user_signal` route (`PUT /api/v1/agents/thoughts/recalls/:id/signal`) unused. Worker reports terminal/next-turn applied outcomes via `reportLearnedUse` (`kind: 'outcome'`, `mode: 'production'`, fire-and-forget; eval harness uses `mode: 'evaluation'`, `reason: 'verifier'`).
- **Ranking (`match_thoughts_in_scopes`, `packages/retrieval/src/fusion.ts`):** fused score × use prior `1 + 0.05·min(1, ln(1+applied+passed)/ln 11) − 0.05·failed/(applied+passed+failed+1)` (±5%) × recency prior `0.95 + 0.05 / (1 + days/100)`. `searchThoughtCandidatesInScopes` preserves rank order after join. Cosine floor `THOUGHT_FLOORS`: `0.60` for `jina-embeddings-v3`.
- **Admission (`admitWaitingMemories`, `worker/src/run/memory-admission.ts`):** consolidation marks `remember_admission: pending`, `remember_asker_id`, then fences + admits as asker (`uoaIdentity` required in job payload) with `runId` + `learn` grant. Preferences → personal cohort w/ `cardSlot` (no agent); else agent shared cohort. Memory refusal retries up to 5× (then stays Nessie-only); service/auth outage stops batch without counting. Admitted strictly under filing run's asker delegation.

## Team practices

- Shared agents nominate `procedure | template | example` via `memory_save` or post-run extraction with `teamPractice: { title, applicability, examples }` + `kind` + Markdown `content` (no audience/evidence IDs). Cap: 4 distinct/run across both paths; unassessed nominations expire after 24 h (releasing key).
- Consolidation reserves run once with private filing plan (note: after 30 s, duplicate delivery may file deterministic episode; late extraction discarded). Room memories + episode commit in 1 tx; nominations + review job commit together before clearing plan. Retries cannot repeat extraction/filing/admission/counts. Only observed tools referenced in `Steps` enter approved practice. Direct capture cannot write team/project/org memory; private Agent Store stays agent-only ([learning.md](disclosure-boundaries/learning.md)).
- Published shared `Thought` strips channel/project/thread/message/requester/run/tool-call IDs. Remember admission verifies exact entry hash vs private review receipt, cites team `Thought` as artifact. Agent Store excludes practices & drafts. No in-place edit or Remember draft; corrections require fresh proposal + approval after reading current version. Forget available (replay cannot restore).

## Before a memory is saved

- `memory_save` (`saveCheckedMemory`, `worker/src/run/pa-tools/memory-save-check.ts`) calls Jev directly (`checkMemorySave`, `packages/memory/src/save-check.ts`, ~`$0.00003`; avoids `createAdmittedRunDecision` system prompt) against ≤20 held items (named first; never another `subject_user_id`): `heldPreferences` or `loadHeldMemories`. Saves within one run execute serially.
- **Jev ≥0.9 verdicts:** `same` → keep held as newest (agent re-sends w/ `replaces` if richer); `replaces` → keep both, return old ID, ask agent; one-turn-only wish w/ no match → hold save, prompt confirm/re-send; doubt/timeout (4 s)/fail/too long/no evaluator → save normally. Retained source accepts superseded exact text only if replacement audit names this run, agent, successor (original hash/team/audience/lineage/forget checks remain).
- **Explicit `replaces`:** retires old row in same tx under lock blocking Forget. Skipped (kept intact) when: unattended, different conversation, `isWidenableKind` mismatch, kept in Remember, Jev sure `not_theirs`, or Jev sure they coexist (re-send settles).
- **Audit & post-run:** `thought_audit_logs` records `save_checked` (IDs/choices/probs/outcome, no text) and `replaced`. Held memories returned by ID only (`memory_read` enforces access & source). Post-run (`checkConsolidationWrites`, `packages/memory/src/consolidation-check.ts`) checks ≤5 held: sure `same` + embedding match refreshes (`mergeFromCheck`); sure `separate`/`exception` blocks `decideMemoryMerge`. Skips card slots, learned docs, episodes, two-person or cross-agent/cross-convo wishes.

## When a saved wish was not followed

- `traceUnfollowedMemory` (`worker/src/run/pa-tools/repeated-ask.ts`) inspects `previousReplyRunId` recall receipt when Jev flags complaint: `not_shown` (missed/evicted) vs `not_followed` (shown/searched/read but ignored). Skipped if Jev unsure, prior msg not this agent's reply, pre-save, schedule/delegated/ticket/personal-plan, or recall-floor exclusion.
- Records once per message in `asked_again` (`recordAskedAgain`), logs & reports `saved_memory_<cause>` (IDs/codes only, no text). From 2nd complaint in 30 days, agent offers report card ([nessie-support.md](nessie-support.md)).

## Replaced memories

- Consolidation extraction receives `existing` (≤10 recalled) and names changed items in `supersedes` (`ExtractedConsolidationCandidate.replaces`; only shown IDs accepted). `decideMemoryMerge`/`supersedeMemory` set `deleted_at` + `superseded_by` (keeps text, removed from recall/search/merge/admission).
- `memory_search` with `history: true` lists ≤5 replaced versions newest first (`worker/src/run/pa-tools/memory-history.ts`) via exact-read gate (`recallMemories` w/ `replacedVersion`). Forgotten versions and their ancestors are hidden.

## Standing facts about the person asking

- Extraction (`BASE_INSTRUCTION`, `worker/src/run/memory-candidate-extraction.ts`) emits `subject: person` candidates; `planMemoryWrites` sets `memoryMetadata.subject_user_id` only when citing exactly one human.
- `recallStandingFacts` (`worker/src/run/execute/standing-fact-recall.ts`): keyed read of `STANDING_FACT_KINDS` (no episodes/decisions/card slots), newest first, ≤`MAX_STANDING_FACTS` (20), only for matching subject & auto recall (never `memory_search`), passing search row/team/lineage gates. Packed last in remaining budget as `About the person asking: …`; only shown facts enter run sources (`retrieveRunRecall`); writes no `thought_recalls` row and refreshes no access time; skips duplicates of search/Remember results.

## How a person wants to be answered

- `memory_save` (`kind="preference"`) is loaded from start for live-person turns (`startup-tools.ts`, `buildMemoryToolsBlock`).
- `recallStatedPreferences` (`worker/src/run/execute/personal-preference-recall.ts`): keyed read (no search/embedding), newest first, up to 12 (or block budget), packed first under "The person asking told you how they want to be answered…". Applies to every agent (ordinary DM, PA, built-in, rooms); skipped on unattended turns and personal ChatGPT plans.
- Scope = saving conversation (private DM → any private chat w/ that agent; room → that room for that person only); checked via `explicit-personal-thoughts.ts` (skips team channel root) + recall floor; per-agent (`captureThought` dedup compares agent, room, live first source). Newer wins when `replaces` omitted.

## The budget

- Zero generative calls or new grants for recall. Save may cost 1 Jev call (~`$0.00003`); standing facts = 1 keyed read (no embedding); search/discover ≤1 query embedding (0 if supplied); card = revision-cached keyed read; use reports fire-and-forget.

## Not built here

- Memories view for built-in agents (`isAgentAccessibleToActor` closes operational reads).
- Cross-agent personal-settings memories list.

## Tests

- `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:remember-protocol --filter=@nessie/memory --filter=@nessie/worker --filter=@nessie/api --concurrency=2` (hosted test encryption ring): `packages/memory/test/remember-maintenance.test.ts`, `remember-connection.test.ts`, `api/test/agent-memories-routes.test.ts` (`api/test/remember-stub.ts`), `api/test/agent-memories-team-boundary-db.test.ts`, `api/test/agent-memories-forget-db.test.ts`, `worker/test/db/memory-learned-recall.test.ts` (`worker/test/db/remember-fixture.ts`).
- `DATABASE_URL=… turbo run test:local-memory` (API + worker), `@nessie/admin test:e2e:local-memory`, `@nessie/admin test:e2e:agent-memories` (`AGENT_MEMORY_EVIDENCE`, `AGENT_MEMORY_PHASE=before`).
- Unit/DB: `packages/memory/test/save-check.test.ts`, `packages/memory/test/consolidation-candidates.test.ts`, `packages/memory/test/consolidation-writes.test.ts`, `worker/src/run/execute/context-memory-blocks.test.ts`, `worker/src/run/execute/memory.test.ts`, `memory-index.test.ts`, `worker/test/db/local-personal-saved-again.test.ts`, `worker/test/db/local-personal-preference-recall.test.ts`, `worker/test/db/standing-facts-recall.test.ts`, `worker/test/db/memory-gating.test.ts`.

### Published learning from the Agent Store

- Install with `includeLearned` files under new agent in selected team (shared → team audience; private → home DM), marking `memory_origin: agent_store_install` + listing/version/item refs (agent-restricted, no private lineage). Unique source-item identity per installed agent incl. retired rows (**Load the rest** retries without duplicating/resurrecting; loaded count includes forgotten). Admission cites published item artifact rooted in version under seed's current audience.

## Explicit local personal saves

- `store=local` list on Memories pane covers `memory_origin=agent_memory_save` (prefs, facts, procedures saved in private chat; excludes operational episodes & public rooms), using immutable `local.<Thought UUID>` revisions (`≤100` readable/page, skips denied without shortening page).
- List/read/correct/forget require exact requester, personal/private-chat audience, saving agent, selected team, original raw-human message/run/channel, and live access to every source (joins `source_run_id` to saving agent before 25-row pagination; personal-home exception requires explicit selected tenant team matching room team & org).
- **Correction:** creates new Thought (unchanged lineage + supersession link, no inherited embedding, no learning/admission) & atomically retires prior + same-message auto copies + consolidation derived from runs that received it (keeps independent identical prose; content-free run tombstones block delayed consolidation). **Forget:** soft-retires + actor audit; linked remote IDs cannot bypass Remember authority (disconnected refuses; linked local ID may finish a prior failed remote Forget via its forgotten tombstone).
- **Auto recall (explicit local facts):** raw-human turn in canonical single-human ordinary Agent DM only, ≤5 newest facts (ID-tiebreak), excludes shared rooms/background/foreign authors/project-write & private-checklist floors; independent of `memoryEnabled`. Dedups against semantic/Remember (5-item total, 220 UTF-16 char cap). Saved procedures stay unverified index lines requiring `memory_read`.

## Original user-message indexing

- Incoming raw user messages index verbatim w/ embedding & source IDs (no generative metadata/reasoning); summaries keep enrichment; post-run consolidation extracts durable memories. Raw messages denote what was said (never completed work). Ordinary recall excludes raw copy of current request before admission/logging (stored copy & exact-ID reads kept).
- Guide encourages focused `memory_search` (batch ≤3 independent questions; skip self-contained), labels derived summaries & shortened previews, and directs `memory_read` (UTF-16 offsets, 4,000-unit pages, `nextOffset` respects emoji surrogate pairs, checks current source grant per page). Empty lexical-only search vs zero searched sources reported distinctly.
