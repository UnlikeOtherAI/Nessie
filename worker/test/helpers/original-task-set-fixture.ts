import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { getPrismaClient } from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { originalContentSuiteFixture } from '../../../api/test/original-content-suite-fixture.js'

const originalForTaskSetSuite = originalContentSuiteFixture()

/** Genuine confidential UOA session and restricted content client; fixture rows keep no identity mirror. */
export const originalTaskSetFixture = async (t: TestContext) => {
  // One real issuer/relay per process. Every case receives its own original
  // person/session, so a revocation cannot alter another case's authority.
  const issuer = originalForTaskSetSuite()
  const target = issuer.addOrganization()
  const subject = `task-set-owner-${randomUUID()}`
  const session = await issuer.login(target.teams[0]!, subject, target.organizationId)
  const run = <T>(body: () => Promise<T>) => issuer.runSession(session, body)
  const original = { ...issuer, org: target.organizationId, teams: target.teams, session, subject, run }
  const { claims } = session
  const prisma = original.prisma
  const organization = { id: claims.org }
  const team = { id: claims.team }
  const user = { id: claims.sub }
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: user.id, uoaIdentity: claims.uoaIdentity },
  })
  const rows = await run(async () => {
    const project = await prisma.project.create({ data: {
      name: `Task set fixture: ${t.name}`, organizationId: organization.id, teamId: team.id,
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
    run,
    // The facade uses a four-connection pool. Concurrent callback transactions
    // remain independent; reconnect discards that pool without changing authority.
    reconnect: async () => {
      await prisma.$disconnect()
      getPrismaClient({ connectionLimit: 4 })
    } }
}
