# Designed specialist teams and temporary workers

Owning surface: **Agent → Sub-agents** (copy says "sub-agent"; identifiers, routes, tables, tools keep `specialist`). Other editing doorways: Agent Designer chat (posts same saved diagram), agent's own tool on live human ask, MCP ([paired agents](paired-agents.md#agents)). A node opens the ordinary agent; a selected job shows actual branches + Stop. Purpose & switch save live as the whole relationship; adding always enables.

Designer discovery/readiness/operating-plan cards: [agent-design-proposals.md](agent-design-proposals.md). Dynamically proposed durable team jobs (one setup approval, job-only membership, profile pins, access recovery, lifecycle controls): [outcome-cooperation.md](outcome-cooperation.md) (reuses same projection/renderer and saves to ordinary roster below).

## Two kinds of delegation

- **Designed specialist:** ordinary `Agent` (own model/plan, instructions, tools, docs, access, owner). `AgentSpecialist` links coordinator -> specialist (`purpose`, `enabled`). DAG (shared across coordinators, nestable); represents agent work, never human hierarchy or UOA authority.
- **Temporary workers** (actual job branches, never saved roster):
  - `delegate`: disposable inline discovery branch (utility-model routing).
  - `history_lookup`: inline reader scoped to one conversation.
  - `spawn_subtask`: durable temporary agent + assignment (inherits parent core-doc snapshot, model subscription, run limits).
- Coordinators and specialists may launch temp workers. Inline workers cannot start more workers, peer/specialist jobs, or handoffs (enforced on advertised schemas, discovery, execution). Deadlines propagate through tool-effect ledger + checkpoint recorder (inner finishes before outer tool timeout); after cancel, no new inference/tools start.
- Durable local-model child cannot inherit parent's agent-specific device binding (refuses with explanation); inline workers keep parent's approved lane.

## Ready-made sub-agents

