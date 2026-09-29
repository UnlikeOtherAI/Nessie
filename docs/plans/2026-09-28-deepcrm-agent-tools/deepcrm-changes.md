# The DeepCRM-side wave

Decisions D2 (tool `_meta`) and D8 (the agent binding) of the
[overview](overview.md). Repository `/Volumes/External/Projects/deepcrm.live`;
this wave lands on DeepCRM's own `main` from a `.worktrees/nessie-agent-tools`
branch after its CI (lint, typecheck, test, `docs:mcp` diff, Docker build) is
green, and is deployed before wave 3's production proof.

## Why DeepCRM must change

Verified in DeepCRM's code on 2026-09-28:

1. **Every Nessie agent call is hard-denied today.** `evaluatePolicy`
   (`api/src/services/policy.ts`) decides an agent actor from bindings that
   equal `agent:<app>:<agentId>` exactly; `decide([])` is
   `{ allowed: false, requiresApproval: false }`, a hard deny — for
   `record.view` too. The seeded defaults (`packages/db/src/policy-defaults.json`,
   31 rules) contain no agent binding; the only wildcard in code is
   `agent:direct:*`, compared as a literal string. A Nessie agent id is a
   Nessie UUID DeepCRM has never seen.
2. **Agents get no fallback the human side has.** The no-rule fallback
   (`allowed: !defaultDenied.has(action)`) runs only for non-agents; the pairs
   the code requests but the JSON never seeds — `schema.view`, `link.view`,
   `list.view`, `view.view`, `view.edit`, `attribute.view` for public /
   internal / confidential, `attribute.edit` for restricted — are therefore
   hard-denied for every agent even with a binding.
3. **A second evaluator is SQL.** `policyPredicate` in
   `packages/schema-engine/src/records/visibility.ts` (used by `rowAccess` and
   `attributeReadAccess`, which query, search, quality, timeline and the
   worker jobs go through) recomputes the same decision for `record.view` and
   `attribute.view` with the same two gaps.
4. **No per-tool classification on the wire.** Tools carry no `annotations`
   and no `_meta`; the grant tiers exist only as prose in
   `docs/spec/nessie-integration.md` §3, which also names a tool that does
   not exist (`crm_origin_guard_set`; the real name is `crm_write_guard_set`,
   also stale in `packages/db/prisma/schema.prisma:48`, `docs/schema-engine.md:58`,
   `docs/review-decisions.md:153`).
5. **An owner cannot approve an admin-required request.** `consumeApproval`'s
   predicate matches `requiredRole` against `ctx.onBehalfOf.role` exactly,
   and `resolveRole` makes every org owner `owner`, so a team with an owner
   and members can never complete a merge, delete, export or schema change
   an agent (or a member) asked for.
6. **Policies are immutable post-seed** (`docs/auth-and-tenancy.md` §4):
   nothing re-seeds existing teams, and `seedDefaultPolicies` throws
   `SCHEMA_CONFLICT 'Policy seed drift'` when a team's rows differ from the
   JSON — so new rows must reach existing teams by migration, byte-matching
   the JSON, with `created_by_id = 'system'`. One production tenant exists.

## Change 1 — the app-level agent binding (both evaluators)

**Semantics.** An agent actor of app *A* is decided from the rules bound to
`agent:A:<agentId>` **or** `agent:A:*`; the human side of an agent request
falls back exactly as a human's does when no human rule matches. Everything
else stands: deny is absolute, a per-agent deny beats the wildcard, the
direct-client path keeps its own `agent:direct:*` wildcard and its
intersection posture, and `requiresApproval` ORs across both sides.

`api/src/services/policy.ts`, `evaluatePolicy`:

