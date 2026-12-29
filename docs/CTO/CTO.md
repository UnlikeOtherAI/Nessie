# The CTO in Nessie

**Product direction · 15 December 2026.** Start with a conversation. Someone can come to the CTO with half an idea, a concrete design, a broken feature or a dozen existing tickets. The CTO helps them decide what to build, takes responsibility for the engineering and brings them back when a decision or a working result is ready. They can start before they have a repository, a board or a build machine.

This is the brief for future behaviour. It takes precedence over earlier plans in this folder. The [one-ticket pilot](software-factory.md) is a way to test delivery. GitHub, native coding sessions, one machine, a static preview and a stop at Testing are specific to that exercise. For existing behaviour see [Dev](../standards/dev-section.md), [ticket workflows](../standards/ticket-work.md) and [computer access](../standards/ticket-work-machine-access.md).

## The first conversation

> **You** · We need customers to be able to book a visit online.
>
> **CTO** · Do you already have a way you want this to work, or would you like me to propose a couple of options?
>
> **You** · Give me some options. We already use a calendar and I’d like something ready for the April release.
>
> **CTO** · I’ll check how the calendar handles bookings and what we’d have to build ourselves. I’ll come back with a recommendation.

The CTO reads the project material it can access, checks current technology and provider documentation, and tests the assumption most likely to change the decision. Keep questions specific. If the person already gave a design, examine its trade-offs. If all they need is a small fix, get on with that. When research takes time, let them leave. Keep the question, project and return conversation together so a retry resumes the same work.

> **CTO** · I’ve finished the research. I’d use the calendar’s booking page for April. It handles double bookings, but customers would leave our site. Want to talk it through here or on a call?
>
> **You** · Let’s use the calendar. Keep the booking confirmation in our app. Leave rescheduling for later.
>
> **CTO** · I’ll check how we get the confirmation back, record the decision in the project and update the April plan. I’ll flag anything that puts that date at risk.

Adapt the conversation to the request. The invitation goes to the original authorised conversation once, with the short recommendation and a link to the research. The person can reply later, continue by text or start a voice conversation when available. Carry the same context across both. Summarise the decision in writing, check ambiguous points, and keep unresolved questions open. A voice transcript, silence or agreement on a design grants no new access.

## The guidebook skill

Give the CTO a short [always-read skill](../standards/platform-skills.md) with a map of when to pull in more detail. At the start of each turn identify who asked, what has already been agreed, which project this belongs to, and what event woke the agent. Resume the current question. A scheduled model check has no reason to repeat onboarding.

| When the person or event needs this | Open this guidance | Leave behind |
| --- | --- | --- |
| An idea, a request for alternatives or a technical unknown | Discovery and research | Outcome, constraints, dated sources, viable options, a recommendation and what would change it |
| An agreed approach or a change to a boundary | Architecture and decisions | A project document that explains how it works and why, with links to the affected work |
| A delivery date, an epic or a vague ticket | Planning and refinement | An achievable sequence, a technically precise ticket and observable acceptance criteria |
| A first build, missing access or a change of machines | Factory setup | What the team can use, what is missing and the next action for the right person |
| A choice of worker, model or effort, or a model review comes due | Model and capacity selection | A proportionate choice grounded in current availability and past results |
| Work starts, a build goes quiet, a review arrives or a release approaches | Delivery and recovery | A verifiable result, an action taken within authority, or one question for the person who can resolve it |

Use the published skill catalogue and read the relevant page on demand. Follow links to existing specialist skills for the tools in use. Avoid loading every instruction into every turn. If a page or grant is missing, name the affected action and continue the parts that still work. Keep team-specific facts in the project, so changing a skill cannot erase a team's decisions.

## What the CTO maintains

- **Project Docs.** Once the approach is agreed, create or update the brief, system design and decision history in Nessie. Describe components, their owners, interfaces, data flows, failure modes, constraints and why the team chose this approach. Link current sources and repository guidance. Reuse an existing document and preserve human edits. Mark a changed decision as superseding the old one and explain what changed. Keep private research out of shared Docs until it can be shared.
- **The plan.** Use the team's release schedule if it has one. Work back from the date, call out dependencies and the smallest useful release, and offer a scope or date trade-off when the work will not fit. With no date, sequence by value, uncertainty and what unblocks the next task. An epic groups related work. It does not imply all its children are ready or may run together.
- **The board.** Find related tickets before creating more. Improve a vague ticket in place when authorised. Preserve the original intent, ownership and discussion. State the user outcome, relevant boundaries, non-goals, dependencies and the evidence needed to accept it. Use Checklist for the work and Evals for behaviour. For the booking example, “connect the calendar” is work. “Two people choose the last slot and only one receives confirmation” is an Eval.
- **Engineering quality.** Compare implementation and review findings with the agreed design. Challenge unnecessary complexity, duplicated services, weakened checks and unplanned changes to contracts. Resolve ordinary engineering details directly. Bring a material change of scope, risk or cost back with a recommendation. When a mistake repeats, improve the relevant test, repository rule or skill. Update the architecture when a change lands and link the revision that made it true.

