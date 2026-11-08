import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { canonicalExecutorPayload, ExecutorDaemonAudienceResponseSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { registerExecutorDaemonRoutes } from '../src/routes/executor-daemon-routes.js'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the computer reads who can send work to it, signed, names resolved now and nothing stored', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { pairingOwner: 'holder', scope: 'private' })
  const app = Fastify({ logger: false })
  registerExecutorDaemonRoutes(app, { prisma, personDisplays: createLivePersonDisplayResolver() } as never)
  const keys = generateKeyPairSync('ed25519')
  const teamId = world.holderContext.tenant.teamId!
  const ask = (domain = 'audience', epoch = '1') => {
    const payload = { executorId: world.executorId, connectionEpoch: epoch, observedAt: new Date().toISOString() }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${domain}.v1`, payload)),
      keys.privateKey).toString('base64url')
    return app.inject({ method: 'POST', url: '/api/executor-daemon/audience', payload: { ...payload, signature } })
  }
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      activeConnectionEpoch: 1,
    } })
    await prisma.teamMember.createMany({ data: [world.holderId, world.adminId].map((userId) => ({ teamId, userId })) })
    await prisma.user.update({ where: { id: world.holderId }, data: { displayName: 'Ondřej' } })
    await prisma.user.update({ where: { id: world.adminId }, data: { displayName: 'Admin' } })
    // The fixture's agent works in the computer's team, as every ordinary agent does.
    await prisma.agent.update({ where: { id: world.agentId }, data: { teamId } })
    await prisma.executorTeamAccess.create({ data: { executorId: world.executorId, teamId, everyone: true } })
    await prisma.executorProjectAccess.create({ data: { executorId: world.executorId, projectId: world.projectId } })
    const before = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })

    const answered = await ask()
    assert.equal(answered.statusCode, 200, answered.body)
    const audience = ExecutorDaemonAudienceResponseSchema.parse(answered.json().data)
    assert.deepEqual(audience.agents.map((agent) => agent.name), ['CTO'])
    assert.equal(audience.everyoneInTeam, true)
    assert.deepEqual(audience.people, [{ isOwner: true, name: 'Ondřej' }, { isOwner: false, name: 'Admin' }])
    assert.equal(audience.peopleCount, 2)
    assert.deepEqual(audience.projects.map((project) => project.id), [world.projectId])

    // An agent outside the computer's team is never named, whatever grant it holds here.
    await prisma.agent.update({ where: { id: world.agentId }, data: { teamId: null } })
    assert.deepEqual(ExecutorDaemonAudienceResponseSchema.parse((await ask()).json().data).agents, [])
    await prisma.agent.update({ where: { id: world.agentId }, data: { teamId } })

    // An agent whose grant was withdrawn can no longer send work here.
    await prisma.executorAgentOperationGrant.updateMany({ where: { executorId: world.executorId }, data: { state: 'denied' } })
    assert.deepEqual(ExecutorDaemonAudienceResponseSchema.parse((await ask()).json().data).agents, [])

    // Its own signed domain, and only the current connection.
    assert.equal((await ask('heartbeat')).statusCode, 401)
    assert.equal((await ask('audience', '0')).statusCode, 409)
    const after = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    assert.equal(after.label, before.label)
    assert.equal(after.authorizationRevision, before.authorizationRevision, 'a read changes no grant')
  } finally {
    await app.close()
    await prisma.executorTeamAccess.deleteMany({ where: { executorId: world.executorId } })
    await prisma.executorProjectAccess.deleteMany({ where: { executorId: world.executorId } })
    await prisma.teamMember.deleteMany({ where: { teamId } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