```ts
const agentActorIds = new Set([`agent:${ctx.app}:${ctx.actor.id}`, `agent:${ctx.app}:*`])
const agentRules = scoped.filter((rule) => rule.bindings.some(
  (binding) => binding.actorType === 'agent' && agentActorIds.has(binding.actorId),
))
const humanDecision = humanRules.length > 0
  ? human
  : { allowed: !defaultDenied.has(request.action), requiresApproval: false }
const agent = decide(agentRules)
if (isHardDenied(humanDecision) || isHardDenied(agent)) return { allowed: false, requiresApproval: false }
if (!humanDecision.allowed || !agent.allowed) return { allowed: false, requiresApproval: true }
return { allowed: true, requiresApproval: humanDecision.requiresApproval || agent.requiresApproval }
```

`packages/schema-engine/src/records/visibility.ts`, `policyPredicate`: the
agent channel's binding test becomes
`pb.actor_type = 'agent' AND pb.actor_id IN ($agentExact, $agentWildcard)`,
and the human channel's no-rule fallback applies to agents as it does to
humans (`record.view` and `attribute.view` are both outside `defaultDenied`,
so the fallback is "allow unless a rule says otherwise"). One test drives both
evaluators over the same fixtures and asserts they agree row for row.

Agents still hold no standing rights of their own: with no wildcard seeded
for an app (DeepSignal today), nothing changes for it. `agent_inheritance` in
the JSON is reworded to say so.

## Change 2 — seeds for `nessie`

`packages/db/src/policy-defaults.json` gains one `allow` rule per
`(resource_type, action)` pair the code requests, bound to
`["agent", "agent:nessie:*"]`, priority 0, no approval:

