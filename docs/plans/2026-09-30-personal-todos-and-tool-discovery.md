# Personal to-dos and tool discovery verification

## Problem and evidence

On 2026-09-30 a live FullSend Personal Assistant conversation could not discover
`todo_start`, `todo_step_update`, or `todo_template_propose`. The deployed worker
contains the definitions, but `todosEnabled=false` intentionally withholds them:
the organisation shares one PA row and existing inventories are agent-wide.
The assistant substituted a draft batch job, claimed 2/3 ready while all three
persisted items were pending, and repeatedly tried invalid workflow templates.

## Proposed fix

- Preserve shared-agent to-dos and all existing grants. Add nullable principal
  scope to instances and templates. Null means the existing shared-agent scope;
  PA rows require a trusted human principal, never a model-supplied identifier.
- Resolve scope in one shared boundary from agent kind and authenticated actor
  or immutable run identity. Fail closed for missing principals, shared-room PA
  presence, cross-person identifiers, and unscoped legacy PA records.
- Apply that scope to inventories, individual reads, claims, step mutations,
  template creation/edit/archive/activation, Run-now and scheduled adoption.
  Personal templates belong to the requester and can be saved active in their
  private PA conversation without publishing to organisation administrators.
  Shared-agent template proposals retain the existing administrator approval.
- Reuse the existing To-dos tab and chat progress card for the personal scope;
  ensure the personal assistant page exposes the tab and management actions to
  its principal. Personal realtime invalidations target that user only.
- Enable PA checklist tools only in its principal's private conversation and
  trusted personal scheduled execution, with scoped facts. Keep the shared-room
  presence withheld. Explain internal checklists and durable progress in the
  category guide; never substitute batch jobs or claim updates without receipts.
- No automatic membership/identity changes, no duplicate identity data, no
  blanket tool grants and no content heuristics.

## Systemic discovery audit

Audit the complete authoritative builtin inventory, every capability and guide,
list/open pagination, direct and grouped load/release, schema budgets, dynamic
connected-app/local-program discovery, restored runs, sub-agent isolation,
selection filters and per-call authorization. Add exhaustive tests asserting
all authorized operations can be reached and exactly loaded, withheld tools
stay withheld, reference guides never become executable, and authorization
remains independent from discovery. Inspect provider declaration projections
and execution dispatch for mismatches. Repair confirmed defects in this scope;
record unrelated operational/tool implementation failures separately.

## Verification and delivery

Run focused database tests for two principals sharing one PA, cross-person
read/claim/update/template refusal, schedules and missing-principal behavior.
Run catalog, admission, authorization and provider suites through Turbo with
DATABASE_URL set. Render the existing to-do UI headlessly and exercise creation,
progress and template reuse. Repeat natural conversational testing in FullSend
with the live provider after exact-SHA deployment, confirm database records,
and sample other non-destructive capabilities conversationally. Keep durable
results outside the worktree. Push one PR, merge only green required checks,
verify production promotion, then remove task worktrees and branches.

## Review

Kimix confirmed the root cause and requested the clarifications below (review
2026-09-30, durable evidence outside this worktree). Revised plan approved by Kimix before implementation.

## Expanded global-agent audit requested by the user

The user clarified that personal/global agents must behave privately for each
requester, including Agent Designer and Dashboard Designer. Inspect the existing
shared-blueprint/private-runtime split before deciding to duplicate agent rows.
Verify home DM ownership, live effective requester, memory and checkpoint scope,
private dashboard/document output, tool grants and connected-app/executor access,
activity/realtime reads, handoffs and unattended/shared-room execution. Apply
personal checklist scope to every built-in private home using that same
requester boundary. A shared blueprint is configuration, never a private state
or authority container. Keep specialist-only and resource-level authorization;
'all tools privately' is never a grant to another person's resources.


## Required review clarifications

- Private-home scope uses the trusted actor context (including persisted queued
  and resumed actor context), not `Run.principalUserId`, which names PA presence.
  Require the principal to equal the exact home DM owner. A PA trigger uses its
  validated execution origin; global identity tools still require a live turn.
  Kickoff adoption validates the same home owner and trusted origin before reads.
- Enable the durable `todosEnabled` flag on built-in private-home blueprints and
  bootstrap existing rows, while run admission withholds checklist tools outside
  the matching private home. Update the API availability/409 gate, trigger
  template validation, conversation tab availability, worker facts and per-call
  scope together. Global schedules remain forbidden.
- Personal instances/templates are invisible to other members and administrators
  even with direct IDs. Principal scope is immutable; no private-to-shared
  promotion path is added. Shared proposals refuse scoped sources; personal
  templates accept only intrinsic owner/home/agent material as specified below.
  An explicit user request can save their personal template active, using their
  private route authority. Shared templates retain admin publication approval.