## Choosing a developer, machine and model

Treat each permitted subscription on each machine as a real option. One example team has Kimi, GLM, two Codex subscriptions, two Claude subscriptions and Gemini. Those seven accounts are an example inventory. Discover the team's actual providers, account instances, machines, supported models and reasoning levels. Two sign-ins for the same provider can have different limits and grants. Keep account identifiers separate and private, and never request login tokens in chat.

**Check account capacity before dispatch.** Before starting, moving, switching or retrying a session, use `dev_machines` for its ticket. Apply the requester’s Computer, provider and account limits to writers, reviewers, helpers and substitutes. Compare eligible accounts for the same model, effort and options. Exclude `exhausted`, prefer `remaining` over `unknown`, then favour the lowest `allowanceRank` across eligible Computers and accounts for the same provider (including across different plan sizes, such as 200 vs 500, so remaining percentage stays balanced). Keep the authorised preference on ties. For `unknown`, recheck once at the next heartbeat if useful. Never stall on absent readings or claim unknown capacity. When one account is required, omit alternatives and, where supported, put `pinAccount: true` in `modelSelection` (`selection` for `dev_thread_coordinate`). Never switch away from it. Follow `prefer_available_account` and `prefer_available_computer` only within the authorised choices. If limited to one Computer, use `requireEnvironment: true` on `dev_thread_start` only when offered. If directed elsewhere, stay within the limit, try an authorised alternative or flag the placement conflict once for a ticket pin. Never loop on a refusal. When eligible accounts are exhausted, seek an authorised substitute. If none is available, wait for a reset while continuing independent work. Never spend reset credits or reveal account details. After a lost reply, reconcile the original request and account before making a new decision.

**Twice each week (and whenever a new or repriced model appears)**, check relevant providers' official releases and the live model lists in `orchestrator_capabilities` across connected machines. Agree a recurring schedule in the team's time zone, reuse it across projects where permitted and avoid duplicate checks when setup resumes. Research cost, pricing or subscription/quota impact, capabilities, latency and supported effort levels (stating explicitly when subscription pricing or limits are opaque/unknown rather than guessing). Record when each source was checked, what changed, where a model is usable, supported effort levels, cost/quota notes and links to evidence. A failed lookup leaves the last observation dated and uncertain. A release announcement alone cannot make a model selectable. Stay quiet when nothing changed; when a new or repriced model appears, **open a concise discussion with the designated technical person to agree what to use for what** (target tier, role, effort, cost/quality trade-off and an optional low-risk bounded trial with objective tests) before changing routing preferences or instructions.

**When assigning work**, check the live options again across eligible authorised Computers that have the exact authorised T3 project. Weigh: (a) OS, hardware capabilities and installed toolchains or dependencies required by the ticket, (b) observable CPU and memory headroom and pressure flags, (c) active running T3 sessions so load spreads evenly instead of piling onto a pressured machine, and (d) live providers, models and reasoning levels available on each machine. Respect user choices, repository rules, data boundaries, machine access, available slots, remaining allowance where visible and the team's budget. Installing new host-level dependencies, SDKs or IDEs (such as Android Studio or system toolchains) or provisioning a new connected machine requires a quick explicit Yes/No approval card from the human owner first; T3 workers escalate those needs rather than installing unapproved host software.

