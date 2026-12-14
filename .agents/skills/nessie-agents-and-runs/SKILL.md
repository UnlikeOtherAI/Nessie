---
name: nessie-agents-and-runs
description: >-
  Nessie agent lifecycle, ownership, documents, memories (remember.ninja),
  voice/reactions/cards, Jev channel decisions, approvals, disclosure boundaries
  & safeguarding, run budgets/checkpoints/context capacity, global agents,
  Designer/specialist teams, personal-assistant tools, working context, goals,
  and scheduled messages. Use before editing agent behavior, worker runs,
  approvals, memory, or disclosure logic.
---

# Nessie Agents, Runs, Memory & Disclosure

## Agent ownership, core docs, portraits & memories

- **Ownership & edit authority:** An agent belongs to a person, the org tree is a read-time JOIN, and ownership (not org-owner role) decides who may edit which field. Read [agent ownership](../../../docs/standards/agent-ownership.md).
- **Deletion & portraits:** Agent deletion, optional document ZIP, and retained Retired Agent references follow [agent deletion](../../../docs/testing/agent-deletion.md). Portrait styles, free shop stock, and billed redraws follow [agent portraits](../../../docs/standards/agent-portraits.md).
- **Core agent documents:** Every ordinary agent has canonical `AGENTS.md` and `personality.md` versions in its `@nessie/knowledge` home (run admission pins and authorizes them; remaining files and idempotent `kb_folder_create` use ordinary tools). Read [agent documents](../../../docs/standards/agent-documents.md) and [repair verification](../../../docs/testing/agent-core-restore.md).
- **Agent memories (`remember.ninja`):** Shown, corrected, and forgotten under Advanced › Memories as the person looking inside the selected team through one memory gate; Memory in Apps › Integrations holds the connection and Check connection; Remember's source callback answers statelessly; pairing uses one shared env secret verified on deploy; maintenance fences bind original external UOA team; explicit local personal preferences stay reviewable when disconnected (`test:local-memory`; protocol gate `test:remember-protocol` with `DATABASE_URL` + hosted test ring). Runs recall under the room's gate and admit post-run as requester. Read [agent memories](../../../docs/standards/agent-memories.md) (Windows: [pipe relay](../../../docs/standards/agent-memories.md#same-machine-development-pairing)).

## Disclosure boundaries, supervision & safeguarding

- **What an agent read decides who may read its answer:** Every read entering a run's context must feed `ConsumedSourceSink` in the same change (an empty basis is unrestricted, so a forgotten read fails open). Platform-assembled context (recall, unattended room history) never restricts a reply in its own room. Automatic recall takes only room-wide content; narrower content is fetched on request as that person; writes elsewhere follow [requester authority](../../../docs/standards/disclosure-boundaries/requester-authority.md) (what they can read, never who wrote it). Authorized executor access has no extra private-conversation write veto. Read [disclosure boundaries](../../../docs/standards/disclosure-boundaries.md).
- **Member supervision & safeguarding (sole exception):** Team admins reading a supervised member's agent conversations (member is informed) follow [member supervision](../../../docs/standards/member-supervision.md); conclusions (notify supervisor or withhold for safeguarding reviewer) follow [safeguarding review](../../../docs/standards/safeguarding-review.md); admin guidance, agent hours, and allowed agents follow [member agent rules](../../../docs/standards/member-agent-rules.md).

## Voice, reactions, cards, Jev & approvals

- **Agent voice, reactions & 👀 working marker:** Colleague-length replies, react rather than reply when registering without answering, paint 👀 on the message being worked. Read [agent voice](../../../docs/standards/agent-voice.md). Compact product concepts and per-conversation access (including external-agent host-context contract) use the same standard (`test:product-awareness` on `@nessie/worker`, `@nessie/runtime`, `@nessie/api`).
- **Agent chat cards:** One card system with a closed block vocabulary; press claimed once via conditional UPDATE writing a real user message; buttons may carry a prepared tool call running once before any model turn. Read [agent cards](../../../docs/standards/agent-cards.md).
- **Jev channel decisions:** Room Details ("How agents respond") and Personal Assistant share the enum policy; configured work carries its authorizer through queued runs; rooms without a policy ask Jev first and the generative orchestrator only on Jev's doubt (completion review and watch disposition follow the same pattern). Read [channel decision policy](../../../docs/standards/channel-decision-policy.md).
- **Approvals:** Answered in the conversation they came from — there is no approvals list. Every request writes a card into a thread (isolated specialist assignments use their own thread; approvers without access receive the card in their own Personal Assistant thread). Read [approval gating spec](../../../docs/approval-gating-spec.md) → "Core rules".
- **Agent communications & prior work:** Conversation history, attributed updates, and readable specialist exchanges share existing surfaces and access gates; read [agent communications](../../../docs/standards/agent-communications.md).

## Run budgets, checkpoints, context & feedback

- **Stack, budgets & run lifecycle:** Advisory effort targets (metering, prompt suggestions, compaction), budget alerts, and active-run controls follow [tech and run budgets](../../../docs/standards/tech-and-run-budgets.md).
- **Context & checkpoints:** Fitting work to the context window and busy-model waits follow [context capacity](../../../docs/standards/context-capacity.md); checkpoints, crash recovery, and completion follow [run checkpoints](../../../docs/standards/run-checkpoints.md). Main response length is prompt-guided, never an application token ceiling; verified provider completion capacity applies before root reservation/transport (`test:output-capacity`).
- **System tool feedback:** Intrinsic procedure-only agent feedback, trusted source IDs, durable semantic indexing, and super-admin review surface follow [system tool feedback](../../../docs/standards/system-tool-feedback.md).
- **Working context & goals:** Admitted working context, strategy settings, exact assignment protection, and evidence follow [working context](../../../docs/standards/working-context.md). Explicit goal ownership, root technical admission, and criterion-linked completion follow [goals standard](../../../docs/standards/goals.md) (goal tools never grant authority or enable ordinary-chat continuation).

## Global agents, Designer, PA tools & specialist teams

- **Global agents & Designer overrides:** App-provided agents are code blueprints, one `systemManaged` row per org, reached via per-user single-agent DM. Designer tool-policy overrides and catalogue defaults (positive entries are not an allowlist) follow [global agents](../../../docs/standards/global-agents.md) (including [CFO](../../../docs/standards/global-agents.md#cfo)).
- **Conversational Agent Designer:** Acts only with the live requesting member's authority; generic updates reject protected keys; protected builtins/MCP tools use specialist grant service; DeepWater revocation waits for unlaunched briefs and open launcher runs. Read [Agent Designer capabilities](../../../docs/plans/2026-09-20-agent-designer-capabilities-and-output-recovery.md) and [operating proposals](../../../docs/standards/agent-design-proposals.md) (`agent_design_discover` + diagram proposal cards).
- **Specialist teams, outcome cooperation & generic workers:** Reusable teams, ready-made sub-agents (Researcher on cheapest permitted level), Designer & Sub-agents tab graph/return contract follow [specialist teams](../../../docs/standards/specialist-teams.md); Manager–Designer outcome assignments follow [outcome cooperation](../../../docs/standards/outcome-cooperation.md); generic task workers follow [generic workers](../../../docs/standards/generic-workers.md).
- **Agent Store, recruits & templates:** Publication/review/installation follow [Agent Store](../../../docs/standards/agent-store.md); Nessie-provided hires (Sales Director, UI-only hire, no MCP tool) follow [Nessie recruits](../../../docs/standards/nessie-recruits.md); superuser package editing/publishing and agent package downloads follow [agent templates](../../../docs/standards/agent-templates.md).
- **Personal-assistant tools & checklists:** PA tools call the exact same function and mirror the exact authorization of the UI button; `tool_catalog` handles discovery ([operation discovery](../../../docs/standards/personal-assistant-tools.md#discover-operations)); PA holds all builtins unless declared for another agent kind; ordinary agents reach setup verbs via `project_operator` / `project_creator` grants; live PA/Designer `project_delete` follows [personal-assistant tools](../../../docs/standards/personal-assistant-tools.md). Built-in agents keep requester-private checklists in their exact home conversations ([personal todos & tool discovery](../../../docs/plans/2026-09-30-personal-todos-and-tool-discovery.md)).
- **Scheduled messages:** Exact agent-authored message scheduling and always-available tools follow [scheduled messages](../../../docs/standards/personal-assistant-tools.md#exact-scheduled-messages-for-every-agent) (`test:scheduled-messages`).
