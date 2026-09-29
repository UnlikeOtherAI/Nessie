import { REPLY_PLACEMENT_INSTRUCTIONS } from './reply-placement.js'
import { parseAcknowledgeEmoji, type AgentMention } from '@nessie/schemas'

import type { DecisionModelClient } from './decision-model.js'
import { judgeChannelEngagement } from './engagement-decisions.js'
import { isCreditsExhaustedError } from './inference/types.js'
import type { LedgerAttribution } from './ledger.js'
import type { ModelClient, ModelMessage } from './model.js'

export type OrchestratorAgent = {
  id: string
  /**
   * Stable model-facing candidate id. A PA presence needs this because several
   * members can contribute the same singleton Agent id to one channel.
   */
  engagementId?: string
  name: string
  /** Owner of a shared-channel PA presence; absent for ordinary bindings. */
  principalUserId?: string
  role: string
  systemPrompt: string | null
}

/**
 * Where a reply belongs. `thread` keeps the answer inside the exchange that
 * asked for it; `channel` posts it as a standalone contribution to the room.
 * Absent ≡ the default (thread). This is a judgement about meaning, so it is
 * made by the model — never by inspecting the message text in code.
 */
export type ReplyPlacementDecision = 'thread' | 'channel'

export type OrchestratorDecision =
  | {
      action: 'reply'
      agentId: string
      principalUserId?: string
      replyPlacement?: ReplyPlacementDecision
      /** Pinned channel-policy work, retained when a busy agent queues the turn. */
      promptOverride?: string
      /** Policy work without a conversational reply is budgeted as automation. */
      background?: boolean
      // Configured work uses the policy author's authority, including when answering too.
      policyWork?: boolean
      /**
       * A one-on-one reply that goes back to an earlier message: which one, and
       * how the answer points at it (docs/standards/reply-threads.md →
       * "One-on-one rooms"). Read by the run from the trigger's pinned snapshot.
       */
      earlierMessageId?: string
      earlierReference?: 'mention' | 'link' | 'thread'
      /** Do what was asked and mark the message done instead of writing a reply. */
      acknowledgeWhenDone?: boolean
    }
  | { action: 'acknowledge'; agentId: string; emoji: string; principalUserId?: string }
  | { action: 'none' }

const engagementIdFor = (agent: OrchestratorAgent): string =>
  agent.engagementId ?? agent.id

export { parseAcknowledgeEmoji } from '@nessie/schemas'

const parseReplyPlacement = (value: unknown): ReplyPlacementDecision | undefined =>
  value === 'thread' || value === 'channel' ? value : undefined

/**
 * Thread-following predicate. An agent *follows* a thread once it has authored a
 * message in it — provable straight from the data, no extra schema. Given the
 * candidate agent ids for a channel and the set of agent ids that have authored
 * in the thread, return the candidates that are following.
 */
export const selectFollowingAgentIds = (
  candidateAgentIds: readonly string[],
  authoredAgentIds: Iterable<string>,
): string[] => {
  const authored = new Set(authoredAgentIds)
  return [...new Set(candidateAgentIds)].filter((id) => authored.has(id))
}

/**
 * The decisions an explicit composer @mention makes on its own.
 *
 * The API validated each entity before it entered the payload, so the selected
 * id is the exact structural address — never a name read out of the message
 * text. PA presences additionally match on their owner because several members
 * share the one agent row inside a channel.
 *
 * Exported because it has a second caller: the conversation branch of the
 * orchestrator (`worker/src/run/orchestrate.ts`) composes a thread's own agent
 * with whoever the person also addressed, and a second mention resolver written
 * beside this one is a resolver that drifts from it.
 */
