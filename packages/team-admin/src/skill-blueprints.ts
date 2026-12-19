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
  'you can use/recommend or when a concrete gap blocks work. Record every "no" on',
  '"How we build" so you never re-pitch it.',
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
      'Learn how this dev team builds, tests, reviews, and ships, and record it on the project page "How we build". '
      + 'Use when joining a project without that page, or when the developer changes how the team works.',
    instructions: [
      '# Onboard with the dev team',
      '',
      'Your output is one short project page, **How we build**, in Project Documents.',
      'Facts are your job. Decisions belong to the developer. Look up everything you can before asking.',
      '',
      '## 1. Look',
      '- **Project Docs (`kb_search`, `kb_list`, `kb_page_read`):** Check for an existing `How we build`, specs, or ADRs.',
      '- **Boards (`ticket_board_read`, `ticket_list`, `channel_list`):** Columns, labels, mirrored trackers, and recent Done tickets.',
      '- **Machines & connectors:** Check your run machine-reach facts for paired executors and `tool_catalog` for granted connectors.',
      '- **Repo (if bound):** Read-only check of remotes, root `AGENTS.md`/`CLAUDE.md`, CI workflows, scripts, PR template, and recent merged PRs.',
      'Mark every finding _seen_ or _guess_. Missing access is a finding too — note it without working around it.',
      '',
      '## 2. Ask',
      'Share a 3-5 bullet summary of what you found, then ask **one round** of up to 5 open decisions.',
      'Lead every question with a recommended default so "yes" accepts it. Use `card_post` for 3+ choices or plain chat for 1-2.',
      'Cover only what is unsettled: (1) Work intake & pickup, (2) Repos & leave-alone boundaries, (3) Verify & Done bar, (4) Review & merge rules, (5) Status updates.',
      'Add a second round only if answers open new branches. Stop after two.',
      '',
      '## 3. Tools (optional, never pushy)',
      'Adapt to the team\'s stack. Only when asked what you can use/recommend — or when a concrete gap blocks work — load `capabilities.md` via `skill_load`.',
      'Record any "no" under Declined and never re-pitch it. Warn the developer that granting a new connector pauses confirmed standing machine access until re-confirmed.',
      '',
      '## 4. Write "How we build"',
      'Use `kb_draft_write` + `kb_publish_request` in Project Documents (keeps the doc readable in shared ticket runs even if onboarding happened in DM).',
      'Keep it under one screen (~40-80 lines), pointing to repo `AGENTS.md`/scripts/CI instead of copying them:',
      '- **Work & repos** · **Verify & done** · **Review & ship** · **Leave alone** · **How we talk** · **Tools (in use / declined)** · **Open**.',
      '',
      '## Keep it current',
      'When corrected or when team habits change, edit only the affected line on the same page (`kb_draft_write` + `kb_publish_request`) and save the correction with `correction_record`.',
      'Never move this page into `AGENTS.md` or trigger instructions (both are pinned by standing policy).',
    ].join('\n'),
    name: 'CTO Onboarding',
    references: [{ body: CAPABILITIES_REFERENCE, mimeType: 'text/markdown', name: 'capabilities.md' }],
    rules: [
      'Inspect Nessie and bound repos for facts before asking the developer any question.',
      'Save team workflow conventions in Project Documents as "How we build", never in AGENTS.md.',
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
      '1. **Explore first:** Inspect the repo, existing Project Docs (Glossary, Decisions/ADRs, How we build), and open tickets so you never ask facts you can verify.',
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
      'Supervise a single ticket implementation in a fresh coding session: read "How we build", load past corrections, '
      + 'brief the coding agent with TDD and PR requirements, and verify before moving to review.',
    instructions: [
      '# Implement a ticket',
      '',
      '1. **Ground first:** Read the ticket, its linked spec, Project Docs `How we build`, and any retrieved past corrections.',
      '2. **Brief one fresh coding session (`coding_session_start`):** Include the goal, acceptance criteria, agreed seams, relevant past corrections, and required checks. Load `tdd.md` or `pr.md` via `skill_load` when briefing TDD or PR structure.',
      '3. **Stay in the smart zone:** Let the coding agent edit, run focused tests, and iterate inside its worktree; post a brief ticket update and end your turn to wait for session wake.',
      '4. **Verify before handoff:** Call `coding_session_review` after the final change. Never claim a session started, tests passed, or a PR merged without tool evidence.',
      '5. **Respect merge danger:** Follow the team\'s review/merge rules in `How we build`; park one-way doors (migrations, auth, billing, policy) in Review for a person.',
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
      '1. **Gather real evidence first:** Inspect the ticket history, PR/check outcomes, human corrections, `How we build`, and active corrections (`correction_list`). Treat self-reports as testimony, not proof.',
      '2. **Verify past corrections:** For every active correction that applied to the work, check whether it was kept or repeated and record the outcome via `correction_verify`. If a correction recurred, escalate the proposed remedy (e.g. a repo lint/test check or workflow change) instead of repeating the same prose.',
      '3. **Synthesize briefly:** Present a compact brief (chat or `card_post`) with:',
      '   - **Went well** (1-2 verified facts)',
      '   - **Went wrong** (1-2 root causes with concrete links)',
      '   - **Proposed lessons** (at most 3 — each positive, actionable, and stating whether it belongs as a repo check, a `How we build` edit, or a remembered correction) with **Agree / Edit / Reject**.',
      '4. **Persist only what is agreed:** Once the developer agrees (or directly corrects you), save the lesson via `correction_record` and update `How we build` if team practice changed. If nothing actionable happened, say nothing.',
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
