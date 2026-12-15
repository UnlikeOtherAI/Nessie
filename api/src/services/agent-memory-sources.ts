import type { PrismaClient } from '@prisma/client'
import type { AgentMemorySource, RememberSource } from '@nessie/schemas'

/**
 * Where a memory was learned, as the places a person recognises: each source
 * scope key once, with how much evidence came from it, a name where the place
 * has one, and a link to open it. The caller has already checked the person
 * may open every one of them (the memory gate), so naming them discloses
 * nothing new; ids are resolved inside the viewer's organisation and team and
 * a place that no longer resolves is shown without a name.
 */
export const describeMemorySources = async (
  prisma: PrismaClient,
  viewer: { organizationId: string; teamId: string; userId: string },
  sources: readonly RememberSource[],
): Promise<AgentMemorySource[]> => {
  const counts = new Map<string, number>()
  for (const source of sources) {
    if (source.scopeKey) counts.set(source.scopeKey, (counts.get(source.scopeKey) ?? 0) + 1)
  }
  const idsOf = (type: string) => [...counts.keys()]
    .filter((key) => key.startsWith(`${type}:`))
    .map((key) => key.slice(type.length + 1))
  const [channels, projects, teams] = await Promise.all([
    idsOf('channel').length
      ? prisma.channel.findMany({
        select: { dmKey: true, id: true, label: true },
        where: { deletedAt: null, id: { in: idsOf('channel') }, organizationId: viewer.organizationId, teamId: viewer.teamId },
      })
      : [],
    idsOf('project').length
      ? prisma.project.findMany({
        select: { id: true, name: true },
        where: { id: { in: idsOf('project') }, organizationId: viewer.organizationId },
      })
      : [],
    idsOf('team').length
      ? prisma.team.findMany({
        select: { id: true, name: true },
        where: { id: { in: idsOf('team') }, project: { organizationId: viewer.organizationId } },
      })
      : [],
  ])
  const channelById = new Map(channels.map((channel) => [channel.id, channel]))
  const projectById = new Map(projects.map((project) => [project.id, project]))
  const teamById = new Map(teams.map((team) => [team.id, team]))
  return [...counts.entries()].map(([key, count]): AgentMemorySource => {
    const separator = key.indexOf(':')
    const type = separator > 0 ? key.slice(0, separator) : key
    const id = separator > 0 ? key.slice(separator + 1) : ''
    switch (type) {
      case 'channel': {
        const channel = channelById.get(id)
        return {
          count,
          href: channel ? `/channels/${id}` : null,
          kind: 'channel',
          label: channel && !channel.dmKey ? channel.label : null,
        }
      }
      case 'project': {
        const project = projectById.get(id)
        return { count, href: project ? `/projects/${id}` : null, kind: 'project', label: project?.name ?? null }
      }
      case 'team':
        return { count, href: null, kind: 'team', label: teamById.get(id)?.name ?? null }
      case 'organization':
        return { count, href: null, kind: 'organization', label: null }
      case 'user':
        return { count, href: null, kind: 'personal', label: null }
      case 'document':
      case 'knowledge_space':
      case 'knowledge_page':
        return { count, href: null, kind: 'document', label: null }
      default:
        return { count, href: null, kind: 'other', label: type }
    }
  })
}
