import { listGlobalAgentBlueprints } from '@nessie/team-admin'

/**
 * Handoff routing (D8) — the research-routing precedent, one level over.
 *
 * Every agent that can talk carries one structural line saying which work
 * belongs to a built-in specialist and that `agent_handoff` is how it gets
 * there. Like the research block, it is derived from STRUCTURAL facts only —
 * whether the toolset actually assembled `agent_handoff`, and whether this run's
 * own agent is a global agent — and never from message content. *Whether* a
 * given request is that specialist's job stays the model's judgement, made from
 * the conversation in the person's own language.
 *
 * The specialist list is rendered from the blueprint registry rather than
 * written out, so a second global agent is in every agent's knowledge the deploy
 * it ships — the same discipline as the agent-documents and to-do blocks.
 */

export type HandoffRoutingFacts = {
  /** True when `agent_handoff` survived toolset assembly for this run. */
  hasHandoffTool: boolean
}

export const buildHandoffRoutingBlock = (
  facts: HandoffRoutingFacts,
): string | null => {
  // A global agent never sees the tool at all (`authorizeToolCall` withholds it
  // from any row carrying a `systemSlug`), so keying on the resolved toolset
  // covers the destination side too — there is no second condition to forget.
  if (!facts.hasHandoffTool) return null

  const specialists = listGlobalAgentBlueprints()
  if (specialists.length === 0) return null

  return [
    'Built-in specialists:',
    ...specialists.map((blueprint) =>
      `${blueprint.name} (${blueprint.slug}): ${blueprint.handoffSummary}.`,
    ),
    'For a matching request, explain where the work continues and call agent_handoff with the request and known facts. '
      + 'It opens the requester’s private chat with that specialist. For other work, keep responsibility.',
  ].join('\n')
}
