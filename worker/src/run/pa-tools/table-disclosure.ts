import type { TableAudience } from '@nessie/team-data/tools'

import {
  consumeCrmWriteDisclosure, teamAudienceBeyondTeamReadable, teamAudienceRefusal,
} from '../execute/crm-write-disclosure.js'
import type { BasisScope, PrivateConversationSource } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'

/*
 * What a table tool's run may read and where it may write
 * (docs/plans/2026-11-17-team-databases/access-and-agents.md → "Disclosure").
 *
 * A read stamps the table's audience: `team:<teamId>` for the team's table,
 * `project:<projectId>` for a project's, the way `clients_outbox_read` stamps
 * the team. A write is a publication to the table's audience, so everything
 * the run has read must be that audience's to read: the Outbox's test
 * (`teamAudienceBeyondTeamReadable`) with nothing blocking, and for a
 * project's table that project implied as well. A private conversation's own
 * words pass only on the exact-request permit of the person who wrote every
 * one of them, consumed here once against this exact call, as the Outbox's
 * are.
 */

/** Add each audience a result shows to the run's record of what it read. */
export const stampTableReads = (context: BuiltinToolRuntimeContext, audiences: readonly TableAudience[]): void => {
  for (const audience of audiences) context.consumedSources?.add(audience)
}

/** What the call itself reads before it writes: its filters' tables, and an import's file. */
export type TableWriteAlsoRead = {
  scopes: readonly BasisScope[]
  privateSources?: readonly PrivateConversationSource[]
}

const sourceKey = (source: PrivateConversationSource) => `${source.sourceAuthorUserId ?? ''}:${source.sourceChannelId}`

/** The run's sources and what the call is about to read too, without recording either yet. */
const withAlsoRead = (
  sources: NonNullable<BuiltinToolRuntimeContext['consumedSources']>, alsoRead: TableWriteAlsoRead,
) => ({
  list: () => [...sources.list(), ...alsoRead.scopes],
  privateConversationSources: () => [...sources.privateConversationSources(), ...alsoRead.privateSources ?? []],
})

/**
 * Refuse a write into `audience` unless everything the run read, and what
 * the call reads itself (`alsoRead`), is that audience's to read.
 */
export const assertTableWriteShareable = async (
  context: BuiltinToolRuntimeContext, call: { toolName: string; args: Record<string, unknown> },
  audience: TableAudience, alsoRead: TableWriteAlsoRead = { scopes: [] },
): Promise<void> => {
  const sources = context.consumedSources
  if (!sources) throw new Error('This run keeps no record of what it read, so nothing was written.')
  const teamId = resolveRunTeamId(context)
  const projectId = audience.scopeType === 'project' ? audience.scopeId : undefined
  const { blocking, privateConversation } = await teamAudienceBeyondTeamReadable(context.prisma,
    withAlsoRead(sources, alsoRead), {
      organizationId: context.channel.organizationId, teamId, ...(projectId ? { projectId } : {}) })
  const readers = projectId ? { readers: 'Everyone who reads this table’s project' } : {}
  if (blocking.length > 0) {
    throw new Error(teamAudienceRefusal(blocking, 'this table', 'nothing was written', {
      ...readers, instead: 'A person who may read that source can add it to the table themselves.',
    }))
  }
  // A file whose words come from a private conversation the run had not read: no request this run holds covers it.
  const held = new Set(sources.privateConversationSources().map(sourceKey))
  const unheld = (alsoRead.privateSources ?? []).filter((source) => !held.has(sourceKey(source)))
  if (unheld.length > 0) {
    const rooms = unheld.map((source) => ({ scopeType: 'channel', scopeId: source.sourceChannelId }))
    throw new Error(teamAudienceRefusal(rooms, 'this table', 'nothing was written', {
      ...readers, instead: 'A person in that conversation can add the rows themselves.',
    }))
  }
  if (context.agentKind !== 'shared' || sources.privateConversationSources().length === 0) return
  const permit = context.crmWriteDisclosurePermit
  if (!permit || !await consumeCrmWriteDisclosure(permit, {
    actorContext: context.actorContext, agentId: context.agentId, runId: context.run.id,
    threadId: context.run.threadId, messageId: context.run.messageId, channelId: context.channel.id,
    organizationId: context.channel.organizationId, teamId, toolCallId: context.toolCallId ?? '',
    toolName: call.toolName, args: call.args, sources,
  })) {
    // A private room's members are fewer than the table's readers: what was said there is not the agent's to publish.
    const rooms = privateConversation.length > 0 ? privateConversation : [{ scopeType: 'channel', scopeId: '' }]
    throw new Error(teamAudienceRefusal(rooms, 'this table', 'nothing was written', {
      ...readers, instead: 'A person in that conversation can add the rows themselves.',
    }))
  }
}