- Registry: `SUB_AGENT_TEMPLATES` in `packages/team-admin/src/sub-agent-templates/registry.ts`; wire keys `SUB_AGENT_TEMPLATE_KEYS` in `@nessie/schemas` (test enforces equality). First template: **Researcher** (`researcher.ts`; web lookup + cited sources/gaps/continuation advice).
- Difference vs [recruit](nessie-recruits.md): recruit is once/team from Agent Store with published skill; ready-made sub-agent is per coordinator with whole method in instructions.
- Backing template ([agent-templates.md](agent-templates.md)): superuser-published version for key, else code default. Multi-agent templates install all connected agents or fail atomically. `listSubAgentTemplates` returns name, summary, agent count; UI uses `appCopy` while matching, else template text.
- **Single implementation:** `addSubAgentTemplate` (`sub-agent-templates/add.ts`) backs tab button (`POST /api/v1/agents/:agentId/specialists/templates/:key`), Designer `agent_specialists_hire`, agent `agent_specialist_hire`, MCP `nessie_agent_sub_agent_hire`.
  - **Auth:** `mayCreateAgentsInSelectedTeam` + `resolveAgentEditAuthority` (via specialist viewer). Denied: `403 SPECIALIST_EDIT_DENIED`; unknown key: `404 SUB_AGENT_TEMPLATE_NOT_FOUND`; built-in / temp helper: `404 AGENT_NOT_FOUND`.
  - **Creation:** via `createAgentRecord` (owner = adder, coordinator's team & visibility, `Agent.subAgentTemplate` set), seeds `AGENTS.md` + `personality.md` (`ensureCanonicalAgentCore`), assigns portrait, writes enabled `upsertAgentSpecialist` edge (template purpose unless supplied).
  - **Model level:** `lowestChoosableTier` ([model levels](inference-model-availability.md)) open to adder (Admins-only taken only by admin); if place offers none, keep default.
  - **Tools:** `toolPolicyKeepingCategories` enables ordinary builtins in template categories (Researcher: `web`, `browser`), disables all other ordinary builtins. Never grants explicit-grant tools (cloud browser, deep research).
  - **Idempotency:** second add finds existing `subAgentTemplate` sub-agent, re-enables if paused, returns `created: false`. Unique team names: `Researcher`, then `Researcher (<coordinator>)`.
- **`addCustomSubAgent`:** same path, no template marker, default ordinary tools; called **only** by agent's `agent_specialist_hire` (tab/Designer/MCP create agent then connect in 2 steps).
- **Agent tool `agent_specialist_hire`:** ordinary builtin (`sharedAgentOnly`, `requiresLiveRequester` — live person turn only, never trigger/schedule/delegation/temp worker). Acts via `resolveActingMember` for self only; routing prompt names it only when held. Takes one of: `template`, existing `agentId` + `purpose`, or custom definition. `agent_specialist_status` with `candidates` lists addable agents only on ask (each name narrows reply disclosure).
- **Inherited teams:** edge links two agents only; enlisted agent keeps its own sub-agents. `agent_specialist_delegate` needs no live person (nesting works unattended; only hiring needs live requester).
- **Skill:** `docs/platform-skills/design-your-team/` (`defaultLoadMode: 'available'`, published via [platform skills](platform-skills.md)), read on demand via `skill_read` (pointed to by hire tool; never preloaded globally).

## Configuration and authority

- API + Designer share `@nessie/team-admin` services. Reads use live entitlements (no silent project filter).
- Create/update edge: edit authority on both regular agents in same org (system agents & temp children cannot join saved roster; Delivery Manager may use outcome-job membership, saving creates private ordinary coordinator). Remove edge: editor of either endpoint. Enlistment records authorizer + target owner; dispatch revalidates both.
- Coordinator never lends grants, Designer identity, project-operator authority, approvals, or executor conversation leases. Each assignment uses target's config + original requester's live access. Removing/disabling edge, deleting agent, or stopping job revokes active descendants. Public create-agent API rejects `parentAgentId` (internal creation only).

| Route under `/api/v1/agents/:agentId/specialists` | Purpose |
| --- | --- |
| `GET /` | Current graph; optional `revision` or `rootRunId` |
| `GET /candidates` | Existing agents caller may enlist |
| `GET /templates` | Ready-made sub-agents, already-added state, caller add permission |
| `POST /templates/:key` | Create ready-made sub-agent & connect; optional `purpose` |
| `PUT /:specialistId` | Set `purpose`, `enabled` |
| `DELETE /:specialistId` | Revoke edge; keep agents |

- Designer tools: `agent_specialists_read`, `agent_specialists_set`, `agent_specialists_hire`, `agent_specialists_remove`, `agent_specialists_present` (configure agents via normal agent tools incl. explicit grants). Form Design Assistant edits unsaved form + proposes diagrams; **Continue in chat** reaches whole-team Designer tools.

## Assignments and return

- **Return path:** durable assignment from human chat with shared agent answers original question (`interactive: false`). PA presence, dashboards, client channels, agent email rooms, email threads, and private UOA-owned agents keep own delivery paths. Outer assignment keyed by root, depth, coordinator, thread (parked worker extension may move parent run). Final message + `push:reply:<rootRunId>` commit together ([web-push.md](../web-push.md)); intermediate/inner/scheduled wakes send no push.
- **Revocation & notices:** recheck destination + source union at settlement, admission, publication. Revoked source stops before returning evidence to model and posts one localized access notice (no push). Lost destination suppresses even the notice. Expired receipt / transient failure stays retryable. Recheck completed results + capability requests before resuming.
- **Settlement & fencing:**
  - Server-owned root run ID reserved as sole final message ID (composer key cannot settle return). Pause uses current run ID for Continue.
  - Child fan-in owns checkpoint while children run; else auto budget continuation carries root + placement. Fresh chat reply must never adopt delegation checkpoint (even same user).
  - Under root lock: check Stop before saving answer; retire unused coordinator notes at settlement; check root settlement before fan-in or admitting another coordinator. Commit chosen message with fenced transition/durable delivery; announce recovery notice post-commit; replay content-free stream end on fail/cancel; stop outstanding children on fail or cancel. No push on pause/handover.
- **Sweep & retries:** use [persisted conversation route](../../worker/src/run/delegation/return-eligibility.ts) before page limit. Shared chat returns cap authority deferrals at **10 queue claims** (ordinary errors use queue failure limit); after exhaustion close run and queue notice recovery w/ fresh destination + stored source checks. Sweep takes new fence only if no live recovery path. For completed budget stop, recheck unclaimed checkpoint under root lock; retry notice only if no live wake/successor remains (include sources from consumed checkpoints). Rotate assignments before preflight (anti-starvation). Cleanup replays after question/agent deletion without re-admission.
- **Discovery & call:** `agent_specialist_status` (roster shows `level=low` on org models, else own model; explicit read so private names don't leak into shared rooms; feeds disclosure scopes; fresh coordinator turn may inspect ongoing/undelivered work for same requester in same conversation; delegated turns stay scoped to own root job) and `agent_specialist_delegate` (loaded via `tool_catalog`; inline worker cannot activate durable assignment/fan-out; catalog activation never grants resource access).
- **`AgentDelegation`:** owns assignment, brief, `dependsOn` (earlier assignments from same coordinator turn), requester, root job, exec/continuation runs, result, source lineage. Independent assignments overlap on existing run queues in isolated threads (shared specialist already in originating project channel may use fresh thread there w/ project grants; else authorized per-user DM; private agents keep DM). Auto-recall disabled on specialist invocations. PA-presence temp workers stay in originating shared channel (isolated threads, per-run principal, reduced tools; recheck live channel binding on admission).
- **Fan-in & lineage:** sweep claims one return + queues one continuation once all turn assignments settle (nested assignments settle upstream first). Failures/revocations return explicit states. Briefs, dependent results, final synthesis preserve disclosure basis + private-conversation lineage bidirectionally. Admission rechecks persisted trigger source union post-queueing. Revocation closes parked runs, tasks, waiting cards. Saved edge never opens unrelated DM history.
- **Topology limits (under root lock):** max **8 active assignments** and **4 delegation levels** (concurrency/topology only; no lifetime total cap on assignments/returns). Root shares durable usage + advisory effort targets across temp workers/utilities (crossing target never refuses/cancels).

## One diagram projection

- Chat + Sub-agents tab share graph DTOs and one Mermaid renderer (`render-team-diagram.ts`, custom line placement): solid arrows = saved specialists, dashed arrows = actual temp workers (legend shows dashed only when present). Default: saved roster; selected job adds branches + history.
- Card has faint 15px grid, corner controls, rounded boxes (`Name` + lighter `TeamDiagramNode.caption`, parsed at first colon of `Name: what it does`). Tab list below: agent's own sub-agents first (name only), then other team edges (purpose, level, non-ready state only).
- Saved chat message stores only `specialistTeamRef = { schemaVersion: 1, rootAgentId, revision }`. Revisions keyed by root agent + content hash, inserted with `skipDuplicates` then read back (never Prisma `upsert`, which fails losing concurrent readers on unique key). Every read filters labels/IDs/edges/accessible list against live viewer access (no leaks in Mermaid source or alt text). Bounds: **80 nodes, 160 edges** (mark when truncated).
- Designer proposal `diagram` block = structured planned graph (readiness w/ evidence; never a saved team). Model-authored Mermaid / form preview = **Proposed** draft. Bounded flowchart vocabulary, regenerated safe IDs, escaped labels; no HTML, scripts, external resources, or nav callbacks; stable fallback for malformed/partial streams. Expansion uses nav framework; text list gives full parity.
- Tests: [runtime](../testing/specialist-team-delegation.md), [diagrams](../testing/specialist-team-diagrams.md).

## Reading the exchange

- `GET /api/v1/agents/:agentId/communications` pages summaries from `AgentDelegation` + agent-to-agent mailbox records (search + single encrypted cursor across both, scanning past withheld rows). Detail route returns full stored brief/result/update + sender (hides system transcripts & injected instructions).
- Services: `listAgentCommunications` / `getAgentCommunication` (`@nessie/team-admin`). Recheck selected team, live participant visibility, original + actual destination membership, run provenance, body disclosure basis. Withhold entire summary (title, participants, preview) if detail unreadable. No admin private-chat override. Temp agents readable only via supervised invocation.
- Agent tools call same services w/ requester auth; internal read observer passes source channels, agent scopes, basis, original private authors (excluded from public DTOs) into tool's disclosure sink.
- Mailbox response = exact canonical reply linked by `mailbox:<id>` trigger + `run-reply:<runId>` reply keys (never timing/adjacent messages). Every drained mailbox trigger preserves `metadata.mailboxReplyRunId` (incl. multi-brief legacy batches). Updates into another agent's conversation join sender's history (both agents must stay visible). Revoked ownership stays revoked; exclusive delegation threads appear only as exchanges, not duplicate General conversations.

## Original human authority

- Live readers/editors carry original request proof; checks re-consume opaque receipt (never later login or saved role/local copy).
- Saved edge stores enlisting editor separately from requester. Prepare each original source before product locks; re-consume under locks (bound to exact edge revision, selected team, custody ref). Login replacement never renews revoked enlistment.
- Outcome setup revisions pin immutable approver actor, org, team, proof ref at first explicit approval (legacy bound approvals without source need new revision + approval; no backfill). Transient authority outages stay retryable.
- Erasing an approver keeps historical approval source + timestamp, clears person ref, blocks further invocations (new revision + approval required).
