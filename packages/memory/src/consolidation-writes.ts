import type { MemoryCardSlot, RunMemoryConsolidateJobPayload } from '@nessie/schemas'

import type { CaptureConfig, captureThought } from './capture.js'
import type {
  AgentPreferenceWrite,
  ConsolidationMemoryCandidate,
  ConsolidationRunContext,
  ConsolidationThreadMessage,
} from './consolidate.js'

/**
 * Where each memory a consolidation run learned is filed, before any write:
 * the targets, their audiences, the run's one batched embedding and the names
 * the plain widening check refuses (docs/standards/disclosure-boundaries.md →
 * "Learning after a run").
 */

/** A team agent: its memories may be classified for the team. A private agent's or a Personal Assistant's never are. */
export const isSharedAgent = (run: ConsolidationRunContext): boolean =>
  run.agent_visibility !== 'private' && run.agent_kind !== 'personal_assistant'

export type MemoryTarget =
  | { kind: 'source' }
  | { kind: 'team' }
  | { cardSlot: MemoryCardSlot | null; kind: 'person'; userId: string }
  | { document: 'instructions' | 'personality'; kind: 'agent_document'; userId: string }

export type MemoryWrite = {
  candidate: ConsolidationMemoryCandidate
  /**
   * The person a memory about its speaker is about: the one human whose words
   * it cites. Recall loads that person's standing facts by this key wherever
   * the memory's audience is in reach (`recallStandingFacts`).
   */
  subjectUserId?: string
  target: MemoryTarget
  text: string
  /** How a team write was widened: the text as it is, or its generalised form. */
  widenedAs?: 'as_is' | 'obscured'
}

/**
 * The one person whose words a candidate came from: the single human author
 * among the messages it cites. Several people, or none, is nobody — the
 * memory then stays with its source.
 */
const soleHumanAuthor = (
  candidate: ConsolidationMemoryCandidate,
  messages: readonly ConsolidationThreadMessage[],
): string | null => {
  const cited = new Set(candidate.sourceMessageIds)
  const authors = new Set(messages
    .filter((message) => cited.has(message.id) && message.role === 'user' && message.user_id)
    .map((message) => message.user_id as string))
  return authors.size === 1 ? [...authors][0] ?? null : null
}

/**
 * Where a candidate is filed before any widening.
 *
 * A preference about how the agent works, stated by a private agent's owner,
 * goes to that agent's own documents (falling back to the owner's personal
 * memory); on a team agent a member's preference about how it treats them
 * stays that person's own, never the shared document. A preference about the
 * person is theirs, in its card slot when it fills one. Everything else stays
 * with its source room, and only a widenable kind may also go to the team.
 */
export const planMemoryWrites = (
  candidate: ConsolidationMemoryCandidate,
  context: { messages: readonly ConsolidationThreadMessage[]; run: ConsolidationRunContext; shared: boolean },
): { widen: boolean; writes: MemoryWrite[] } => {
  const person = candidate.subject === 'person' || candidate.kind === 'preference'
    ? soleHumanAuthor(candidate, context.messages) : null
  const subjectUserId = candidate.subject === 'person' && person ? { subjectUserId: person } : {}
  const source: MemoryWrite = { candidate, ...subjectUserId, target: { kind: 'source' }, text: candidate.content }
  if (candidate.kind !== 'preference') return { widen: true, writes: [source] }
  if (!person) return { widen: false, writes: [source] }
  if (candidate.subject === 'agent') {
    const ownersOwnAgent = !context.shared && person === context.run.agent_owner_user_id
    return {
      widen: false,
      writes: [{
        candidate,
        target: ownersOwnAgent
          ? { document: candidate.agentDocument ?? 'personality', kind: 'agent_document', userId: person }
          : { cardSlot: null, kind: 'person', userId: person },
        text: candidate.content,
      }],
    }
  }
  return {
    widen: false,
    writes: [{
      candidate,
      ...subjectUserId,
      target: { cardSlot: candidate.subject === 'person' ? candidate.cardSlot : null, kind: 'person', userId: person },
      text: candidate.content,
    }],
  }
}

export type WriteAudience = {
  audienceId: string
  audienceType: 'channel' | 'team' | 'user'
  cardSlot: MemoryCardSlot | null
  capture: Pick<
    Parameters<typeof captureThought>[0],
    'audienceId' | 'audienceType' | 'ownerId' | 'ownerType' | 'privateConversationSources' | 'userId' | 'visibility'
  >
}

export const audienceOf = (write: MemoryWrite, run: ConsolidationRunContext, teamId: string): WriteAudience => {
  const target = write.target
  if (target.kind === 'team') {
    // Widened past the room: no private conversation behind it, by the check.
    return {
      audienceId: teamId,
      audienceType: 'team',
      cardSlot: null,
      capture: { audienceId: teamId, audienceType: 'team', ownerId: run.agent_id, ownerType: 'agent', visibility: 'team' },
    }
  }
  if (target.kind === 'person' || target.kind === 'agent_document') {
    const cardSlot = target.kind === 'person' ? target.cardSlot : null
    return {
      audienceId: target.userId,
      audienceType: 'user',
      cardSlot,
      capture: {
        audienceId: target.userId,
        audienceType: 'user',
        ownerId: target.userId,
        ownerType: 'user',
        userId: target.userId,
        visibility: 'private',
      },
    }
  }
  return {
    audienceId: run.channel_id,
    audienceType: 'channel',
    cardSlot: null,
    capture: {
      audienceId: run.channel_id,
      audienceType: 'channel',
      ownerId: run.agent_id,
      ownerType: 'agent',
      ...(write.candidate.privateConversationSources.length > 0 || run.channel_visibility !== 'public'
        ? { privateConversationSources: write.candidate.privateConversationSources }
        : {}),
      visibility: 'channel',
    },
  }
}

