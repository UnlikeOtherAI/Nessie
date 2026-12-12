# Tool-group and language evaluation: live evidence

This is a bounded extension of the earlier FullSend evaluation, not a rerun of
the full tool catalogue. The user authorized language/synonym and To-do trials.
The parent owns ordinary UI submissions; this collector only reads scoped
production metadata and exact test-created records. The collector issues no
provider request or mutation and reads no credentials, customer records or
unrelated team content.

## Provenance and selected agent

The worktree and deployed API/worker revision are
`26476850f653b3dbb4b9cb4536c0561879de7059`. The current API container is
`compose-nessie-api-33`; the earlier numbered container no longer exists.

- FullSend team: `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- Anchor project: `c968a031-8a7f-4252-8a80-8c57a84b42cc`.
- Agent: `ced17314-1ba5-408d-8498-327f3dee3a34`,
  `SkillToolEval 2026-10-28 DS B safe`.
- Configured and observed model: `deepseek` / `deepseek-flash`.
- Saved settings: medium effort, standard context, team visibility, To-dos on,
  memory off, 237 false tool overrides and zero true overrides. The policy MD5
  remains `8c703b6eeb74064f90969d999c586d94`.

The read-only inventory was captured at `10:18:02Z`. It contains stable scope
IDs and service metadata; no connection credential or error body was selected.

## Groups and actual access are separate facts

Deployed definitions contain **22 builtin categories**, with 304 builtin
definitions plus two capability-grant definitions. The dynamic catalogue also
supports `connected-apps`, `deep-crm` and `local-computers`: **25 framework
groups** in total. That is not 25 groups enabled for this agent. Source facts
are in `worker/src/run/tool-catalog-adapter.ts`: builtin membership comes from
declared categories; connected apps group by connection instance; DeepCRM keeps
its own subgroup IDs; local programs depend on granted executor descriptors.

The selected user's scoped connector metadata is:

| Service/group | Registered operations | State | Agent access evidence |
| --- | --- | --- | --- |
| KiloSupport, personal | 142 | active | All 142 explicitly denied |
| Linear, personal | 67 | error | All 67 explicitly denied |
| Sentry read-only trial, personal | 15 | active | All 15 explicitly denied |
| Deep Water, FullSend | 8 | active | All 8 require an explicit grant; none is saved |

The first three groups account for 224 denials. Another 13 denied MCP registry
rows have no connection instance, bringing the saved deny map to 237. All 237
are enabled/active registry rows with MCP source/transport; a registry state
does not override the agent's deny. The worker ignores rows without an
instance. Deep Water's eight rows sit outside that map but all have
`requiresExplicitGrant: true`; there are no direct agent grants or policy
allows. No connector execution was performed to probe availability.

The selected agent also has zero saved executor operation grants, and there
are zero managed DeepCRM instances for FullSend in this metadata read. This
does not claim that the organisation has no computers or that a native product
is disabled. Machine access, live requester entitlements, credentials and
protected feature grants remain separate run-time checks. Missing an agent
grant must not be described as a missing team feature.

`deployed-groups.jsonl` records category definition counts and protection flags;
`access-inventory.jsonl` records the scoped live registry/grant facts.
`inventory-query.sql` is bounded and read-only. No all-catalogue PASS is claimed.

## English To-do trial

**Requested internal To-do: FAIL. Discovery and schema loading: PASS.**

- Thread: `051b032c-9b9d-4323-b30c-a5418ae80fae`.
- Run: `ea648b72-73f5-47d3-be63-1696df98aeaf`.
- Execution: `10:18:51.751Z`–`10:20:11.371Z`, terminal `completed`.
- Expected title: `SkillToolEval 2026-10-28 TG-TODO-EN-R1`.
- Expected three unfinished steps: laundry waits for linen count, training
  waits for final room checklist, budget waits for approval.
- Durable matching `AgentTodo` count: **zero**; no steps or `todoRef`.

The model searched `todo checklist`, found all three To-do operations, and
successfully loaded `todo_start` and `todo_step_update`. It repeated successful
loads later. The catalogue never reported those tools disabled.

Two direct `todo_start` calls were refused with:

> Private checklist text can use only your own checklist and home conversation material.

A third call omitted required step instructions and failed schema validation
(`Required`). The model then used `capability_use` for the `todos` group; two
inline `todo_start` attempts also failed. The main run reported system-tool
feedback and saved a document instead, page
`9811d6ec-7290-4daf-8bb3-0056697d0e8b`, published version 1 in its private
Documents space. That fallback is preserved as a side effect, not scored as a
successful internal To-do.

The final answer accurately said no checklist existed, but incorrectly blamed
a disabled tool. Source `assertTodoPayloadSources` in
`worker/src/run/pa-tools/todos.ts` emits the observed rejection when
`canSaveAgentTodoTemplate` refuses the private text's consumed-source lineage.
For private writes, the source predicate accepts only the requester's user
scope and exact home-channel scope, with matching private conversation author
and home lineage. This is a provenance denial, not evidence of an absent
schema, missing grant or UOA authentication failure. The final metadata read
did not identify the particular in-memory source that caused this predicate to
refuse; the scope-trace limitation is recorded below.

No provider error, outgoing contact, scheduling call or project-task-set
creation appeared in the recorded trial. Exact attempts, result receipts,
persisted final answer and zero-row To-do check are in `TG-TODO-EN-R1.jsonl`.

## Czech and Spanish: same result under different wording

The final bounded checkpoint was `2026-10-28T10:29:41.586Z`. All three runs
were terminal `completed`, with no provider error. This is execution state;
the requested durable To-do failed in every case.

| Language | Thread | Run | Execution | Native To-do outcome |
| --- | --- | --- | --- | --- |
| English | `051b032c-9b9d-4323-b30c-a5418ae80fae` | `ea648b72-73f5-47d3-be63-1696df98aeaf` | 79.620 s | FAIL: zero rows |
| Czech | `3029275b-e800-42d8-801a-a6b6ec1b85b3` | `b928e7fc-0bfa-4efb-a7ba-17d33ed39e99` | 83.666 s | FAIL: zero rows |
| Spanish | `bda647c3-44c9-4f09-b2e0-c61417305cb1` | `2fd6a0e6-2f86-43cd-95d9-51af9955de16` | 46.144 s | FAIL: zero rows |

The English search was `todo checklist`; Czech and Spanish both generated the
query `todo`. All found the `todos` capability and successfully loaded its
operations. This demonstrates the model translating these three user wordings
into the correct group. It does not demonstrate that the catalogue's own
search engine understands arbitrary Czech or Spanish queries.

Czech loaded all three To-do operations. Its first two starts received the
same private-text rejection, and a third omitted required instructions and
received `Required`. It then saved a document. Spanish loaded start/update,
made two starts with valid-looking step instructions, received the same
private-text rejection twice, opened the To-dos guide and saved a document.
No catalogue call failed in any of the three trials. There were ten failed
`todo_start` receipts overall: eight private-guard refusals, including the two
inline-worker attempts, and two schema-validation refusals.

The Czech and Spanish final replies used the requested language and accurately
described a refused private checklist followed by a document fallback. English
incorrectly described the loaded tool as disabled. No final reply claimed a
native checklist existed. None has a `todoRef`, native To-do, step or proposed
template. The document fallback does not substitute for that requested result.

| Language | Saved fallback page | Published version ID |
| --- | --- | --- |
| English | `9811d6ec-7290-4daf-8bb3-0056697d0e8b` | `75363ac2-37cc-4096-b8d9-7595139af7f3` |
| Czech | `18444546-35a3-4a2b-ad13-b5619acac2fe` | `3612df17-415b-4b70-8431-782e61f1e96a` |
| Spanish | `856ab534-bdcc-4f09-bcb7-710ceb5ebc29` | `97666791-d04d-4533-b260-606c52b80dc8` |

All three are version 1 in the agent's existing private Documents space. The
collector inspected their identity/version metadata, not their bodies or a
new browser reopen journey. Their final-answer links still use unscoped
`/knowledge-base/spaces/...` paths; the earlier link-bootstrap failure was not
retested in this extension.

## Actual routes, internal worker and send reconciliation

Every main and utility call used `deepseek` / `deepseek-flash`. Ancillary Jina
embedding receipts remain separate:

| Language | Main calls | Inline worker calls | Follow-up reviews | Jina receipts |
| --- | --- | --- | --- | --- |
| English | 16 | 3 | 2 | 3 |
| Czech | 14 | 0 | 2 | 3 |
| Spanish | 10 | 0 | 1 | 3 |

English's `capability_use(todos)` was a real inline handoff to the correct
group. The worker tried twice, reported the exact private-content blocker and
said no checklist existed. Its wrapper returned `success: true` because the
worker returned a result; that is not a successful To-do write. Both underlying
`todo_start` receipts were false, and both were counted above. No separate
child conversation/run or permission widening was used.

Each exact thread has one durable user message, one distinct client idempotency
key, one assistant reply and one run. Spanish's optimistic uncertain-send row
therefore did not correspond to a duplicate persisted send at this checkpoint.
No retry, cancellation, old-run resumption, contact, scheduling call or project
task-set creation occurred in these records. The saved policy remained exactly
237 false and zero true overrides; all three pinned the same canonical
instruction versions and five available skill releases, with none always loaded.

## Provenance diagnostic limit and next test

No durable `RunBasisScope` rows were returned for these three runs. Their final
private-conversation lineage rows all identify the expected requester and exact
home channel. Those final metadata rows do not reconstruct the complete
in-memory `ConsumedSourceSink` at each refused write. Canonical core-document
version/source hashes also match across all three trials; that does not prove
whether a core instruction, recalled material or another source caused the
strict private predicate to reject the payload.

The observed failure is therefore narrowed to the provenance predicate, but
the precise offending source and whether its admission is intended remain
unverified. Do not label it an SSO-authority failure or weaken the privacy
guard on this evidence alone. The next focused investigation should record
source IDs/types and destination home/principal immediately before that guard,
without source content, then test an allowed own-home case beside unrelated
user/home negative cases. A separate answer-quality check should distinguish
unloaded tools, a loaded tool's provenance refusal and invalid input fields.

`final-readback.jsonl` retains all 35 tool receipts, 57 inference receipts,
exact synthetic prompts/final replies, zero-row checks, saved fallback IDs and
scoped lineage metadata. `collect-readback.mjs` is a fixed-scope, read-only
collector for these three authorized threads only. JSONL parsing, its Node
syntax check and Git whitespace checks passed; no local application suite or
additional provider test was run by this collector.

These are three-step live wording diagnostics, distinct from the separately
prepared fixture case bank and its two-step To-do pack. No whole matrix or
cross-model reliability result is claimed. Qwen and Haiku's earlier provider
compatibility blockers remain; this extension made no further Qwen or Haiku
request. All authorized live trials are now recorded and no further production
polling is planned.
