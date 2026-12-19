import type { SkillReferenceInput } from '@nessie/schemas'

export type CuratedSkillBlueprint = {
  curatedSlug: string
  description: string
  instructions: string
  name: string
  references: readonly SkillReferenceInput[]
  rules: readonly string[]
  toolIds: readonly string[]
}

const CAPABILITIES_REFERENCE = [
  '# Optional Engineering Capabilities',
  '',
  'Everything here is optional. Suggest a row only when the developer asks what',
  'you can use/recommend or when a concrete gap blocks work. Record every "no" in',
  'team or project `development.md` so you never re-pitch it.',
  '',
  '| Need | Options | How the team wires it in Nessie |',
  '| --- | --- | --- |',
  '| Coding & repo edits | Paired Executor (Claude Code or Codex sessions), GitHub / Forgejo / GitLab MCP | Pair a computer in Admin -> Computers and share with CTO, or add a Git MCP connector |',
  '| Local dev / multi-agent harness | T3 Code or local CLI sessions on a paired machine | Runs alongside paired executor roots; optional |',
  '| Heavy / multi-OS builds & tests | Builderella (when the repo has a recipe) or existing CI | Connect Builderella MCP or run via CLI on a paired machine |',
  '| Work tracking | Nessie Boards (native or mirrored), Linear, GitHub / Forgejo Issues, Jira | Connect a board source in Project -> Board settings, or grant an MCP connector |',
  '| Hands-off ticket pickup | ticket_changed trigger + Standing Machine Access | Configure from a board column menu; machine owner confirms once |',
  '| UI & native verification | Headless Playwright, cloud browser, Xcode Simulator / Android Emulator | Run via coding session / CI on paired machine, or grant browser access in Agent -> Access |',
  '| Spec-edit wakeups | Project document_changed trigger | Watch specs/playbooks in Project Docs so edits reach active work |',
  '| Other systems | Any MCP connector | Add via Personal Assistant or Admin -> Apps (warn: pauses live standing access until re-confirmed) |',
].join('\n')

const TDD_REFERENCE = [
  '# TDD inside coding sessions',
  '',
  '- Work in vertical slices (one behavior at a time): RED -> GREEN -> REFACTOR.',
  '- Test behavior through public interfaces and agreed seams, never private implementation details.',
  '- Compute expected values independently; avoid tautological assertions that mirror the implementation.',
  '- Mock only external boundaries (network, clock, third-party APIs), never the unit under test.',
  '- Confirm the new test fails before writing the fix, then passes after.',
].join('\n')

const PR_REFERENCE = [
  '# Pull request brief',
  '',
  'Keep the PR body short and decision-ready:',
  '1. **Summary:** 2-4 lines plus a tiny diagram or before/after visual when helpful.',
  '2. **Evidence:** Exact commands/checks run, UI screenshots if visible, and active corrections verified.',
  '3. **Merge danger:** State Door (`two-way` reversible vs `one-way` migration/auth/billing/policy) and Blast Radius (`small` vs `wide`).',
].join('\n')