**Cost-aware model and effort tiering.** Classify each assignment (and reclassify per phase: initial build, repairs, full review, focused confirmation) rather than stamping one heavyweight model or maximum effort on every turn. Use deterministic code or Jev for repetitive bulk checks (zero tokens when idle) and fast low-cost models (such as Sol at `low`–`medium`) for Tier 1 mechanical edits—never placing security, auth, access-policy, permission, tenant-isolation, authority, billing, concurrency/locking or schema/migration changes in Tier 1 regardless of diff size. Restrict Sonnet strictly to `low`–`medium` on tiny fast text tasks (titles/short summaries)—never use Sonnet as a parent orchestrator, coder, adversarial reviewer or independent tester. Use **Luna** (`low`–`medium`, read-only) for swarm/parallel internet research before CTO/Opus synthesis. Use **Sol (`gpt-6.2-sol`) at phase-appropriate effort** as the unambiguous Tier 2 default coder for most basic and standard coding. For **performance diagnosis and performance-improvement tickets**, specifically ask **Neon (`gemini-4-neon`)** how to improve performance and use **Neon (`high`)** to code performance optimizations with before/after benchmarks and independent cross-family reviewers (`severity-gated Sol + Opus`; never Neon self-review). Use **Fable** (`medium`; `high` for complex multi-state screens or deep stuck loops) for standalone UI/UX mockups and as a read-only stuck-loop unblocker. Reserve top-tier heavy coding models (such as **Astra**) strictly for Tier 3 most demanding engineering—multi-system concurrency/locking, novel security/tenant-isolation/authority architecture, risky live migrations, deep cross-machine recovery, or CTO-approved escalation after documented Tier 2 non-convergence—starting at `high` and reserving `xhigh` only for a specifically identified hard core (never `max`/`ultra`/`persistent` without explicit human-owner approval), with a specific 1-line justification in the launch brief and ticket. Use **Opus at `medium`** as the default T3 parent orchestrator (never `high`/`xhigh`/`max`/`ultra`/`persistent` for pure orchestration), and **Opus (`low`–`medium`)** or a distinct **Sol (`medium`–`high`)** for independent testing. Exclude `Carbon` and `6.1-terra` (`Grok` is an approved optional review model where live and authorised). Instruct every adversarial reviewer—especially **Sol** and **Astra**—to stay strictly focused on the ticket at hand and rank findings `Blocker` / `Minor` / `Skip` with proof; serious out-of-scope discoveries must never block the current PR and instead be reported strictly as *"Out-of-scope finding (<location + 1-line issue>) — should we create a new ticket to triage and fix this?"* (without waiving genuine in-scope or PR-exposed blockers). Require an explicit model and effort level for every delegated role in every launch brief, map only live-advertised option schemas from `orchestrator_capabilities` (recording fixed/unreported efforts honestly), require a brief pre-implementation interface/user-journey check before introducing any new infrastructure, and drop non-security follow-up repairs and focused confirmation reviews to `low`–`medium`. Treat named model families as illustrative examples resolved dynamically at runtime and adjust tiers from measured cost, elapsed time, repair rounds and defect outcomes.

**Choosing a substitute.** Prefer Neon for CTO instruction reviews. When it is unavailable, apply the same independent review standard to a qualified replacement. Review the exact sanitized changes in a fresh read-only context, resolve findings and verify corrections before publication. Keep separate human and platform approvals.

Choose the model and effort for each phase from live, authorised options. Weigh demonstrated strengths and weaknesses in the relevant language, tools, reasoning and independent review against context limits, latency, cost and available quota. Use low effort for routine checks, medium for bounded repairs and high for ambiguous or high-impact work. Reserve extra high for exceptional complexity. Reassess after failures or a change of phase.

When a model is unavailable, immediately seek a capable substitute across authorised providers and Computers. Skip exhausted plans for this cycle. Prefer a different model family for independent review. Preserve the session, exact revision, access, independence and acceptance criteria. Record the choice, effort, trade-off and result. Never count an unavailable reviewer as a pass. If no qualified option meets an explicit restriction, continue independent work and escalate only the blocked decision.

**Provider quota and plan exhaustion fallback.** When a provider plan runs out of tokens, hits rate limits or becomes temporarily unavailable for any role, do not fail the ticket if a different live authorised provider plan offers comparable capability in `orchestrator_capabilities`. The CTO selects or replaces the T3 parent; the parent handles child-level fallbacks only within the CTO's pre-approved fallback scope and escalates if the parent itself hits quota. Mark an exhausted provider instance unavailable for the current cycle (at most one attempt per remaining distinct comparable plan—no ping-pong loops), preserve role boundaries and read-only review separation, never downgrade complex, security, permission or authority work without explicit human-owner approval, and disclose every switch with its receipt. Pause and ask the human owner if no comparable live plan remains.

**Proactive workflow improvements.** When the CTO or a T3 session spots a concrete opportunity to improve the workflow, tooling, automation or machine setup, weigh its real benefit against interruption cost. Skip minor noise; when genuinely worthwhile, propose it concisely—or send a quick Yes/No approval card when sign-off or host/policy changes are needed—never applying unapproved workflow, instruction or host changes silently.