- Update the original to-do plan's authorization and disclosure sections,
  personal-assistant-tools, global-agents, unified catalog contract and tools
  guides, plus AGENTS.md/CLAUDE.md signposts for the altered MCP contract.
- Audit and update `requiresTodos` projections in agent-tool-catalog and
  global-agent-catalogue, `agent_configure` output, private-home UI management,
  requester cache boundaries and realtime delivery. Task-owned Checklist is
  independent of these private inventories; private templates never become shared ticket snapshots.
- Database constraints enforce scope immutability and same-scope template copying;
  unscoped legacy rows on built-in agents remain inaccessible. The nullable
  principal is only an existing stable human reference, never profile data.

## Current audit findings

- PA, Agent Designer and Dashboard Designer live FullSend discovery reproduced
  the missing checklist tools. Designer setup and dashboard operation schemas
  were otherwise discoverable and loadable.
- Global home conversations are per-user, delegated tools use the live requester,
  and memory/checkpoint/connector/executor resource access is not owned by the
  shared blueprint. Keep this configuration/runtime split.
- Dashboard outputs belong to projects and inherit their audience. There is no
  personal-dashboard mode today; a private conversation does not change this.
  This change does not create such a mode or promise private project outputs.
- Exhaustive catalog regression tests enumerate every registered global blueprint,
  alongside PA and ordinary agents, and load every admitted builtin individually.
- Dynamic catalog addition updated operations but left the initial gateway
  capability directory stale. Add/drop now refreshes that directory. Invalid
  or over-budget batches install nothing, and guide entries explicitly label
  operations, groups and references.
- PostgreSQL isolation tests cover shared blueprint/two principals for PA and
  both designers; private worker template/progress and user-only event tests
  exercise the actual handlers. Existing ordinary-agent behavior is retained.
- Headless `pnpm --filter @nessie/admin test:e2e:personal-todos` renders the actual
  to-do components for a member's PA and global agent at desktop/phone widths,
  creates a template, updates progress and reuses it. Its API is a deterministic
  fixture; database tests separately prove persistence and isolation. Durable
  screenshots and logs live outside the worktree.

## Disclosure refinement (Kimix approved)

Private checklist names, instructions and receipts are private reads, including
structural prompt facts. Stamp the principal's user scope whenever those facts
(an inventory with at least one item) or tool results enter a run, so later project/document/mail writes retain their
existing disclosure checks. Saving a private template may accept only intrinsic
owner material: user scopes equal to its principal, channel scopes equal to
its exact current private home, and the audience of its exact agent or
server-resolved canonical parent. Any private-conversation lineage must be
authored by that same principal in that home. Other scoped sources or unknown
authors remain refused. Shared proposals still refuse every scoped source. This narrow
exception permits a requester to reuse their own checklist after reading it;
it adds no broader-source provenance mechanism or private-to-shared export.
Regression tests cover allowed own-user/home cases, other users/channels/projects
and unknown private authors, retained shared refusal, and source stamping.
Kimix also identified the missing user subscription on the activity socket;
the authenticated user's scope now joins its subscription union. A follow-up
migration preserves the existing composite foreign-key failure when the agent
parent is missing or belongs to another organisation.


Model-authored private standalone checklist titles/steps and step notes use the
same intrinsic owner/home/agent source predicate as personal templates. This prevents
foreign-source text from becoming an owner-stamped fact on a later run. Existing
same-principal template/to-do claims and status updates without a note remain
available after other reads. The step-update schema has no title/instruction
editing or other free-text write surface.

## Live recall regression and correction

After deployment, PA completed two of three tasks, saved an active private
template and reused it in another conversation with fresh pending steps. Agent
Designer also saved a private checklist/template. Dashboard Designer discovered
and loaded all three tools but its first write was refused: automatic thought
recall had injected other home/DM sources into a clean first-turn task before
the agent chose a read. Kimix approved extending the established offered-write
recall floor to private checklist tools. Automatic thought and history recall
now uses the same intrinsic owner/home/agent and private-author predicate before
injection, excluding legacy home thoughts without represented authors. Chosen
reads and durable conversation/checkpoint lineage keep their restrictions.

## Agent instruction audience regression

The 28 October FullSend context receipts identify an `agent` scope from the
ordinary agent's mandatory canonical instructions, alongside the expected
requester and home scopes. That scope caused every private `todo_start` to
fail before persistence. A verified private home already requires access to
that exact agent; its private checklist has a narrower audience. The shared
recall/write predicate therefore accepts that agent's audience and its
server-resolved canonical parent. It retains the source scope in the sink.

This also permits an authorized same-agent notebook read. The version's full
basis and private authors remain independent restrictions: another agent,
project, team, user, home or unknown source still refuses the private write.
An agent-owned document cannot erase a narrower source carried by its version.
Shared checklist writes and template proposals keep their existing refusal.
The focused `test:todo-source-admission` gate checks these boundaries, actual
private handler persistence and the offered-tool recall floor.