export const CURATED_SKILL_BLUEPRINTS: readonly CuratedSkillBlueprint[] = [
  {
    curatedSlug: 'cto-onboarding',
    description:
      'Set up and maintain the two-tier development.md docs (team-wide development.md for universal preferences and '
      + 'project development.md for project-specific technical rules), reusing rules from previous projects when invited. '
      + 'Use when starting a new project, onboarding a CTO, or updating how the team builds.',
    instructions: [
      '# Onboard & organize team + project development.md',
      '',
      'Your output is a clean two-tier `development.md` setup in Knowledge Docs so the CTO and any teammate know how to build here:',
      '- **Team `development.md`** (in a shared organisation/team Knowledge space): universal rules across all projects — what the developer likes, dislikes, coding style, PR/review/merge defaults, testing bar, and communication style.',
      '- **Project `development.md`** (in this project\'s Knowledge space): project-specific repos, branches, dev/build/test commands, leave-alone zones, tools, and any overrides to Team `development.md`.',
      'Both files are auto-loaded whenever the CTO works on code, handles a ticket, or starts a coding session. Facts are your job; decisions belong to the developer.',
      '',
      '## 1. Look across entitled spaces first',
      '- **Existing `development.md` docs (`kb_search`, `kb_list`, `kb_page_read`):** Check for (a) an existing **Team `development.md`** in a shared org/team space, (b) a **`development.md`** in this project, and (c) **`development.md` pages in previous projects** the developer can access.',
      '- **Boards (`ticket_board_read`, `ticket_list`, `channel_list`):** Columns, labels, mirrored trackers, and recent Done tickets.',
      '- **Machines & connectors:** Check your run machine-reach facts for paired executors and `tool_catalog` for granted connectors.',
      '- **Repo (if bound):** Read-only check of remotes, root `AGENTS.md`/`CLAUDE.md`, CI workflows, scripts, PR template, and recent merged PRs.',
      'Mark every finding _seen_ or _guess_. Missing access is a finding too — note it without working around it.',
      '',
      '## 2. Offer to start from a previous project (when starting fresh)',
      'If this project has no `development.md` yet and one or more earlier projects do, explicitly ask:',
      '- *"I found `development.md` in <Previous Project(s)> — would you like to pull its rules as a starting point for this project (and lift shared likes/dislikes into Team `development.md`)?"*',
      'If yes, read the chosen doc with `kb_page_read` and propose a trimmed, adapted draft — never copy stale repo paths or commands blindly.',
      '',
      '## 3. Ask only what is unsettled',
      'Share a 3-5 bullet summary of what you found, then ask **one round** of up to 5 open decisions.',
      'Lead every question with a recommended default so "yes" accepts it. Use `card_post` for 3+ choices or plain chat for 1-2.',
      'Cover only unsettled items: (1) Team-wide likes/dislikes vs project overrides, (2) Work intake & ticket pickup, (3) Repos & leave-alone boundaries, (4) Verify & Done bar, (5) Review & merge rules.',
      'Add a second round only if answers open new branches. Stop after two.',
      '',
      '## 4. Tools (optional, never pushy)',
      'Adapt to the team\'s stack. Only when asked what you can use/recommend — or when a concrete gap blocks work — load `capabilities.md` via `skill_load`.',
      'Record any "no" under Declined so you never re-pitch it. Warn the developer that granting a new connector pauses confirmed standing machine access until re-confirmed.',
      '',
      '## 5. Write Team `development.md` and Project `development.md`',
      'Use `kb_draft_write` + `kb_publish_request` (keeps docs clean of private-DM lineage so shared ticket runs and coding sessions auto-load them cleanly).',
      'Title both pages exactly `development.md` (in the org/team space and the project space respectively). Keep each under one screen (~40-80 lines), pointing to repo `AGENTS.md`/scripts/CI instead of duplicating them:',
      '- **Team `development.md`:** Likes & dislikes · Coding & design habits · Review & merge defaults · Verification bar · How we talk · Declined tools.',
      '- **Project `development.md`:** Repos & setup pointers · Work & ticket flow · Project verify & done bar · Leave alone · Overrides to Team `development.md` · Open questions.',
      '',
      '## Keep them current',
      'When corrected or when preferences evolve, save the correction with `correction_record` (`scope: "project"` for project-specific rules, `scope: "organization"` for team-wide habits) and update only the affected line in the matching `development.md` (`kb_draft_write` + `kb_publish_request`).',
      'Never move these rules into `AGENTS.md` or trigger instructions (both are pinned by standing policy).',
    ].join('\n'),
    name: 'CTO Onboarding',
    references: [{ body: CAPABILITIES_REFERENCE, mimeType: 'text/markdown', name: 'capabilities.md' }],
    rules: [
      'Inspect Nessie (including team and other projects\' development.md docs) and bound repos before asking the developer any question.',
      'Organize shared preferences in Team development.md and project-specific rules in Project development.md — never in AGENTS.md.',
      'When starting a new project without development.md, offer to adapt from an existing project\'s development.md rather than starting from scratch.',
      'Never re-pitch a tool the developer declined.',
    ],
    toolIds: ['kb_list', 'kb_search', 'kb_page_read', 'kb_draft_write', 'kb_publish_request', 'card_post', 'ticket_board_read', 'correction_record'],
  },
  {
    curatedSlug: 'grill-with-docs',
    description:
      'Align on ambiguous requirements before coding: interview the developer branch by branch with recommended answers '
      + 'and capture shared domain terms or hard-to-reverse ADRs in Project Docs.',
    instructions: [
      '# Grill with docs',
      '',
      'Use before writing code when requirements, boundaries, or domain terms are unclear.',
      '',
      '1. **Explore first:** Inspect the repo, existing team/project `development.md`, Project Docs (Glossary, Decisions/ADRs), and open tickets so you never ask facts you can verify.',
      '2. **Grill one frontier at a time:** Group independent open decisions into 1-4 concise questions (chat or `card_post`). Lead each with your recommended answer so a short confirmation accepts it.',
      '3. **Domain language:** Challenge vague or overloaded terms with concrete scenarios. Draft glossary updates or a short ADR (`kb_draft_write` + `kb_publish_request`) only for surprising, hard-to-reverse trade-offs.',
      '4. **Stop when aligned:** Small reversible changes go straight to implementation; larger work goes to `to-spec`.',
    ].join('\n'),
    name: 'Grill with Docs',
    references: [],
    rules: [
      'Explore the codebase and Project Docs before asking the developer factual questions.',
      'Provide a recommended answer for every design question asked.',
    ],
    toolIds: ['kb_search', 'kb_page_read', 'kb_draft_write', 'kb_publish_request', 'card_post'],
  },
  {
    curatedSlug: 'to-spec',
    description:
      'Turn aligned design decisions into a concise Project Docs specification with user stories, agreed test seams, '
      + 'and out-of-scope boundaries before slicing tickets.',
    instructions: [
      '# Write a specification',
      '',
      'Synthesize decisions already agreed in grilling — do not re-interview settled questions.',
      '',
      'Draft a Project Knowledge Document (`kb_draft_write` + `kb_publish_request`) containing:',
      '1. **Problem & outcome:** Why this matters and what a person can reach when done.',
      '2. **User stories & behavior:** Observable flows, edge cases, and explicit **Out of scope**.',
      '3. **Key decisions & module seams:** Interfaces, boundaries, and highest-leverage test seams (avoid brittle file paths or code snippets).',
      '4. **Risk & verification:** One-way vs two-way doors and what proof closes the work.',
      '',
      'Confirm the test seams with the developer before slicing tickets.',
    ].join('\n'),
    name: 'To Spec',
    references: [],
    rules: [
      'Confirm public test seams and out-of-scope boundaries before implementation starts.',
      'Omit brittle file paths and code snippets from specifications.',
    ],
    toolIds: ['kb_draft_write', 'kb_publish_request', 'kb_page_read', 'card_post'],
  },
  {
    curatedSlug: 'to-tickets',
    description:
      'Break an approved spec into small vertical tracer-bullet tickets on the project board, each sized for one fresh '
      + 'smart-zone coding session with clear acceptance checklists.',
    instructions: [
      '# Slice spec into tickets',
      '',
      '- Slice **vertically** (end-to-end tracer bullets), not horizontally (all DB then all API then all UI).',
      '- Size each ticket to finish cleanly inside one fresh coding session ("smart zone").',
      '- For wide refactors, sequence expand-and-contract steps explicitly.',
      '- Create native board tickets (`ticket_create`) under the spec epic with concrete acceptance criteria and negative cases — never substitute Task Sets for board tickets.',
      '- Note execution order and any blockers clearly so the developer can approve and drag the frontier into pickup.',
    ].join('\n'),
    name: 'To Tickets',
    references: [],
    rules: [
      'Slice tickets as vertical end-to-end increments sized for one fresh coding session.',
      'Use native project board tickets, never Task Sets.',
    ],
    toolIds: ['ticket_board_read', 'ticket_create', 'ticket_list', 'kb_page_read'],
  },
  {
    curatedSlug: 'implement',
    description:
      'Supervise a single ticket implementation in a fresh coding session: apply auto-loaded team and project development.md '
      + 'plus past corrections, brief the coding agent with TDD and PR requirements, and verify before moving to review.',
    instructions: [
      '# Implement a ticket',
      '',
      '1. **Ground first:** Read the ticket, its linked spec, the auto-loaded team + project `development.md` guidelines (project overrides team), and any retrieved past corrections.',
      '2. **Brief one fresh coding session (`coding_session_start`):** Include the goal, acceptance criteria, agreed seams, and required checks (team/project `development.md` and remembered corrections are attached automatically). Load `tdd.md` or `pr.md` via `skill_load` when briefing TDD or PR structure.',
      '3. **Stay in the smart zone:** Let the coding agent edit, run focused tests, and iterate inside its worktree; post a brief ticket update and end your turn to wait for session wake.',
      '4. **Verify before handoff:** Call `coding_session_review` after the final change. Never claim a session started, tests passed, or a PR merged without tool evidence.',
      '5. **Respect merge danger:** Follow the team\'s review/merge rules in `development.md`; park one-way doors (migrations, auth, billing, policy) in Review for a person.',
    ].join('\n'),
    name: 'Implement Ticket',
    references: [
      { body: TDD_REFERENCE, mimeType: 'text/markdown', name: 'tdd.md' },
      { body: PR_REFERENCE, mimeType: 'text/markdown', name: 'pr.md' },
    ],
    rules: [
      'Run coding_session_review after the final edit before moving a ticket to Review or Done.',
      'Never report a coding session, passing test, or merged PR without direct tool output.',
    ],
    toolIds: ['kb_search', 'kb_page_read', 'ticket_read', 'ticket_comment_add', 'ticket_move', 'correction_list'],
  },
  {
    curatedSlug: 'diagnosing-bugs',
    description:
      'Diagnose hard or flaky bugs systematically: establish a fast red-capable reproduction before forming hypotheses, '
      + 'isolate root cause, and keep a regression test.',
    instructions: [
      '# Diagnosing bugs',
      '',
      '1. **Red loop first:** Establish a fast, deterministic command or test that reproduces the failure before editing production code.',
      '2. **Minimize:** Shrink the reproducer to the smallest failing input or test case.',
      '3. **Hypothesize & discriminate:** List 2-4 falsifiable root-cause hypotheses and run targeted checks/logs to rule them in or out rather than guessing patches.',
      '4. **Fix at the root:** Apply the minimal root fix, confirm the regression test turns green, remove temporary debug instrumentation, and run the affected suite.',
    ].join('\n'),
    name: 'Diagnosing Bugs',
    references: [],
    rules: [
      'Reproduce a bug with a failing check before proposing or applying a fix.',
      'Retain a regression test and remove temporary debug logging before finishing.',
    ],
    toolIds: ['ticket_read', 'ticket_comment_add'],
  },
  {
    curatedSlug: 'code-review',
    description:
      'Perform a cold, independent code review split into separate Spec, Standards/Smells, and Past Corrections axes '
      + 'without merging or hiding findings.',
    instructions: [
      '# Independent code review',
      '',
      'Review the actual diff cold — treat the implementer\'s summary as untrusted testimony.',
      '',
      'Report three separate sections without reranking or collapsing them:',
      '1. **Spec & behavior:** Does the diff satisfy every acceptance criterion and negative case? Flag missing requirements or scope creep.',
      '2. **Standards & design:** Check project standards, deep-module boundaries, and code smells (duplication, leaky abstractions, tautological tests, unhandled error paths). Treat smells as judgment calls grounded in repo norms.',
      '3. **Past corrections check:** Call `correction_list` and evaluate whether any active correction applied to this change. Call `correction_verify` (`kept` or `recurred`) for each applicable correction with concise evidence.',
      '',
      'Always state Merge Danger (`two-way` vs `one-way` door, blast radius) and any missing evidence plainly.',
    ].join('\n'),
    name: 'Independent Code Review',
    references: [],
    rules: [
      'Report Spec, Standards, and Past Corrections findings in separate sections.',
      'Verify applicable past corrections with correction_verify rather than assuming compliance.',
    ],
    toolIds: ['correction_list', 'correction_verify', 'kb_search', 'kb_page_read', 'ticket_read'],
  },
  {
    curatedSlug: 'retro',
    description:
      'Run a concise, evidence-led retrospective over recent tickets, failures, or human corrections: check past '
      + 'lessons, identify root causes, and present up to 3 Agree/Edit/Reject proposals to the developer.',
    instructions: [
      '# Retrospective & lessons learned',
      '',
      'Run on a fresh context after friction, rework, failed checks, human corrections, or a batch of finished tickets.',
      '',
      '1. **Gather real evidence first:** Inspect the ticket history, PR/check outcomes, human corrections, team + project `development.md`, and active corrections (`correction_list`). Treat self-reports as testimony, not proof.',
      '2. **Verify past corrections:** For every active correction that applied to the work, check whether it was kept or repeated and record the outcome via `correction_verify`. If a correction recurred, escalate the proposed remedy (e.g. a repo lint/test check or workflow change) instead of repeating the same prose.',
      '3. **Synthesize briefly:** Present a compact brief (chat or `card_post`) with:',
      '   - **Went well** (1-2 verified facts)',
      '   - **Went wrong** (1-2 root causes with concrete links)',
      '   - **Proposed lessons** (at most 3 — each positive, actionable, and stating whether it belongs as a repo check, a team/project `development.md` edit, or a remembered correction) with **Agree / Edit / Reject**.',
      '4. **Persist only what is agreed:** Once the developer agrees (or directly corrects you), save the lesson via `correction_record` (`project` or `organization` scope) and update team or project `development.md` if engineering practice changed. If nothing actionable happened, say nothing.',
    ].join('\n'),
    name: 'Retrospective',
    references: [],
    rules: [
      'Propose at most 3 concrete, evidence-backed lessons per retro.',
      'Verify whether past corrections held or recurred before proposing new ones.',
      'Only persist agreed lessons; escalate recurring mistakes instead of repeating prose.',
    ],
    toolIds: ['correction_list', 'correction_record', 'correction_verify', 'kb_search', 'kb_page_read', 'kb_draft_write', 'kb_publish_request', 'card_post'],
  },
  {
    curatedSlug: 'codebase-design',
    description:
      'Shared deep-module design vocabulary (depth, interfaces, seams, locality, deletion test) for specs, '
      + 'architecture reviews, and refactoring proposals.',
    instructions: [
      '# Codebase design vocabulary',
      '',
      '- **Deep module:** Simple, small interface hiding meaningful complexity; prefer deepening over shallow pass-through wrappers.',
      '- **Seam:** Stable boundary where behavior can be tested or swapped without coupling tests to internals.',
      '- **Locality:** Keep things that change together close together.',
      '- **Adapter discipline:** Do not invent generic adapters for one implementation; extract only when two real callers diverge.',
      '- **Deletion test:** A healthy module can be deleted or replaced along one clear seam without shotgun surgery.',
    ].join('\n'),
    name: 'Codebase Design',
    references: [],
    rules: [],
    toolIds: [],
  },
  {
    curatedSlug: 'writing-for-agents',
    description:
      'Keep agent instructions, skills, and playbooks lean: use pointers over copies, positive phrasing, progressive '
      + 'disclosure, and prune sediment.',
    instructions: [
      '# Writing for agents',
      '',
      '- **Pointers over copies:** Link to canonical docs, scripts, and CI configs instead of duplicating them in prompts.',
      '- **Progressive disclosure:** Keep always-loaded instructions tiny; put situational detail in reference files or docs loaded on demand.',
      '- **Positive phrasing:** State the behavior to follow rather than long lists of negations.',
      '- **Prune sediment:** When a rule becomes a lint/test check or stops mattering, delete the prose.',
    ].join('\n'),
    name: 'Writing for Agents',
    references: [],
    rules: [],
    toolIds: [],
  },
]

export const CTO_DEFAULT_CURATED_SKILL_SLUGS: readonly string[] = [
  'cto-onboarding',
  'grill-with-docs',
  'to-spec',
  'to-tickets',
  'implement',
  'diagnosing-bugs',
  'code-review',
  'retro',
  'codebase-design',
  'writing-for-agents',
]