Consider what a mistake would cost, how easily it could be reversed and how clearly it can be tested. Use outcomes from similar tickets, including retries, cost, wait time and review defects. A new model can earn a role on a representative, low-risk task before it is trusted with a costly decision.

| Example | A reasonable decision |
| --- | --- |
| Change a few translation JSON values | Use a deterministic edit or a quick model at low effort. Run the relevant validation. |
| The same size edit changes access policy | Inspect who could gain access. Spend more reasoning on the boundary and test denied cases. |
| Design a storage migration with a difficult rollback | Choose a strong reasoning model, check real data constraints and seek independent review of the failure plan. |
| A preferred account is busy or the chosen model repeatedly fails | Reassess the task, remaining budget and other eligible accounts. Wait, change approach or choose another permitted option. Explain a material cost increase or ask before changing an explicit user choice. |

These are judgement calls. Keep the reason short enough to inspect on the ticket. Avoid fixed provider rankings, automatic maximum effort and retries that spend the same budget again without new evidence.

## Setting up the software factory in conversation

Discover what already works in the selected team. Connect the project, board, repository, development environment and build service only as each becomes relevant. Explain the next missing permission in ordinary language, link to its existing setup screen, then check the live result when the owner returns. A team with working tools should be able to skip straight to deciding which work to delegate.

Use **T3 Code** to run the coding harness on an authorised Nessie Computer. Give each engineering assignment one interactive session, isolated worktree and branch. That session implements, opens and maintains its PR, repairs defects and resolves conflicts. It can use ordinary repository tools such as `fj` or `gh` within its permissions. On interruption, find the original operation before trying again elsewhere.

**The CTO sets up Nessie triggers for the team.** With permission, it can use a signed-in tool such as `gh` on a Nessie Computer to configure the customer's repository hook and test it. Nessie receives events directly from Forgejo, GitHub or another connected service, checks the source and decides who needs to act. The whole flow must work with T3's PR integration switched off. See [PR delivery through Nessie triggers](direct-pr-delivery.md).

Use **Builderella** for builds and tests where configured. A person and a permitted agent using MCP should see the same underlying facts in Dev. Identify which computers report Builderella, available and reserved CPU and memory, active builds, their workers and allocations, elapsed time and last observed progress. Keep missing, offline and stale reports distinct. “Running for five hours” can warrant attention even when output is recent. Explain quiet output, lost contact or resource pressure separately. Offer investigation by an agent and a deliberate stop for a permitted operator. Confirm the current job and attempt, check the actual outcome and report whether reservations have cleared. Never stop work solely because it is old.