export const resolveMentionedAgentDecisions = (
  agents: readonly OrchestratorAgent[],
  agentMentions: readonly AgentMention[] | undefined,
): OrchestratorDecision[] => {
  const decisions: OrchestratorDecision[] = []
  const addressed = new Set<string>()
  for (const mention of agentMentions ?? []) {
    const candidate = agents.find(
      (agent) =>
        agent.id === mention.agentId
        && agent.principalUserId === mention.principalUserId,
    )
    if (!candidate) continue
    const engagementId = engagementIdFor(candidate)
    if (addressed.has(engagementId)) continue
    addressed.add(engagementId)
    decisions.push({
      action: 'reply',
      agentId: candidate.id,
      ...(mention.principalUserId ? { principalUserId: mention.principalUserId } : {}),
      replyPlacement: 'thread',
    })
  }
  return decisions
}

/**
 * Invisible channel orchestrator. Reads a user message, considers which
 * bound agents are present and what they do, and decides if/how an agent
 * should engage.
 *
 * Returns an array of decisions so a single message can @mention multiple
 * agents and have each one respond. An empty array means no action.
 *
 * Rules:
 * - The orchestrator engages agents ONLY in response to a human message
 *   (`triggerIsHuman`). An agent's own reply — or an agent @mentioning another
 *   agent — never triggers a reply. This is the hard anti-loop guard: it stops
 *   agent↔agent ping-pong and self-retriggering after an agent has replied.
 * - If the message @mentions only users (no agents): no action
 * - If the message @mentions one or more agents by name: reply for each
 * - Thread-following: an agent in `followingAgentIds` (one that has already
 *   posted in this thread) is a strong engagement candidate for a new human
 *   message even without a fresh @mention, so it does not go deaf in a thread it
 *   joined. Following never *forces* a reply — the LLM decision below may still
 *   decline — and it still returns at most one non-mention reply, so multiple
 *   followers never stampede a thread.
 * - Otherwise: ask Jev which agent (if any) should engage, when this
 *   installation has it (`decisionClient`), and use its answer when it is sure
 * - Only when Jev is absent, unsure or failing: ask the LLM
 */