/**
 * One batched embedding call for every memory the run files; the merge check
 * and the stored vector both use it. A failed call files them unembedded.
 */
export const embedWrites = async (
  config: CaptureConfig,
  usage: RunMemoryConsolidateJobPayload['origin'],
  texts: readonly string[],
): Promise<(number[] | null)[]> => {
  if (config.lexicalOnly) return texts.map(() => null)
  if (texts.length === 0) return []
  try {
    if (typeof config.modelClient.embedMany === 'function') {
      const vectors = await config.modelClient.embedMany([...texts], { usage })
      return texts.map((_, index) => vectors[index] ?? null)
    }
    return await Promise.all(texts.map((text) => config.modelClient.embed(text, { usage }).catch(() => null)))
  } catch {
    return texts.map(() => null)
  }
}

/** The people and places a run touched: every author in the tail and the room's members; the room and its project. */
export const sourceNames = async (
  config: CaptureConfig,
  run: ConsolidationRunContext,
  messages: readonly ConsolidationThreadMessage[],
): Promise<{ people: string[]; places: string[]; complete: boolean }> => {
  const authors = [...new Set(messages.flatMap((message) => [message.user_id, message.on_behalf_of_user_id ?? null])
    .filter((id): id is string => Boolean(id)))]
  const result = await config.pool.query(
    `SELECT 'person' AS kind, u.id::text AS person_id, u.uoa_sub IS NOT NULL AS needs_directory,
       CASE WHEN u.uoa_sub IS NULL THEN u.display_name ELSE NULL END AS name
     FROM users u WHERE u.id = ANY($1::uuid[])
     UNION ALL
     SELECT 'person', u.id::text, u.uoa_sub IS NOT NULL,
       CASE WHEN u.uoa_sub IS NULL THEN u.display_name ELSE NULL END
     FROM channel_members cm JOIN users u ON u.id = cm.user_id
     WHERE cm.channel_id = $2::uuid
     UNION ALL
     SELECT 'place', NULL, false, c.label FROM channels c WHERE c.id = $2::uuid
     UNION ALL
     SELECT 'place', NULL, false, p.name FROM channels c JOIN projects p ON p.id = c.project_id WHERE c.id = $2::uuid`,
    [authors, run.channel_id],
  )
  const rows = result.rows as Array<{
    kind: string; name: string | null; person_id?: string; needs_directory?: boolean
  }>
  const uoaIds = [...new Set(rows.flatMap(row => row.needs_directory && row.person_id ? [row.person_id] : []))]
  const live = config.personNames ? await config.personNames(uoaIds) : new Map<string, string | null>()
  return {
    people: rows.flatMap(row => {
      const name = row.needs_directory ? live.get(row.person_id ?? '') : row.name
      return row.kind === 'person' && name ? [name] : []
    }),
    places: rows.flatMap((row) => row.kind === 'place' && row.name ? [row.name] : []),
    complete: uoaIds.every(id => !!live.get(id)),
  }
}

/** What a filed memory records about itself: its kind, subject, classification, widening and sources. */
export const memoryMetadata = (
  write: MemoryWrite,
  audience: WriteAudience,
  input: {
    admitAs: string | null
    run: ConsolidationRunContext
    runId: string
    supersedes: string | null
    taskId: string
  },
): Record<string, unknown> => ({
  memory_origin: 'post_run_consolidation',
  kind: write.candidate.kind,
  ...(write.candidate.learning ? { learning: write.candidate.learning } : {}),
  ...(write.candidate.about ? { about: write.candidate.about } : {}),
  ...(write.candidate.subject ? { subject: write.candidate.subject } : {}),
  ...(write.subjectUserId ? { subject_user_id: write.subjectUserId } : {}),
  ...(audience.cardSlot ? { card_slot: audience.cardSlot } : {}),
  ...(write.candidate.classification
    ? {
      names_private: write.candidate.classification.namesPrivate ?? null,
      usable_in_front_of_others: write.candidate.classification.usableInFrontOfOthers ?? null,
    }
    : {}),
  ...(write.widenedAs ? { team_shared: write.widenedAs, team_shared_from_channel_id: input.run.channel_id } : {}),
  ...(input.supersedes ? { supersedes: input.supersedes } : {}),
  ...(write.candidate.episode ? { episode: write.candidate.episode } : {}),
  ...(input.admitAs
    ? { remember_admission: 'pending', remember_agent_id: input.run.agent_id, remember_asker_id: input.admitAs }
    : {}),
  source_message_ids: write.candidate.sourceMessageIds,
  source_run_id: input.runId,
  source_task_id: input.taskId,
  source_thread_id: input.run.thread_id,
})

/**
 * Hand an owner's working preference to the agent-document writer. True when
 * it landed as a new document version; a refusal of any kind — authority, the
 * core budget, no writer — leaves it the person's own preference memory.
 */
export const appliedToAgentDocument = async (
  apply: AgentPreferenceWrite | undefined,
  write: MemoryWrite,
  input: { run: ConsolidationRunContext; runId: string; teamId: string },
): Promise<boolean> => {
  if (write.target.kind !== 'agent_document' || !apply) return false
  return apply({
    about: write.candidate.about,
    agentId: input.run.agent_id,
    document: write.target.document,
    organizationId: input.run.organization_id,
    runId: input.runId,
    teamId: input.teamId,
    text: write.text,
    userId: write.target.userId,
  }).catch(() => false)
}