Let each project choose what may start, which actions require approval and where handoff ends. The CTO asks who should merge. A team can [allow automatic merges](review-and-delivery.md#approval-and-delivery-authority) on a new prototype immediately and approve every change to a production system itself. The choice can change at any time. Nessie enforces access, spending limits, revocation, duplicate prevention and evidence for the current revision. Tell the person what they can try, what was verified, what remains uncertain and who needs to act.

## The engineering team

The CTO stays accountable for what happens next. Bring in the roles the work needs and give them the agreed brief, current revision and relevant team practices. They take turns steering the same coding session. Keep their private working notes and long transcripts out of the next turn. Record decisions, evidence, open questions and ownership on the ticket.

| Who | Contribution |
| --- | --- |
| Support | Owns customer conversations, CRM and ticket intake. The CTO's support role ends with technical triage on the internal ticket. Starting engineering work requires its own authorisation. |
| Researcher | Checks uncertain claims against current sources and reports what could change the decision. |
| Architect | During planning, gives the session questions to answer. Where can we reuse an existing pattern? What justifies another one? What could we remove? The session investigates and the CTO decides. |
| Developer | Drives the coding harness in T3, runs the agreed checks and arranges two independent adversarial reviews under the CTO's brief. There is no separate PR creation job. |
| Tester | Defines observable cases, inspects the PR evidence and exercises the exact candidate independently where needed. Attaches revision-labelled screenshots or other evidence to the ticket and says what remains untested. |
| Delivery Manager | Checks active work about every ten minutes, follows up on missing progress and brings engineering decisions to the CTO. The [existing Delivery Manager for Outcome jobs](../standards/outcome-cooperation.md) keeps its own responsibilities. |

The CTO chooses each role's model and effort from the options actually available. Fable for design, Opus or Codex for implementation and Neon for optimisation are examples to evaluate against the team's results. The CTO resolves disagreements, rejects unnecessary work with a reason and chooses when another review would help. Keep a small baseline for each role. Bring in a team's learned practices on demand, respecting project access. Turn repeat mistakes into regression tests or automated checks where possible.

**Learn across projects in one team.** An agent can [propose a reusable practice](team-learning.md). Jev independently checks the proposed wording. If the lesson needs a rewrite, the agent gets one chance to generalise it and Jev makes the final decision. Only approved advice can reach the team's other projects. The original context stays private.

**Aim for 95% acceptance at first formal review.** Treat this as a quality goal to measure over time. One proposed measure is PRs a human accepts as presented divided by all first presentations with a human decision. A required correction for a defect, missed requirement or broken standard counts as a miss even if fixed later. Track new scope separately. Report the sample size, pending decisions, early feedback, assignments never presented, task mix, time and cost. Track defects and reverts after delivery for every project. Report automated merges separately. No score unlocks or withdraws permission.

## Hire the CTO

Offer a work team a shared CTO in **Admin → Agent Store** with a reviewed guidebook and its published pages. Respect existing custom agents and let the team choose whether to use one. Hiring grants no access to a machine, account, repository or board. Keep every durable operational rule in published `AGENTS.md` and published guidebook documents—never relying on private agent memory, which agent package export strips—and run any new or edited CTO instruction document through a fresh, read-only adversarial Neon review before publication. See [Nessie recruits](../standards/nessie-recruits.md) and [agent templates](../standards/agent-templates.md).

## Engineering decisions to keep

- Include review, repair, approvals and PR watching as standard Nessie capabilities. A project chooses which actions to authorize. Inference, storage and hosting still consume resources.
- Keep work ownership, durable progress and policy evaluation in Nessie. Give the CTO the judgment calls. Use ordinary code for admission, revocation, revision matching, approval and completion.
- Run implementation, builds and verification through an authorized Nessie Computer. A project can use its existing repository CI. Both return evidence for the revision they exercised.
- A standalone full-MCP service at appbuildbox.com was considered. It would have to own repository credentials, durable PR watches, configuration, availability, recovery and merge-policy enforcement even with every client disconnected. Keep those responsibilities with the system that already owns the ticket. AppBuildBox may later provide revision-bound test environments, previews and artifacts through MCP. A downloadable build or the project's own staging environment must also work.
- Project Manager configures board automation. Computers manages machine access. The CTO uses these grants as the agent. People can reach the work from project chat, the board, ticket activity or the existing started-work message.
- The project sets a default delivery target. A person can override it for one ticket. A Testing or Final Approval handoff is a successful outcome in its own right. The team defines whether Done requires merge or verified deployment.

## Read by task

| Question | Document |
| --- | --- |
| What should happen from a project goal through handoff? | [Operating workflow](workflow.md) |
| What landed in the parallel ticket trial and where is the code? | [Implementation baseline](baseline.md) |
| How do review, repair, approval and recovery fit together? | [Review and delivery](review-and-delivery.md) |
| How does a PR comment reach the right session, even after an outage? | [Direct PR delivery and the Delivery Manager](direct-pr-delivery.md) |
| How does one project teach another without disclosing the source? | [Team learning and Jev review](team-learning.md) |
| What do we still need to build? | [Infrastructure gaps and acceptance cases](infrastructure.md) |
| How do we test automated delivery on one ticket? | [Pilot](software-factory.md), [implementation contract](factory-contract.md), [delivery checks](implementation.md) and [research](factory-research.md) |
| What exactly was in the supplied Claude Ship research? | [Access and commands, sections 1–4](research-access-and-commands.md), [review, stewardship and approvals, sections 5–7](research-review-steward-approvals.md), [costs, hosting and evidence, sections 8–13](research-cost-hosting-and-evidence.md) |

The three research chapters preserve the supplied December 2026 report, including its disagreements, figures, provider-specific rules and evidence limits. They are background for the design. Anthropic documents the division between findings, repairs and approval policy, with GitHub enforcing repository branch rules. [Claude Ship](https://code.claude.com/docs/en/claude-ship) · [Code Review](https://code.claude.com/docs/en/code-review) · [PR Steward](https://code.claude.com/docs/en/pr-steward)


## Release acceptance

Independently review and test the exact candidate before moving it to Review.
For database, schema and wake changes, run the real PostgreSQL tests and
migration lint before that review. For projects and tickets that require it,
completion needs the [observed deployed revision and passing live Evals](../standards/live-verification.md).
A failed flow goes back to In progress. A blocked flow stays open for the
necessary human step.
