import { BOARD_ISSUE_TRIAGE_TOOLS } from '@nessie/schemas'

import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'

export const boardIssueArrivedInstallHooks: InternalEventInstallHooks = {
  authorize: async (tx, { organizationId, author, scopeRef, agent, targetChannelId, config }) => {
    if (!author) return { path: 'config', reason: 'a person must authorize issue triage' }
    const source = await tx.boardSource.findFirst({
      where: { id: scopeRef, organizationId, provider: 'github', writeMode: 'read_write',
        board: { archivedAt: null }, project: { deletedAt: null } },
      select: { projectId: true, project: { select: { teamId: true } }, container: true },
    })
    const eligible = source ? await tx.agent.findFirst({
      where: { id: agent.id, organizationId, teamId: source.project.teamId,
        agentKind: 'shared', systemManaged: false, systemSlug: null, visibility: 'team', deletedAt: null },
      select: { toolPolicy: true },
    }) : null
    if (!source || !eligible || config['projectId'] !== source.projectId) return { path: 'sourceId', reason: 'choose a writable GitHub source and a shared agent in its team' }
    const policy = eligible.toolPolicy as Record<string, unknown> | null
    const missing = BOARD_ISSUE_TRIAGE_TOOLS.filter((tool) => policy?.[tool] !== true)
    if (missing.length) return { path: 'config', reason: 'Ask Agent Designer or the agent’s owner to grant these triage tools first: ' + missing.join(', ') }
    const container = source.container as Record<string, unknown>
    if (container['kind'] !== 'repository') return { path: 'sourceId', reason: 'triage needs a GitHub repository source' }
    const channel = targetChannelId ? await tx.channel.count({
      where: { id: targetChannelId, projectId: source.projectId, organizationId },
    }) : 0
    if (!channel) return { path: 'targetChannelId', reason: 'choose a public channel of this source’s project that the agent belongs to' }
    return null
  },
}
