import type { PrismaClient } from '@prisma/client'
import { buildTeamReadableAgentWhere, channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import { projectContentReadLevel, subtractImpliedScopes } from '@nessie/runtime'
import type { BasisScope, ConsumedSourceSink } from './disclosure-basis.js'

/*
 * What a write with no disclosure basis of its own, read by a whole team (or
 * one of its projects or rooms), cannot hold without somebody releasing it.
 * Requester authority (`requester-authority.ts`) asks this before anything
 * else; what the team already reads needs nobody.
 */

/** The kind of source a team-wide write cannot hold, in words the agent can pass on. */
const SOURCE_KIND: Record<string, string> = {
  user: 'something only one person may read, such as their client records or next steps',
  project: 'the material of a project that is not open to the whole team',
  channel: 'a conversation not every member of the team may read',
  agent: 'the private material of an agent not every member of the team can read',
}

/**
 * What a run read that a write read by every member of a team, with no
 * disclosure basis of its own (the Outbox), cannot hold
 * (docs/standards/disclosure-boundaries.md). The team and its organisation
 * imply that audience; anything else is split in two. `privateConversation`
 * is a private conversation's own scope, which the Personal Assistant's runs
 * keep as their owner's. `blocking` is the rest — a person's scope, a
 * project's, a room's restricted message, a document. Only the live person
 * asking releases either, by being able to read it (`requester-authority.ts`).
 *
 * `projectId` names a write read by that project's readers rather than the
 * whole team's (a project's table): that project is implied as well.
 */
const teamAudienceBeyond = (
  sources: Pick<ConsumedSourceSink, 'list' | 'privateConversationSources'>,
  scope: { organizationId: string; teamId: string; projectId?: string },
): { blocking: BasisScope[]; privateConversation: BasisScope[] } => {
  const privateChannels = new Set(sources.privateConversationSources().map(source => source.sourceChannelId))
  const beyond = subtractImpliedScopes(sources.list(), [
    { scopeType: 'organization', scopeId: scope.organizationId }, { scopeType: 'team', scopeId: scope.teamId },
    ...(scope.projectId ? [{ scopeType: 'project', scopeId: scope.projectId }] : []),
  ])
  const isPrivateConversation = (source: BasisScope) => source.scopeType === 'channel'
    && privateChannels.has(source.scopeId)
  return { blocking: beyond.filter(source => !isPrivateConversation(source)),
    privateConversation: beyond.filter(isPrivateConversation) }
}

/**
 * `teamAudienceBeyond` with what the store knows about the team. Three kinds
 * of source are open to every member of a team, who are exactly the readers
 * of the Outbox and of a batch, so they are the team's to read and block
 * nothing:
 * - a public project of the team (docs/standards/team-model.md, "Public
 *   means public within the team"), as `disclosure-viewer.ts` answers for a
 *   member who is not in the project;
 * - an ordinary public channel of the team, which is also the room most runs work in;
 * - an agent every member of the team can read (`buildTeamReadableAgentWhere`),
 *   which is the scope a run carries for its own shared agent.
 * A protected or private one, another team's and a deleted one still block.
 * Without this the Outbox refused every run in a project's public channel:
 * the run's own room and its own agent were counted as restricted sources.
 */
export const teamAudienceBeyondTeamReadable = async (
  prisma: Pick<PrismaClient, 'project' | 'channel' | 'agent'>,
  sources: Pick<ConsumedSourceSink, 'list' | 'privateConversationSources'>,
  scope: { organizationId: string; teamId: string; projectId?: string },
): Promise<{ blocking: BasisScope[]; privateConversation: BasisScope[] }> => {
  const beyond = teamAudienceBeyond(sources, scope)
  const idsOf = (scopeType: string): string[] => [...new Set(beyond.blocking
    .filter(source => source.scopeType === scopeType).map(source => source.scopeId))]
  const projectIds = idsOf('project')
  const channelIds = idsOf('channel')
  const agentIds = idsOf('agent')
  if (projectIds.length + channelIds.length + agentIds.length === 0) return beyond
  const [projects, channels, agents] = await Promise.all([
    projectIds.length === 0 ? [] : prisma.project.findMany({
      where: { id: { in: projectIds }, organizationId: scope.organizationId, deletedAt: null,
        AND: [projectInTeamWhere(scope.teamId, null)] },
      select: { id: true, visibility: true },
    }),
    channelIds.length === 0 ? [] : prisma.channel.findMany({
      where: { id: { in: channelIds }, organizationId: scope.organizationId, deletedAt: null,
        // Match the public arm of buildAccessibleChannelWhere. A dashboard,
        // direct message or system room keeps its own access boundary even
        // when its stored visibility is public.
        type: 'standard', systemChannelType: null, dashboardId: null,
        visibility: 'public', AND: [channelInTeamWhere(scope.teamId, null)] },
      select: { id: true },
    }),
    agentIds.length === 0 ? [] : prisma.agent.findMany({
      where: { AND: [buildTeamReadableAgentWhere(scope), { id: { in: agentIds } }] },
      select: { id: true },
    }),
  ])
  const open = new Set([
    ...projects.filter(project => projectContentReadLevel({
      visibility: project.visibility, isMember: false, isOrganizationAdmin: false }) === 'full')
      .map(project => `project:${project.id}`),
    ...channels.map(channel => `channel:${channel.id}`),
    ...agents.map(agent => `agent:${agent.id}`),
  ])
  return { ...beyond,
    blocking: beyond.blocking.filter(source => !open.has(`${source.scopeType}:${source.scopeId}`)) }
}

/**
 * The refusal for `teamAudienceBeyond(...).blocking`: which kind of source
 * stops it, and who can do it instead. `readers` and `instead` name another
 * surface's audience and remedy (a project's table: its readers, and adding
 * the rows themselves); the Outbox's are the default.
 */
export const teamAudienceRefusal = (
  blocking: readonly BasisScope[], surface: string, what: string,
  wording: { readers?: string; instead?: string } = {},
): string => {
  const kinds = [...new Set(blocking.map(source => SOURCE_KIND[source.scopeType]
    ?? 'a document or mailbox only some people may read'))]
  return `This run read ${kinds.join('; and ')}. ${wording.readers ?? 'Everyone in the channel’s team'} reads `
    + `${surface}, so ${what}. `
    + (wording.instead ?? 'A person who may read that source can prepare the message with it instead.')
}
