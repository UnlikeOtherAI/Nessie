# Engineering Development Docs, CTO Skills, Corrections, and Project Signals

This standard defines how engineering teams configure CTO/coding agents in Nessie using:
1. Two-tier `development.md` Knowledge documents (Team + Project)
2. 14 Engineering platform skills in `docs/platform-skills/`
3. Team- and project-scoped procedural corrections (`correction_record`, `correction_list`, `correction_verify`, `correction_retire`)
4. Trace-backed retrospective diagnostics (`retro_run_traces`)
5. Project Overview software readiness and operational signals

---

## 1. Fourteen Engineering Platform Skills

All 14 skills live under `docs/platform-skills/` and are generated into `api/src/services/platform-skill-seed-data.ts` via `node scripts/generate-platform-skills.mjs`:
- `cto-onboarding` (+ `references/capabilities.md`), `grill-me` (+ `references/questions.md`, `references/documents.md`; see [project kickoff](project-kickoff.md)), `grill-with-docs`, `to-spec`, `to-tickets`, `implement` (+ `references/tdd.md`, `references/pr.md`), `diagnosing-bugs`, `code-review`, `retro` (+ `references/failure-evals.md`), `codebase-design`, `connect-sentry`, `connect-clients-to-product`, `connect-signals`, `promise-keeper`.

**How the CTO works through them:**
- **Measured targets.** Improvement tickets (`to-tickets`) carry the measured starting value, a target, the command that measures it and a stop condition. `implement` works to that target and reports a shortfall instead of moving it.
- **Batches.** Tickets from one request share an epic and a short title tag. Pull requests opened by `dev_thread_publish` keep their fixed title.
- **Repair until it passes.** `code-review` has no limit on rounds: fix, test and review again until no Blocker or High finding is left and every Eval passes. Nobody has to approve another round. A finding that returns a third time needs another approach. Project policy or a person can set a limit; reaching it is never a pass.
- **One controlling ticket per session.** `t3-mcp` says how an agent works with a coding session: one active writer per ticket or workflow unit, driven by messages, with reviews inside it and a check after every step.
- **Hand-back.** `implement` returns when work is ready, not needed or blocked on a person.
- **Failure evals.** `retro` reads T3 Code threads as well as Nessie runs. A failure seen in two or more runs becomes a small failing case before anyone changes a rule (`retro/references/failure-evals.md`).

**Seeding and publication contract:**
- `ensureInitialPlatformSkills` seeds new slugs as **draft** pages (never overwriting existing slugs). A platform superuser reviews and publishes them in **Admin → Advanced → Skills** before agents can use them.
- **Publish a changed skill straight away.** A merge does not change a skill that already exists in production. Whoever changes one copies the new text into **Admin → Advanced → Skills**, has it checked and publishes it in the same sitting. If an agent keeps its own handbook, as the CTO does in its Documents, change the matching rule there too.
- **Then watch for the next time it should apply** and check that the agent followed it. If it did not, fix the text or the code and watch again.
- Per-agent enablement lives in **Agent → Skills** (`AgentSkillSelection`). Multi-seat review models live in **Dev → Model Preferences** (`workTypeKey: 'review'`). When to invoke which skill or extra review seat lives in Team/Project `development.md`.
- **Review depth:** `code-review` section 1 is the default when no rule decides: one independent reviewer for a small, reversible change with a clear scope, and two from different model families for a risky or unclear one. The notes on the two `review` presets carry the short form into the compiled prompt. The model judges the risk from the change; no code classifies it. A delivery policy, workflow review slots, `development.md` or a person's instruction always wins, and `dev_thread_review` enforces the policy whatever the skill says.

---

## 2. Two-Tier `development.md` Auto-Loading

