# Engineering Development Docs, CTO Skills, Corrections, and Project Signals

This standard defines how engineering teams configure CTO/coding agents in Nessie using:
1. Two-tier `development.md` Knowledge documents (Team + Project)
2. 13 Engineering platform skills in `docs/platform-skills/`
3. Team- and project-scoped procedural corrections (`correction_record`, `correction_list`, `correction_verify`, `correction_retire`)
4. Trace-backed retrospective diagnostics (`retro_run_traces`)
5. Project Overview software readiness and operational signals

---

## 1. Thirteen Engineering Platform Skills

All 13 skills live under `docs/platform-skills/` and are generated into `api/src/services/platform-skill-seed-data.ts` via `node scripts/generate-platform-skills.mjs`:
- `cto-onboarding` (+ `references/capabilities.md`), `grill-with-docs`, `to-spec`, `to-tickets`, `implement` (+ `references/tdd.md`, `references/pr.md`), `diagnosing-bugs`, `code-review`, `retro`, `codebase-design`, `connect-sentry`, `connect-clients-to-product`, `connect-signals`, `promise-keeper`.

**Seeding and publication contract:**
- `ensureInitialPlatformSkills` seeds new slugs as **draft** pages (never overwriting existing slugs). A platform superuser reviews and publishes them in **Admin → Advanced → Skills** before agents can use them.
- Per-agent enablement lives in **Agent → Skills** (`AgentSkillSelection`). Multi-seat review models live in **Dev → Model Preferences** (`workTypeKey: 'review'`). When to invoke which skill or extra review seat lives in Team/Project `development.md`.

---

## 2. Two-Tier `development.md` Auto-Loading

- **Team `development.md`** (or `developer.md`): published, non-private document in a team-visible Knowledge space (`space.visibility = 'team'` and `space.teamId = teamId`) inside the selected team. Never borrowed from another concrete project's space.
- **Project `development.md`** (or `developer.md`): published, non-private document belonging to the current project (`page.projectId = effectiveProjectId`, non-team space), overriding Team `development.md`.
- **Selected-team & disclosure boundary:** Both tiers enforce `knowledgeSpaceInTeamWhere(teamId, null)`, require `status = 'published'`, `documentRole = 'knowledge'`, `privateToAgentId = null`, non-private visibility, non-empty body, and `disclosureSources: { none: {} }`. Both record exact `knowledge_version` receipts and basis scopes on `consumedSources`.
- **Authoring:** `kb_draft_write` takes HTML (not raw Markdown) and requires human publication (`kb_publish_request`). Drafts authored in a private DM retain private-conversation lineage and do **not** auto-load; author in a shared channel or publish cleanly in **Project › Docs**.
- **Structural engineering gate:** Auto-loading (docs + corrections) runs only when `isTicketWork || hasExecutorTools || hasDevTools || hasExplicitEngineeringSkill` (checking `AgentSkillSelection`, never the default `available` catalogue). Non-engineering agents spend zero queries and zero tokens.
- **Injection surfaces:**
  - `run-setup.ts` resolves `effectiveProjectId = ticketWork?.projectId ?? channel.projectId` and injects `development.md` + active corrections into both standard prompts and `agent_managed` `MemoryBlock[]`.
  - `enrichCodingSessionStartTask` injects both into `coding_session_start` (paired computers) and `dev_thread_start` (T3 Code threads), clamping output under schema limits and stamping `consumedSources`.
- **Fleet planning separation:** Stable **Dev → Model Preferences** stay in the cached system prompt anchor; volatile cached fleet model observations ride behind the prompt clock on interactive engineering planning turns only (`runFactsMessage`), keeping `buildPromptCacheKey` stable across follow-ups.

---

## 3. Team & Project Corrections and `retro_run_traces`

- **Storage & tenancy:** Corrections live in `thoughts` (`memory_type = 'procedural'`, `memory_category = 'constraint'`, `metadata.correction = true`) + `thought_reasonings` (`reasoning_type = 'correction'`) + `thought_audit_logs`, strictly scoped to the selected team (`team_id` + `thoughtInTeamSql`) with `audience_type` `'project'` or `'team'`.
- **Security & anti-injection:** `correction_record`, `correction_verify`, and `correction_retire` carry `requiresExplicitGrant: true`. Writing shared corrections refuses private channels/DMs, runs carrying private-conversation sources, and confined email/Sentry runs. Injected blocks carry untrusted team-authored data framing. Recall injection is logged only after prompt assembly includes the block.
- **Pure structural retrieval:** `listActiveCorrections` never uses substring/keyword matching — it orders strictly by `regressed` first, project before team, importance, and recency.
- **Verification & retirement:** `correction_verify` (`kept`/`recurred`) and `correction_retire` enforce the exact same eligibility predicate as retrieval and update only `reasoning_type = 'correction'` rows. Project modifiers can also mark a regressed correction kept or retire it directly from **Project Overview** (`POST /api/v1/tasks/projects/:projectId/corrections/:thoughtId`).
- **Trace diagnostics (`retro_run_traces`):** Read-only tool summarizing deterministic run metrics (error rate, tool hotspots with exact `runId`/`toolCallId`, consecutive-failure wheel-spinning, and before/after inflection metrics) strictly scoped to the current channel or public non-private-basis runs of the current project.

---

## 4. Project Overview Readiness & Operational Signals

- `GET/PUT /api/v1/tasks/projects/:projectId/quality-readiness` scopes settings to `project.teamId`, validates task readability (`filterReadableRunDerivedIds`) and approval eligibility (`approvalVisibilityWhere` + `approvalDecisionRefusal`), uses `liveDevThreadStates` (`starting`, `working`, `waiting`), checks revision-matched `Task.liveVerification` proofs, matches Sentry webhooks via `readSentryWebhookSettings(config)?.projectId`, and links broken triggers to `/admin/automations/triggers/:id`.
