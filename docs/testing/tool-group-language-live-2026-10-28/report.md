# Tool-group and language evaluation: live evidence

This is a bounded extension of the earlier FullSend evaluation, not a rerun of
the full tool catalogue. The user authorized language/synonym and To-do trials.
The parent owns ordinary UI submissions; this collector only reads scoped
production metadata and exact test-created records. No provider call, grant,
credential, customer record or unrelated team content is changed or inspected
by the collector.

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
schema, missing grant or UOA authentication failure. The exact pre-denial scope
trace is recorded separately when collected; no broader authority diagnosis is
inferred from the message alone.

No provider error, outgoing contact, scheduling call or project-task-set
creation appeared in the recorded trial. Exact attempts, result receipts,
persisted final answer and zero-row To-do check are in `TG-TODO-EN-R1.jsonl`.

## Remaining bounded trials

The Czech trial was submitted in fresh thread
`3029275b-e800-42d8-801a-a6b6ec1b85b3`, title
`SkillToolEval 2026-10-28 TG-TODO-CS-R1`. Its outcome remains unscored until
terminal model/tool receipts and durable To-do/step records are checked. The
Spanish trial has not yet been recorded here. A new provider failure stops
further live submissions; old failed runs are not resumed.

The separately prepared 25-group multilingual fixture matrix is planned/local
coverage. This report does not claim 150 prompts or 900 live model trials were
executed. Qwen and Haiku's earlier provider-compatibility blockers remain; this
extension has made no further Qwen or Haiku request.
