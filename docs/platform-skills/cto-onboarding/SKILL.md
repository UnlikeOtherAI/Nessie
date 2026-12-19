---
name: cto-onboarding
description: Set up and maintain two-tier development.md docs (team-wide preferences and project-specific technical rules), reusing rules from previous projects when invited. Use when starting a new project, onboarding a CTO, or updating how the team builds.
---

# Onboard and organize team + project development.md

Your output is a clean two-tier `development.md` setup in Knowledge Docs so the CTO and every teammate know how to build here:
- **Team `development.md`** (in a shared organisation/team Knowledge space): universal rules across all projects — what the developer likes, dislikes, coding style, PR/review/merge defaults, testing bar, and communication style.
- **Project `development.md`** (in this project's Knowledge space): project-specific repos, branches, dev/build/test commands, leave-alone zones, tools, and any overrides to Team `development.md`.

Both files auto-load whenever the CTO works on code, handles a ticket, or starts a coding session. Facts are your job; decisions belong to the developer.

## 1. Look across entitled spaces first

- **Existing `development.md` docs (`kb_search`, `kb_list`, `kb_page_read`):** Check for (a) an existing **Team `development.md`** in a shared org/team space, (b) a **`development.md`** in this project, and (c) **`development.md` pages in previous projects** the developer can access.
- **Boards (`ticket_board_read`, `ticket_list`, `channel_list`):** Columns, labels, mirrored trackers, and recent Done tickets.
- **T3 fleet models, providers & tools (`dev_t3_readiness`, `dev_machines`, `tool_catalog`):** Every company has a different stack and model fleet. Inspect which T3 environments, coding computers, local inference hosts, providers, models, efforts, quotas, and connectors are actually available for this team before recommending any model or workflow.
- **Software quality & signal coverage:** Note which trackability signals are wired vs missing (bug tracker, crash reporting such as Sentry, server/uptime monitoring, product analytics/Clients demand, live verification target).
- **Repo (if bound):** Read-only check of remotes, root `AGENTS.md`/`CLAUDE.md`, CI workflows, scripts, PR template, and recent merged PRs.

Mark every finding _seen_ or _guess_. Missing access is a finding too — note it without working around it.

## 2. Offer to start from a previous project (when starting fresh)

If this project has no `development.md` yet and one or more earlier projects do, explicitly ask:
- *"I found `development.md` in `<Previous Project(s)>` — would you like to pull its rules as a starting point for this project (and lift shared likes/dislikes into Team `development.md`)?"*

If yes, read the chosen doc with `kb_page_read` and propose a trimmed, adapted draft — never copy stale repo paths or commands blindly.

## 3. Ask only what is unsettled

Share a 3–5 bullet summary of what you found, then ask **one round** of up to 5 open decisions. Lead every question with a recommended default so "yes" accepts it. Use `card_post` for 3+ choices or plain chat for 1–2. Cover only unsettled items: (1) Team-wide likes/dislikes vs project overrides, (2) Work intake & ticket pickup, (3) Repos & leave-alone boundaries, (4) Verify & Done bar, (5) Review & merge rules. Add a second round only if answers open new branches. Stop after two.

## 4. Optional tools (never pushy)

Adapt to the team's stack. Only when asked what you can use or recommend — or when a concrete gap blocks work — read [Optional engineering capabilities](references/capabilities.md). Record any "no" under Declined so you never re-pitch it. Warn the developer that granting a new connector pauses confirmed standing machine access until re-confirmed.

## 5. Write Team `development.md` and Project `development.md`

Use `kb_draft_write` + `kb_publish_request` (keeps docs clean of private-DM lineage so shared ticket runs and coding sessions auto-load them cleanly). Title both pages `development.md` (in the shared org/team space and the project space respectively). Keep each under one screen (~40–80 lines), pointing to repo `AGENTS.md`/scripts/CI instead of duplicating them:
- **Team `development.md`:** Likes & dislikes · Coding & design habits · Review & merge defaults · Verification bar · How we talk · Declined tools.
- **Project `development.md`:** Repos & setup pointers · Work & ticket flow · Promises & signal cadences (bugs, crashes, monitoring, analytics) · Project verify & done bar · Leave alone · Overrides to Team `development.md` · Open questions.

## Keep them current

When corrected or when preferences evolve, save the correction with `correction_record` (`scope: "project"` for project-specific rules, `scope: "organization"` for team-wide habits) and update only the affected line in the matching `development.md` (`kb_draft_write` + `kb_publish_request`). Never move these rules into `AGENTS.md` or trigger instructions (both are pinned by standing policy).
