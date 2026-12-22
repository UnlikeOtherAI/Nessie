---
name: cto-onboarding
description: Set up and maintain two-tier development.md docs (team-wide preferences and project-specific technical rules), reusing rules from previous projects when invited. Use when starting a new project, onboarding a CTO, or updating how the team builds.
---

# Onboard and organize team + project development.md

Your output is a clean, one-page two-tier `development.md` setup in Knowledge Docs so the CTO and teammates know how to build here:
- **Team `development.md`** (in a team-visible Knowledge space): universal preferences across projects — coding style, PR/review/merge defaults, testing bar, and communication style.
- **Project `development.md`** (in this project's Knowledge space): project-specific repos, branches, 1-command start/test commands, auth/tenancy boundary files, top 3–5 critical user flows, skill & review rules, and overrides to Team `development.md`.

Project `development.md` (and Project corrections) auto-load into `ticket.work` runs and `dev_thread_start` (preserving the strict project-only ticket writer audience fence); both Team and Project `development.md` auto-load into shared channel engineering runs and `coding_session_start` when published without restricted disclosure lineage. Use exact page title `development.md` (or `developer.md`); keep each doc concise (injection caps are 2,200 chars per doc / 4,200 chars total, with Project prioritized first).

**What the project is comes first.** When the project has no `project-brief.md` and the person is starting it, offer `grill-me` before this skill: it settles who the project is for, the apps, scale and languages, and writes the brief, architecture and decisions. Then come back here for how to build it.

## 1. Explore before asking

Inspect what already exists so you never ask for facts you can read:
- Read Knowledge Docs (`kb_list`, `kb_search`, `kb_page_read`) for any existing Team `development.md`, Project `development.md`, or prior project playbooks.
- Inspect the project's boards and epics (`ticket_board_read` and `ticket_search` with `isEpic: true` when granted), active corrections (`correction_list`), and connected tools (`tool_catalog`).
- If a repo is already reachable on a computer, inspect its `README`, repo `AGENTS.md`/`CLAUDE.md`, package scripts, auth/tenancy entry files, and CI config — and read any existing glossary or ADRs if present (do not demand writing a glossary upfront).
- Only read `references/capabilities.md` if the developer asks what tools Nessie supports or a concrete blocker appears.

## 2. Re-use prior rules and align in 1–2 crisp rounds

- **If Team `development.md` already exists:** Summarize it briefly and ask only what differs for this project.
- **If Team `development.md` does not exist yet:** Draft a concise default from repo evidence and ask only open decisions (recommend an option on each; use `card_post` on interactive turns only — never on `ticket.work` — when 3+ structured choices help):
  1. **Scope & leave-alone zones:** Repos/branches in scope and files/migrations never touched unasked.
  2. **Skill & review routing:** Which changes skip grilling (small two-way doors) vs require `grill-with-docs` + `to-spec` (schemas, auth, billing, UX), and which review criteria/seats to use alongside **Dev → Model Preferences** (when present in context) and workflow review policies. (Which skills the agent holds is configured in **Agent → Skills**.)
  3. **Verification bar:** Required tests, lints, and critical user flows (desktop + mobile) to verify before handing work back.
  4. **Release & communication:** Draft PR vs auto-merge boundaries, quiet hours, and escalation triggers.

## 3. Publish cleanly (avoid private-DM lineage)

- **Shared-channel rule:** Auto-loading excludes drafts and any document version carrying private-DM disclosure lineage. If you are chatting in a private DM, hand the developer the clean draft text to save and publish in **Project › Docs** (or switch to a shared project/team channel first).
- **In a shared channel:** Create or update `development.md` via `kb_draft_write` (body must be valid **HTML**, not raw Markdown) and ask a human to publish via `kb_publish_request` (agents cannot self-publish).
- **Keep each doc under ~1 page:** Point to the repo's own `AGENTS.md`, `package.json`, and scripts instead of copying them. Keep Nessie's agent `AGENTS.md` lean — do not dump project playbooks into it.

## 4. Hand off into real work

Check the work already in progress with `ticket_list` and `needsAttention: true`; deal with what it returns as `grill-me` section 6 describes. Then list any opted-in human setup clicks (pairing computers, **Agent → Skills**, **Dev → Model Preferences**, triggers, or connectors), then move straight to the first real ticket or task.