- **Team `development.md`** (or `developer.md`): published, non-private document in a team-visible Knowledge space (`space.visibility = 'team'` and `space.teamId = teamId`) inside the selected team. Never borrowed from another concrete project's space.
- **Project `development.md`** (or `developer.md`): published, non-private document belonging to the current project (`page.projectId = effectiveProjectId`, non-team space), overriding Team `development.md`.
- **Selected-team & disclosure boundary:** Both tiers use targeted project + team queries (`knowledgeSpaceInTeamWhere(teamId, null)`, never truncated by unrelated projects), require `status = 'published'`, `documentRole = 'knowledge'`, `privateToAgentId = null`, non-restricted `page.sensitivityTier` and `space.sensitivityTier`, non-private visibility, non-empty body, `disclosureSources: { none: {} }`, `canReadKnowledgePageVersion(version, viewer)`, and strict destination `basisScopes` containment. Both record exact `knowledge_version` receipts and actual version `basisScopes` on `consumedSources`.
- **Budget & priority:** Exact titles `development.md` or `developer.md` (case-insensitive), capped at `2,200` chars per doc and `4,200` chars total. Project `development.md` renders first so project-specific rules are never clipped by broader Team defaults.
- **Destination-aware ticket fence:** `ticket.work` runs and `dev_thread_start` (both direct and coordinated launches) admit **project-only** `development.md` and **project-only** corrections (`includeTeamScope: false`), and `recallMemories` narrows explicit `memory_search`, `memory_read` and context-source rechecks during `ticket.work` runs to the ticket's project audience only (`constrainScopesToProjectOnly` / `isWithinProjectOnlyScopes`), so channel-, team- or organisation-scoped memories never enter `outgoingTicketLineage` (`isTicketAudienceLineage` requires strictly matching `project` scopes).
- **Authoring:** `kb_draft_write` takes HTML (not raw Markdown) and requires human publication (`kb_publish_request`). Drafts authored in a private DM retain private-conversation lineage and do **not** auto-load; author in a shared channel or publish cleanly in **Project › Docs**.
- **Structural engineering gate:** Auto-loading (docs + corrections) runs only when `isTicketWork || hasExecutorTools || hasDevTools || hasExplicitEngineeringSkill` across 15 engineering slugs (the 14 skills + `t3-mcp`, checking `AgentSkillSelection` only when needed and never the default `available` catalogue).
- **Injection surfaces:**
  - `run-setup.ts` resolves `effectiveProjectId = ticketWork?.projectId ?? channel.projectId` and injects `development.md` + active corrections into both standard prompts and `agent_managed` `MemoryBlock[]` (each correction block framed and bounded via `formatCorrectionMemoryBlockText`).
  - `prepareEnrichedCodingSessionStartTask` / `enrichCodingSessionStartTask` injects both into `coding_session_start` (paired computers) and `dev_thread_start` (T3 Code direct and coordinated threads), allocating explicit budgets so only actually delivered corrections are stamped and logged after successful dispatch.
- **Fleet planning separation:** Stable **Dev → Model Preferences** compile strictly from stored DB rows for the cached system prompt anchor; volatile fallback executor observations ride behind the prompt clock on interactive (`liveRequester`) engineering planning turns only (`runFactsMessage`), keeping `buildPromptCacheKey` stable.

---

## 3. Team & Project Corrections and `retro_run_traces`

- **Storage & tenancy:** Corrections live in `thoughts` (`memory_type = 'procedural'`, `memory_category = 'constraint'`, `metadata.correction = true`) + `thought_reasonings` (`reasoning_type = 'correction'`) + `thought_audit_logs`, strictly scoped to the selected team (`team_id` + `thoughtInTeamSql`) with `audience_type` `'project'` or `'team'`.
- **Security & anti-injection:** `correction_record`, `correction_verify`, `correction_retire`, and `retro_run_traces` carry both `requiresExplicitGrant: true` and `requiresPersonalAssistantGrant: true`. All three correction write tools share one destination-aware release guard refusing non-public channels/DMs, private-conversation sources, narrower consumed scopes (`user`, `email`, other channels/projects/teams), and confined email/Sentry runs. `correction_list` stamps consumed sources. Injected blocks carry untrusted team-authored data framing in both standard prompts and `agent_managed` memory blocks. Recall injection is logged only for corrections actually delivered after prompt assembly or launch succeeds.
- **Pure structural retrieval:** `listActiveCorrections` never uses substring/keyword matching — it orders strictly by `regressed` first, project before team, importance, and recency.
- **Verification & retirement:** `correction_verify` (`kept`/`recurred`) and `correction_retire` share one complete eligibility predicate (`private_to_agent_id`, `suppressed`, `audience_type`/`audience_id`, `deleted_at IS NULL`, `disclosureSources`) and update only `reasoning_type = 'correction'` rows. Retiring also sets `deleted_at = now()` so ordinary lexical/semantic recall excludes obsolete rules. Project modifiers (`canModifyProject`) can resolve regressed project corrections inline from **Project Overview** (`POST /api/v1/tasks/projects/:projectId/corrections/:thoughtId`) under a locked `FOR UPDATE` transaction requiring `status = 'regressed'` (returning `409` on stale concurrent actions).
- **Trace diagnostics (`retro_run_traces`):** Explicitly granted read-only tool summarizing this agent's own recent eligible terminal runs (excluding unfinished runs and child polling calls via `parentToolCallId: null`), enforcing positive destination basis containment on both run and trigger message, stamping provenance, counting only `failed` runs and consecutive failure streaks (`>= 2`), fetching balanced before/after windows around `latestEligibleCorrectionCreatedAt` (or explicit `sinceIso`), and disclosing truncation.

---

## 4. Project Overview Readiness & Operational Signals

- `GET/PUT /api/v1/tasks/projects/:projectId/quality-readiness` scopes settings to `project.teamId`, derives `canManage` via canonical `canModifyProject`, enforces canonical trigger visibility (`triggerIndexWhere` + `mailRoutingTriggerVisibility`), task & `DevThreadLink` readability (`filterReadableRunDerivedIds`), approval eligibility (`approvalVisibilityWhere` + `approvalDecisionRefusal`, linking taskless approvals to `/channels/:id` or `/alerts`), `liveDevThreadStates` with distinct session-state labels, project- and revision-matched `Task.liveVerification` proofs, canonical `nessie-*` catalogue slug normalization (distinguishing read-only Sentry MCP access from active Sentry webhook routing), **Project Settings → Live verification**, and matching Team/Project `development.md` readiness checks.
