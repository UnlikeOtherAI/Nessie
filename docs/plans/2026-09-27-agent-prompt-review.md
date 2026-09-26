# Agent prompt and tool-loading review

Date: 2026-09-27. Reviewed base: `8afd06cf0`.

Read-only review of the shared runner, Personal Assistant routing, Agent Designer
DM and sidebar, Dashboard Designer, Librarian, delegated research, builtin
schema loading, integration guides, and generated design catalogue. Findings
below are code-confirmed conflicts or loading behavior; their effect on model
answers still needs real-model evaluation. No credentials were accessed.

## Desired behavior

Complete authorized work, preserve accepted choices, and lead with the result
or next required action. Explain a real blocker when one exists. A saved usable
Browserbase connection should lead to a short acknowledgment and action, without
an account-scope lecture, internal IDs, or unsolicited reassurance about personal
accounts. Existing integrations must remain discoverable; missing connections
must use secure setup. Authorization and disclosure checks remain enforced.

## Measured prompt size

The following measurements reconstruct the literal arrays in
`packages/team-admin/src/global-agent-blueprints.ts` at the reviewed base and join
them with the same newline separator as production:

| Persona | Characters | Words | UTF-8 bytes | Characters / 4 estimate |
| --- | ---: | ---: | ---: | ---: |
| Agent Designer | 14,310 | 2,537 | 14,390 | 3,578 |
| Dashboard Designer | 2,838 | 459 | 2,838 | 710 |

These are loaded persona sizes, excluding the shared behavior prompt, tool
descriptors, conversation, and generated catalogue. Characters / 4 is an estimate,
not a provider tokenizer measurement. The live catalogue size was not measured:
it depends on entitled tools, connected apps, models, and computers, and this
review checkout has no installed dependencies. Source-file sizes are deliberately
not presented as loaded prompt sizes.

The extra catalogue is unconditionally assembled for Designer runs at
`worker/src/run/execute/run-job.ts:482` and injected at line 491. Its loader reads
tool, executor, model, and avatar inventories at
`worker/src/run/execute/global-agent-catalogue.ts:71`. The final builder includes
all workflow sections and inventories at
`packages/team-admin/src/global-agent-catalogue.ts:410-460`.

## Confirmed defects

### P1: Tool discovery misstates Designer authority

`worker/src/run/pa-tools/agent-config.ts:333-344` labels identity tools as usable
only by a person's PA, although Designer holds many through identity delegation.
`packages/runtime/src/builtin-agent-tools.ts:280-286` also describes tools nobody
can grant from a conversation. The generated catalogue already distinguishes
held tools at `global-agent-catalogue.ts:393-407`, but the callable catalogue does
not. This must be fixed before it replaces the injected catalogue.

Use the resolved toolset to distinguish what Designer can call from what an
ordinary agent can receive. Keep unavailable tools unavailable.

### P1: DeepWater grant instructions disagree

`global-agent-blueprints.ts:262-267` requires the complete ready bundle;
`global-agent-catalogue.ts:183-191` describes individual tools as grantable and
the bundle as a shortcut. Reconcile with the current handlers and authoritative
standard, then keep one instruction in the access guide/tool description.

### P1: Librarian asks for raw document IDs

`api/src/services/librarian.ts:39-40` and `:50-51` explicitly require page IDs in
answers, contrary to the shared named-link rule. Use canonical named links from
tool results. Preserve accurate draft, pending-review, and published states.

### P2: Card instructions disagree

`worker/src/run/execute/agent-cards-prompt.ts:34-40` prefers cards whenever a
decision or confirmation is needed. Designer's persona at
`global-agent-blueprints.ts:297-305`, and Dashboard Designer's persona, allow
simple questions in chat. Align the shared guidance: structured input and secure
capture use appropriate cards; a short ordinary question can stay in chat.
Preserve the specific standardized agent-proposal workflow.

### P2: Browserbase guidance still requests unnecessary narration

At the reviewed base, `packages/runtime/src/browserbase-setup-prompt.ts:68` and
`global-agent-blueprints.ts:269-277` instruct the model to explain Browserbase
whenever browsing helps. This survives beside the integration branch's new
instruction to omit configuration reassurance. Explain setup only when missing,
needing repair, or requested. Report saved usable connections briefly.

The integration agent is already addressing shared connection reuse, accepted
design/grant follow-through, misleading null health reasons, and target-team
resolution. Those changes were in progress during review, not verified here.
The obvious prompt contradictions above are also queued for integration; this
document records the pre-fix evidence rather than claiming completion.

## Smallest safe loading changes

1. **Fix callable catalogue authority first.** Then remove the all-tools lists
   from the Designer DM's injected catalogue. Keep a short discovery index:
   `agent_tool_catalog(query)` finds capabilities to give the target agent;
   `tool_spec(names)` returns callable schemas; `executor_list` and
   `executor_inspect` inspect computers; `account_connections_list` inspects saved
   browser/model accounts. Exact tool names and summaries stay discoverable.
2. **Enable the existing integration guide hint for Designer.** It is PA-only
   at `worker/src/run/execute/run-setup.ts:622`. Model judgment chooses the guide;
   no keyword-based intent routing is needed. Guide results must continue
   filtering callable names to the current authorized toolset.
