# CTO engineering skills, two-tier `development.md`, and session-start corrections

Authoritative standard for the curated Engineering platform skills, automatic
two-tier `development.md` loading, and persistent session-start corrections.

## Curated Engineering platform skills

Nine read-only platform skills live under `docs/platform-skills/` (category
`Engineering`, `defaultLoadMode: 'available'` so non-engineering agents spend
zero tokens): `cto-onboarding` (with `references/capabilities.md`),
`grill-with-docs`, `to-spec`, `to-tickets`, `implement` (with `references/tdd.md`
and `references/pr.md`), `diagnosing-bugs`, `code-review`, `retro`, and
`codebase-design`.

## Two-tier `development.md` auto-loading

Engineering workflow conventions live in Nessie's existing Knowledge Docs (never
in `AGENTS.md`, which is pinned by standing machine access):

- **Team `development.md`** (shared organisation-visible or team-visible
  Knowledge space): universal developer likes/dislikes, coding style, PR/review
  defaults, testing bar, and communication habits shared across all projects.
- **Project `development.md`** (current project's shared Knowledge space):
  project-specific repos, dev/build/test commands, leave-alone zones, tools,
  and overrides to Team `development.md` (project overrides team).

`cto-onboarding` inspects all entitled spaces (`kb_search` / `kb_list`) so when
starting a new project it proactively offers to adapt a previous project's
`development.md` as a starting point, and saves both docs via
`kb_draft_write` + `kb_publish_request` (zero private-DM disclosure lineage).

`worker/src/run/execute/development-docs.ts` auto-loads both published,
non-DM-tainted `development.md` (or `developer.md`) docs into:
- every `ticket.work` run, every run with paired coding/executor tools, and
  every run whose admitted skill catalogue includes an engineering skill
  (non-engineering agents spend zero queries and zero tokens; injected outside
  the cached prompt anchor so `buildPromptCacheKey` remains byte-identical),
- every `coding_session_start` task via `enrichCodingSessionStartTask`,
  alongside remembered project/organisation corrections.

## Persistent session-start corrections

`packages/memory/src/corrections.ts` stores developer corrections on the
existing `thoughts`, `thought_reasonings` (`reasoning_type = 'correction'`),
`thought_recalls`, and `thought_audit_logs` tables (strictly scoped to `project`
or `organization`, excluding any row carrying `thought_disclosure_sources`).
Three builtins (`correction_record`, `correction_list`, `correction_verify`)
let agents save, inspect, and verify corrections (`kept` graduates to `verified`
at streak ≥ 3; `recurred` marks `regressed` and ranks first on the next session
start).
