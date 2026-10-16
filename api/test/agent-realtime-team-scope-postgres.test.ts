import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { agentRealtimeScopes } from '@nessie/db'
import type { WsEventMessage } from '@nessie/runtime'
import { parseOrganizationId, type WsScope } from '@nessie/schemas'

import { shouldDeliverWsNotification } from '../src/realtime/notification-delivery.js'
import { withSessionTeamScope } from '../src/services/realtime-events.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const message: WsEventMessage = {
  data: {}, event: 'agent.updated', ts: new Date(0).toISOString(), type: 'event',
}

/**
 * An agent's `agent.updated` goes to its team's scope, so a connection standing
 * in another team of the same organisation never receives it; a built-in agent
 * with no team keeps the organisation scope (docs/standards/team-model.md).
 */
dbTest('an agent change reaches its own team’s sessions only', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `rt ${randomUUID()}` } })
  try {
    const team = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId: organization.id } })
      return (await prisma.team.create({ data: { name, projectId: project.id } })).id
    }
    const [teamA, teamB] = [await team('A'), await team('B')]
    const agent = await prisma.agent.create({
      data: { name: 'Team A agent', organizationId: organization.id, teamId: teamA },
    })
    const builtIn = await prisma.agent.create({ data: { name: 'Built-in', organizationId: organization.id } })

    const scopes = await agentRealtimeScopes(prisma, { agentId: agent.id, organizationId: organization.id })
    const organizationScope: WsScope = { kind: 'organization', organizationId: parseOrganizationId(organization.id) }
    const session = (teamId: string) => withSessionTeamScope([organizationScope], teamId)
    const delivered = (connectionScopes: WsScope[], notificationScopes: WsScope[]) => shouldDeliverWsNotification({
      canAccessAgent: async () => true,
      canAccessChannel: async () => true,
      canAccessOrganization: async () => true,
      canAccessTeam: async () => true,
      connectionScopes,
      message,
      notificationScopes,
    })
    assert.equal(await delivered(session(teamA), scopes), true, 'Team A hears its agent')
    assert.equal(await delivered(session(teamB), scopes), false, 'Team B never does')

    const builtInScopes = await agentRealtimeScopes(prisma, { agentId: builtIn.id, organizationId: organization.id })
    assert.deepEqual(builtInScopes[0], organizationScope, 'a team-less built-in agent keeps the organisation scope')
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