3. **Defer Designer integration schemas like PA schemas.**
   `worker/src/run/tool-policy.ts:274-290` promotes explicit grants but forces
   integration families deferred only for the PA. Designer's blueprint stamps
   its identity tools true, so it can receive up to the 24,000-character promotion
   allowance (`builtin-toolset-deferred.ts:36-45`) on top of hot schemas and
   stubs. Apply the existing family deferral without changing authorization.
4. **Keep deployment model discovery until a replacement exists.** No equivalent
   live deployment-model listing tool was found. `account_connections_list`
   covers personal plans, not the complete deployment catalogue. Dropping model
   options now would remove necessary knowledge.
5. **Move recipes only after adding their lookup.** Ticket work, document
   triggers, and the proposal-card recipe are currently always inserted at
   `global-agent-catalogue.ts:415-419,455`. A named guide extension to `tool_spec`
   can serve these on demand. First keep a short index naming when to fetch each.
   Do not silently remove them while expecting the model to remember the rules.
6. **Treat the sidebar separately.** `api/src/services/designer-prompt.ts:29-177`
   exposes form edits and web search, not equivalent live inventory readers.
   Its catalogue at `:223-230` cannot be dropped until authorized read discovery
   exists. Maintain truthful form-unsaved semantics.

Always retain compact rules for current surface/authority, secret safety,
truthful completion, accepted choices, visibility/placement invariants, named
links, privacy boundaries, and actual executor reach. Canonical agent
`AGENTS.md`/personality instructions remain admitted under their existing rules.

## Further improvements

- `worker/src/run/pa-tools/account-connections.ts:20-29,50-60` reads browser and
  model-plan families together and appends setup/grant explanations every time.
  Add an optional area filter and return concise state records; guides own the
  procedures. Preserve real error and scope facts needed for decisions.
- `global-agent-proposal-card-catalogue.ts:49-55` always asks for a model choice.
  Preserve an already chosen model instead of reopening that decision. The
  sidebar's strongest-model default at `designer-prompt.ts:72-78` is a separate
  policy worth reviewing, not a prerequisite for the Browserbase fix.
- Consolidate repetition in `worker/src/run/execute/agent-behavior-prompt.ts`:
  authorized completion, truthful reporting, proportionate detail, and avoiding
  padding recur in several paragraphs. Keep meaning and avoid a hard word cap.
- Mailbox, research, and agent-conversation routing blocks also carry recipes
  whenever tools are available. Their smaller size makes them lower priority.
  Preserve short discovery/consent/disclosure rules before deferring procedures.

## Verification plan

Run focused structural tests for schema deferral and discovery, current-run
authority, denied tools, successful calls after lookup, and empty/simple prompt
snapshots. Measure serialized system messages and tool descriptors before and
after against the same inventory fixtures. Assert no unrelated catalogue or
guide appears; do not use prompt-string tests as proof of good conversation.

Run real-model scenarios with durable tool traces and model-judged responses:

- Accepted Pirate design plus active team Browserbase: finish creation/grants,
  preserve the chosen model, and avoid repeated approval or account lectures.
- Missing connection, unhealthy connection, and failed inventory read: secure
  setup, actual repair need, and unknown state remain distinct.
- Existing email is reused; missing email starts the secure setup flow.
- Owner Designer performs available grants; a nonowner sees the actual refusal;
  shared-room Designer never claims a DM-only write.
- Simple clarification stays chat; credential capture uses the protected UI.
- Librarian returns named links and accurate publication state.
- Equivalent Czech, casual English, and misspelled requests work without
  content-matching rules.

Score completed actions, preservation of decisions, unnecessary questions,
unrelated reads/setup calls, truthful blockers, and response relevance. Length
alone would reward incomplete answers. Run relevant headless rendered flows when
card or sidebar behavior changes. No test suites or real-model evaluations were
run for this documentation-only review.

## Integrated follow-up

The shared-browser-setup change addresses the five confirmed prompt conflicts,
shortens the shared voice guidance, and applies loading changes 1–3 above.
The Designer DM retains its live model and workflow references while deferring
tool and computer inventory; sidebar/advisory discovery remains inline. Account
discovery now accepts one requested family and omits unrelated reads and setup
links for active accounts. Authorization remains in the existing handlers.

Further deferral of workflow recipes, model discovery, sidebar inventory and
mail/research routing is still proposed work. This report does not claim those
changes or real-model communication evaluations have been completed.

Follow-up review caught and corrected three deferral hazards: computer inspection
now carries ticket-work readiness through the shared projection; the sidebar
keeps its inline catalogue; and deferral checks the synthetic schema-discovery
flag separately from allowed builtin IDs. Ordinary machine-grant instructions
now match the Allow access card, while standing ticket policies keep their
separate verification. Capability remedies point to local configuration and
signed reports rather than an obsolete review step.

### Measured reference reduction

With the same builtin tool inventory, no connected apps or computers, and an
unreadable deployment model catalogue, the inline reference is 46,182 characters
and the deferred reference is 19,160 characters (59% fewer). These are character
counts, not tokenizer measurements or the complete provider request. Workflow
recipes, model choices and the proposal format account for most of the retained
reference. The proposal now preserves an already chosen model.