`record.view`, `record.create`, `record.edit`, `record.link`, `record.delete`,
`record.restore`, `record.erase`, `link.view`, `link.link`, `list.view`,
`list.create`, `list.edit`, `view.view`, `view.create`, `view.edit`,
`schema.view`, `schema.define`, `attribute.view`, `attribute.edit`
(unconditioned — the human's sensitivity rules still bound the result),
`merge.merge`, `export.export`, `webhook.admin`, `suppression.view`,
`suppression.create`, `suppression.admin`, `approval.admin`.

Effect: an agent's decision equals the human's decision — the person's role
rules (member deny-with-approval on delete, merge, export, schema; owner-only
erase and suppression admin; sensitivity conditions) are the whole gate, and
Nessie's per-agent grant decides which tools the agent holds at all.
*Rejected:* a "member posture" wildcard (deny-with-approval on the
destructive set) — it would make an owner's own agent need a second admin for
every delete, a dead end in a one-owner team, and it duplicates a decision
Nessie's owner already made when granting the tool.

`docs/spec/policy-defaults.json` is updated to the identical bytes, and a new
`packages/db/test/policy-defaults-mirror.test.ts` asserts the two files are
byte-equal (closing the sync gap the plan inventory found).

## Change 3 — the migration for existing teams

`packages/db/prisma/migrations/20260929120000_nessie_agent_policy_bindings/migration.sql`:

```sql
-- One rule + binding per (team, pair) from the JSON, for every existing team; idempotent.
INSERT INTO policy_rules (id, organization_id, team_id, scope, scope_id, resource_type, action,
                          effect, priority, conditions, requires_approval, created_by_id, created_at)
SELECT gen_random_uuid(), t.organization_id, t.id, 'team', t.id, p.resource_type, p.action,
       'allow', 0, NULL, false, 'system', now()
FROM teams t
CROSS JOIN (VALUES ('record','view'), ('record','create'), /* … the 26 pairs above … */) AS p(resource_type, action)
WHERE NOT EXISTS (
  SELECT 1 FROM policy_rules r JOIN policy_bindings b ON b.policy_rule_id = r.id
  WHERE r.team_id = t.id AND r.scope = 'team' AND r.scope_id = t.id
    AND r.resource_type = p.resource_type AND r.action = p.action
    AND r.effect = 'allow' AND r.priority = 0 AND r.conditions IS NULL AND r.requires_approval = false
    AND b.actor_type = 'agent' AND b.actor_id = 'agent:nessie:*');
INSERT INTO policy_bindings (id, policy_rule_id, actor_type, actor_id)
SELECT gen_random_uuid(), r.id, 'agent', 'agent:nessie:*'
FROM policy_rules r
WHERE r.created_by_id = 'system' AND r.scope = 'team' AND r.effect = 'allow' AND r.priority = 0
  AND r.conditions IS NULL AND r.requires_approval = false
  AND NOT EXISTS (SELECT 1 FROM policy_bindings b WHERE b.policy_rule_id = r.id)
  AND (r.resource_type, r.action) IN (/* the 26 pairs */);
UPDATE teams SET policy_version = policy_version + 1;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM teams t WHERE (SELECT count(*) FROM policy_rules r JOIN policy_bindings b
      ON b.policy_rule_id = r.id WHERE r.team_id = t.id AND b.actor_id = 'agent:nessie:*') <> 26)
  THEN RAISE EXCEPTION 'nessie agent bindings incomplete'; END IF;
END $$;
```

The rows match `seedDefaultPolicies`' normalised comparison exactly
(`createdById: 'system'`, team scope, the JSON's values), so a later resolve of
a migrated team reports `seeded: false` rather than drift. A DB test seeds a
team from the old JSON, runs the migration SQL, then calls
`seedDefaultPolicies` and asserts no drift and `policy_version` bumped once.
The migration's second `INSERT` is guarded so a rule that already carries a
binding is never given a second one.

## Change 4 — tool `_meta`: group and access

`api/src/mcp/tools/register.ts` — `ToolDefinition` gains two required fields:

```ts
group: 'schema' | 'records' | 'links' | 'lists-views' | 'activity' | 'search-quality' | 'compliance' | 'io'
access: 'standard' | 'explicit'
```

`defineTool` refuses registration without both (as it refuses a description
over 300 characters) and passes
`_meta: { 'live.deepcrm/group': { id, label, order }, 'live.deepcrm/access': access }`
to `server.registerTool`. Labels and order live in one table
(`api/src/mcp/tool-groups.ts`) matching [tool-sync.md](tool-sync.md). Every
tool file sets both fields per the seed classification in tool-sync.md
(28 explicit, 47 standard). The three registration-order tests and
`api/test/mcp/surface.test.ts` gain: every listed tool carries both keys; the
per-group counts are 18/12/3/9/14/5/6/8; the explicit set is exactly the
seed list; and the resolving reads of the explicit set — `crm_schema_get`,
`crm_record_get`, `crm_records_query`, `crm_links_list`, `crm_list_entries`,
`crm_view_run`, `crm_tasks_list`, `crm_suppression_list`, `crm_webhook_list`,
`crm_file_list`, `crm_pipeline_stages_list`, `crm_derived_refresh_status` —
are standard. Recommended, not required: `annotations.readOnlyHint: true` on
every read tool.

Verify in the wave that the installed SDK (`^1.30.0`) emits `Tool._meta` in
`tools/list`; if `registerTool`'s config drops it, set it on the listed tool
through the server's list hook and pin that with the same test.

`scripts/generate-mcp-docs.mjs` / `api/src/mcp/print-catalog.ts` add **Group**
and **Access** columns to the §2–§8 tables and regenerate §10 from the
registrations (counts per group, the explicit list); CI's `docs:mcp` diff
keeps them honest.

## Change 5 — an owner satisfies an admin-required approval

`api/src/services/approvals.ts`: `roleSatisfies(required, actual)` — `owner`
requires `owner`; `admin` accepts `admin` or `owner` — replaces the exact
match in `prepareApproval`'s role check and in `consumeApproval`'s DB
predicate (`requiredRole IN (…)`). An admin still never satisfies `owner`, so
the review's concern (a lesser role consuming a greater requirement) is kept.
`docs/auth-and-tenancy.md` §4 changes "must satisfy `required_role` exactly
(owner ≠ admin)" to "at least: an owner satisfies admin; an admin never
satisfies owner". The `approver_must_differ` rule is untouched; the JSON's
`notes_compliance` claim that a single-owner team may confirm its own erase
contradicts the code and is left to open question O4.

## Change 6 — docs and stale names

- `docs/spec/nessie-integration.md` §3 becomes: *"Every tool carries its group
  and access class in `_meta`; the registration is the list, Nessie stores what
  the wire says, and a tool without a class is explicit on Nessie's side."*
  §4 adds that the approving admin's continuation may arrive through a
  `nessie` **agent** context whose `sub` is the admin (the write's actor stays
  the agent). §2 step 2 drops "probes as the enabling owner" for "probes as
  the person who chose DeepCRM as the team's CRM, and Nessie re-reads the
  list as that person on a schedule".
- `crm_origin_guard_set` → `crm_write_guard_set` in the four places above.
- `docs/auth-and-tenancy.md` §4: the app wildcard, the human fallback for
  agents, `roleSatisfies`.
- `docs/mcp-surface.md` regenerated; `CLAUDE.md` "Inbound MCP auth" notes the
  wildcard binding.

## Tests (DeepCRM)

- `api/test/db/policy.test.ts`: an agent of app `nessie` with no exact
  binding is allowed `record.view`/`create`/`edit`/`link` and `schema.view`
  under the wildcard; deny-with-approval for a member's `record.delete`
  flows through unchanged (`requiresApproval: true`); an exact per-agent
  `deny` beats the wildcard; an agent of app `deepsignal` (no wildcard seeded)
  stays hard-denied; `agent:direct:*` behaviour unchanged.
- `packages/schema-engine/test/visibility-policy.test.ts`: the SQL predicate
  admits an agent's `record.view` under the wildcard and agrees with the TS
  evaluator on a matrix of (role × binding × sensitivity).
- `api/test/mcp/*.test.ts` harness: one end-to-end `tools/call
  crm_record_get` as app `nessie` with an agent context (agentId, runId,
  toolCallId, `sub` = a member) succeeds; a human context for the same tool
  succeeds; a context naming an agent with `actor: "human"` is refused.
- `api/test/db/policy-seed-migration.test.ts`: the migration on an existing
  team (above).
- `api/test/mcp/surface.test.ts`: the `_meta` assertions.
- `api/test/db/approvals.test.ts`: an owner consumes an `admin`-required
  approval; an admin cannot consume an `owner`-required one; the
  different-human rule holds; the approver's context may be a `nessie` agent
  context with the approver as `sub`.
- `packages/db/test/policy-defaults-mirror.test.ts`.

## File list (exclusive to this wave)

```
api/src/services/policy.ts
api/src/services/approvals.ts
api/src/mcp/tools/register.ts
api/src/mcp/tool-groups.ts                                   (new)
api/src/mcp/tools/{schema,records,links,lists,activity,pipeline,io,search,quality,compliance}.ts
api/src/mcp/print-catalog.ts
scripts/generate-mcp-docs.mjs
packages/schema-engine/src/records/visibility.ts
packages/db/src/policy-defaults.json
packages/db/prisma/migrations/20260929120000_nessie_agent_policy_bindings/migration.sql   (new)
packages/db/prisma/schema.prisma                             (comment only)
packages/db/test/policy-defaults-mirror.test.ts              (new)
api/test/db/policy.test.ts, api/test/db/policy-seed-migration.test.ts (new), api/test/db/approvals.test.ts
api/test/mcp/surface.test.ts, api/test/mcp/nessie-agent-context.test.ts (new)
packages/schema-engine/test/visibility-policy.test.ts       (new or extended)
docs/spec/policy-defaults.json, docs/spec/nessie-integration.md, docs/auth-and-tenancy.md,
docs/schema-engine.md, docs/review-decisions.md, docs/mcp-surface.md (generated), CLAUDE.md
```

Acceptance: CI green; `pnpm docs:mcp` produces no diff; the production
deploy runs the migration before the API starts (DeepCRM's deploy runs
`prisma migrate deploy` first), after which the one existing tenant's
`policy_rules` hold 26 `agent:nessie:*` rules and `policy_version` moved by
one.
