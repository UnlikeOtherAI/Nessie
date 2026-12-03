import type { PrismaClient } from '@prisma/client'
import type { AgentStoreOrigin, AuthorizedActionContext } from '@nessie/schemas'

import { visibleTriggerWhere } from '../../trigger-visibility.js'
import type { AgentStoreDeps } from '../authority.js'
import { AgentSnapshotConfigSchema } from '../snapshot-config.js'
import { agentListingVisibleWhere, readAgentStoreReader } from '../visibility.js'
import { agentGrantNeeds, agentReachedApps } from './agent-facts.js'

/**
 * Where an agent came from, on its own About tab
 * (docs/plans/2026-10-05-agent-store/04-ui.md → §3): read from its install
 * row, and what is still to set up read from the agent's own current state
 * with the same probes a version's declaration was made with.
 *
 * `learned.filed` counts the agent's thoughts filed from the store
 * (`metadata.memory_origin = 'agent_store_install'`); the install row keeps no
 * count of its own.
 */

/** The origin a seeded memory carries; filed by the install's seeding, never written here. */
export const AGENT_STORE_INSTALL_MEMORY_ORIGIN = 'agent_store_install'

export const readAgentStoreOrigin = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  agent: { id: string; organizationId: string; teamId: string; toolPolicy: unknown },
): Promise<AgentStoreOrigin> => {
  const install = await prisma.agentListingInstall.findUnique({
    select: {
      listingId: true,
      installedByUserId: true,
      organizationId: true,
      teamId: true,
      includeLearned: true,
      version: { select: { config: true, id: true, number: true } },
    },
    where: { agentId: agent.id },
  })
  if (!install) return null
  const [listing, total, filed, pausedSchedules, reached, held] = await Promise.all([
    prisma.agentListing.findFirst({
      select: { name: true, publishedVersion: { select: { number: true } }, slug: true },
      where: { AND: [agentListingVisibleWhere(await readAgentStoreReader(prisma, actor)), { id: install.listingId }] },
    }),
    install.includeLearned
      ? prisma.agentListingItem.count({ where: { included: true, kind: 'memory', versionId: install.version.id } })
      : Promise.resolve(0),
    prisma.thought.count({
      where: {
        teamId: agent.teamId,
        metadata: { equals: AGENT_STORE_INSTALL_MEMORY_ORIGIN, path: ['memory_origin'] },
        ownerId: agent.id,
        ownerType: 'agent',
      },
    }),
    prisma.agentTrigger.count({
      where: {
        agentId: agent.id, enabled: false, type: { in: ['scheduled', 'interval'] },
        AND: [visibleTriggerWhere(actor.actor.actorType === 'user' ? actor.actor.actorId : null)],
      },
    }),
    agentReachedApps(prisma, agent),
    agentGrantNeeds(prisma, agent),
  ])
  const config = AgentSnapshotConfigSchema.parse(install.version.config)
  const reachedKeys = new Set(reached.map((app) => app.catalogueKey))
  const heldGrants = new Set(held)
  const newer = listing?.publishedVersion?.number ?? null
  const canLoadLearned = actor.actor.actorType === 'user'
    && install.installedByUserId === actor.actor.actorId
    && install.organizationId === actor.tenant.organizationId
    && install.teamId === actor.tenant.teamId
    && install.teamId === agent.teamId
    && await prisma.agent.count({ where: {
      id: agent.id, deletedAt: null, organizationId: actor.tenant.organizationId,
      teamId: agent.teamId, ownerUserId: actor.actor.actorId,
    } }) === 1
  return {
    canLoadLearned,
    learned: { filed, total },
    listing: listing ? { name: listing.name, slug: listing.slug } : null,
    newerVersion: newer !== null && newer > install.version.number ? newer : null,
    pending: {
      apps: await deps.resolveAppNeeds(actor, config.apps.filter((app) => !reachedKeys.has(app.catalogueKey))),
      grants: config.grants.filter((grant) => !heldGrants.has(grant)),
      pausedSchedules,
    },
    version: install.version.number,
  }
}