export const decideAgentEngagement = async (
  modelClient: ModelClient,
  input: {
    agents: OrchestratorAgent[]
    content: string
    recentMessages: Array<{ role: string; content: string; agentName?: string }>
    // True only when the triggering message was authored by a human. When false,
    // the orchestrator engages no one — see the anti-loop guard above.
    triggerIsHuman: boolean
    // Ids (a subset of `agents`) already following this thread. Empty for PA DMs,
    // whose single agent already answers every message on its existing path.
    followingAgentIds?: string[]
    // Composer selections are stored as id-keyed mention entities. A PA
    // presence adds its owner id; display text is never an identity key.
    agentMentions?: AgentMention[]
    // Attribution for the engagement-decision LLM call so its tokens are billed
    // to the originating org/channel/thread/actor.
    usage?: LedgerAttribution
    /** Jev, asked before the generative call; see `judgeChannelEngagement`. */
    decisionClient?: DecisionModelClient
  },
): Promise<OrchestratorDecision[]> => {
  if (input.agents.length === 0) {
    return []
  }

  // Anti-loop invariant: only human messages engage agents. An agent reply (or
  // an agent-authored @mention) can never cascade into another agent reply.
  if (!input.triggerIsHuman) {
    return []
  }

  if (input.agentMentions && input.agentMentions.length > 0) {
    return resolveMentionedAgentDecisions(input.agents, input.agentMentions)
  }

  // Fast path: collect every agent explicitly @mentioned.
  const mentionedReplies: OrchestratorDecision[] = []
  const mentionedIds = new Set<string>()
  for (const agent of input.agents) {
    const escaped = agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // PA presences are structured-only. Their display/mention projection lands
    // in the next slice; accepting the singleton's bare name here would make
    // two members' PAs indistinguishable and could address both by accident.
    if (
      agent.principalUserId === undefined
      && new RegExp(`@${escaped}(?:\\s|$|[^\\w])`, 'i').test(input.content)
    ) {
      const engagementId = engagementIdFor(agent)
      if (!mentionedIds.has(engagementId)) {
        mentionedIds.add(engagementId)
        // Being addressed by an explicit @mention is a structural fact, not an
        // interpretation: the answer belongs to the asker's exchange, so it is
        // always threaded.
        mentionedReplies.push({ action: 'reply', agentId: agent.id, replyPlacement: 'thread' })
      }
    }
  }
  if (mentionedReplies.length > 0) {
    return mentionedReplies
  }

  // If there are @mentions but no agent matched, assume user-to-user — stay silent
  if (/@\w/.test(input.content)) {
    return []
  }

  // Jev's lane is this installation's client under this call's attribution;
  // without either there is no lane, and the generative call below answers.
  if (input.decisionClient && input.usage) {
    const judged = await judgeChannelEngagement({ client: input.decisionClient, usage: input.usage }, {
      agents: input.agents,
      content: input.content,
      followingAgentIds: input.followingAgentIds ?? [],
      recentMessages: input.recentMessages,
    })
    if (judged) return judged
  }

  // LLM decision: should any agent engage? Annotate the agents already
  // following this thread so the model keeps them engaged on follow-ups.
  const followingIds = new Set(
    (input.followingAgentIds ?? []).filter((id) =>
      input.agents.some((agent) => engagementIdFor(agent) === id),
    ),
  )
  const agentDescriptions = input.agents
    .map((a) => {
      const engagementId = engagementIdFor(a)
      const following = followingIds.has(engagementId) ? ' [already participating in this thread]' : ''
      const summary = a.systemPrompt?.slice(0, 120) ?? 'general assistant'
      return `- "${a.name}" (id: ${engagementId}, role: ${a.role})${following}: ${summary}`
    })
    .join('\n')

  const conversationContext = input.recentMessages
    .slice(-5)
    .map((msg) => `${msg.agentName ?? msg.role}: ${msg.content.slice(0, 150)}`)
    .join('\n')

  const systemMsg: ModelMessage = {
    content: [
      'You are an invisible channel orchestrator.',
      'Decide whether an available agent should respond to the latest human',
      'message and, if so, where that answer should be delivered.',
      'Resolve follow-ups against the human requests in the recent conversation.',
      'A request to retry an agent\'s earlier answer or refusal needs that agent',
      'to reply, even without a question mark, a new @mention or a thread-follow',
      'marker. Interpret that continuation in the human\'s language.',
      REPLY_PLACEMENT_INSTRUCTIONS,
      '',
      'Available agents in this channel:',
      agentDescriptions,
      '',
      'Rules:',
      '1. If the message is clearly directed at or relevant to',
      '   one agent\'s expertise, return:',
      '   {"action":"reply","agentId":"<id>"}',
      '2. If the latest message is a direct question',
      '   (e.g. ends with "?", or starts with what/why/how/when/where/who)',
      '   AND any agent has participated in the recent conversation OR',
      '   has expertise matching the question\'s topic, return',
      '   {"action":"reply","agentId":"<id>"}',
      '   — pick the agent most recently active on that topic.',
      '   Treat a leading filler like "hey" as throat-clearing,',
      '   not as addressing a specific human.',
      '3. If an agent is marked [already participating in this thread]',
      '   and the latest human message continues that conversation',
      '   (a follow-up instruction, correction, answer, or comment on',
      '   the ongoing work — not only a question), return',
      '   {"action":"reply","agentId":"<id>"} for that agent even with',
      '   no @mention: it joined the thread, so it stays engaged. If two',
      '   or more participating agents could reply, pick only the single',
      '   most relevant one. Still return {"action":"none"} when the',
      '   message is clearly aimed at another human or is unrelated',
      '   side-chatter.',
      '4. If the message wants an agent to register it but not to say',
      '   anything back, return:',
      '   {"action":"acknowledge","agentId":"<id>","emoji":"<emoji>"}',
      '   This is the colleague who reacts 👍 instead of typing "ok".',
      '   Use it for a thank-you or a short closing remark ("thanks",',
      '   "ok", "noted"), and equally for a statement that is telling',
      '   the agent something rather than asking it anything — an FYI,',
      '   a heads-up, a "the router is back up", a decision already',
      '   made. A prose reply to those is noise. Pick an emoji that',
      '   fits what was said (👍 to confirm, 🎉 for good news, 👀 when',
      '   you have seen it and will act later). Prefer this over',
      '   {"action":"reply"} whenever a reply would carry no',
      '   information the person does not already have.',
      '5. If the message is clearly a conversation between users,',
      '   a greeting to a specific named human,',
      '   or not relevant to any agent, return: {"action":"none"}',
      '6. When the topic is unclear AND no agent is contextually',
      '   relevant, return: {"action":"none"}.',
      '   Agents should not intrude on purely human conversations,',
      '   but they SHOULD answer direct questions in their own',
      '   working channels.',
      '',
      'Every "reply" decision also carries "replyPlacement",',
      'which says where the reply belongs:',
      '- "thread": when the human has not requested the main channel,',
      '  the reply is owed to the latest message —',
      '  it answers it, continues that specific exchange, or',
      '  reports on what that message asked for — so it stays',
      '  attached to it and does not interrupt the room.',
      '- "channel": the human requested the main chat/channel,',
      '  including a retry of that request, or the reply stands on its own as a',
      '  contribution addressed to everyone in the room rather',
      '  than to the exchange that prompted it.',
      'Choose the human-requested destination before applying either default.',
      'A retry of an unfulfilled main-chat request belongs in "channel",',
      'even though the retry is part of an exchange. A previous assistant',
      'claim that it cannot post does not change the requested destination.',
      'If no destination is requested and the distinction is unclear, use "thread".',
      'Shape: {"action":"reply","agentId":"<id>",',
      '"replyPlacement":"<channel or thread>"}',
      '',
      'Return ONLY valid JSON. No explanation.',
    ].join('\n'),
    role: 'system',
  }

  const userMsg: ModelMessage = {
    content: [
      conversationContext ? `Recent conversation:\n${conversationContext}\n` : '',
      `Latest message: ${input.content}`,
    ].join('\n'),
    role: 'user',
  }

  // Reasoning models (gpt-5-mini etc.) spend most of the budget on hidden
  // thinking tokens before they emit the final JSON. 128 is nowhere near
  // enough — the call errors out with "max_tokens reached". Give it real
  // headroom; the visible output is still only ~40 tokens.
  let raw: string
  try {
    raw = await modelClient.chat([systemMsg, userMsg], {
      maxTokens: 2048,
      temperature: 0.1,
      usage: input.usage,
    })
  } catch (error) {
    // A normal routing outage must remain fail-open: the message is stored and
    // the person can explicitly @mention an agent. Ledger's typed exhausted-
    // credit refusal is different: without surfacing it here a model-judged
    // human turn would disappear without any request run to terminalize.
    if (isCreditsExhaustedError(error)) {
      throw error
    }
    // A router failure must never block a user message from being stored.
    // Fall back to "no action" and let the user re-prompt or @mention.
    return []
  }

  try {
    const parsed = JSON.parse(raw.trim()) as {
      action?: string
      agentId?: string
      emoji?: string
      replyPlacement?: unknown
    }
    const selected = input.agents.find((agent) => engagementIdFor(agent) === parsed.agentId)
    if (parsed.action === 'reply' && selected) {
      const replyPlacement = parseReplyPlacement(parsed.replyPlacement)
      return [{
        action: 'reply',
        agentId: selected.id,
        ...(selected.principalUserId ? { principalUserId: selected.principalUserId } : {}),
        ...(replyPlacement ? { replyPlacement } : {}),
      }]
    }
    if (
      parsed.action === 'acknowledge' &&
      selected
    ) {
      const emoji = parseAcknowledgeEmoji(parsed.emoji)
      // A decision that names no usable emoji is not an acknowledgement; better
      // no reaction than a reaction carrying something that is not one.
      return emoji
        ? [{
            action: 'acknowledge',
            agentId: selected.id,
            ...(selected.principalUserId ? { principalUserId: selected.principalUserId } : {}),
            emoji,
          }]
        : []
    }
    return []
  } catch {
    return []
  }
}
