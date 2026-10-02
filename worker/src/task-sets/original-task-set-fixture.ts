import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { getPrismaClient } from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { createOriginalContentSessionFixture } from '../../../api/test/original-session-content-fixture.js'

/** Genuine confidential UOA session and restricted content client; fixture rows keep no identity mirror. */
export const originalTaskSetFixture = async (t: TestContext) => {
  const original = await createOriginalContentSessionFixture()
  t.after(() => original.close())
  const { claims } = original.session
  const prisma = original.prisma
  const organization = { id: claims.org }
  const team = { id: claims.team }
  const user = { id: claims.sub }
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: user.id, uoaIdentity: claims.uoaIdentity },
  })
  const rows = await original.run(async () => {
    const project = await prisma.project.create({ data: {
      name: 'Task set fixture', organizationId: organization.id, teamId: team.id,
    } })
    const channel = await prisma.channel.create({ data: {
      organizationId: organization.id, teamId: team.id, projectId: project.id,
      label: 'Task set fixture', slug: randomUUID(), visibility: 'private',
      members: { create: { userId: user.id } },
    } })
    const agent = await prisma.agent.create({ data: {
      organizationId: organization.id, teamId: team.id, projectId: project.id,
      ownerUserId: user.id, name: 'Task set processor',
    } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    return { project, channel, agent }
  })
  return { original, prisma, organization, team, user, actor, ...rows,
    run: <T>(body: () => Promise<T>) => original.runSession(original.session, body),
    // The facade uses a four-connection pool. Concurrent callback transactions
    // remain independent; reconnect discards that pool without changing authority.
    reconnect: async () => {
      await prisma.$disconnect()
      getPrismaClient({ connectionLimit: 4 })
    } }
}
