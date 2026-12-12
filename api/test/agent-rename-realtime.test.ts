import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import pg from 'pg'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import Fastify from 'fastify'
import { registerAgentConfigurationRoutes } from '../src/routes/agent-configuration-routes.js'
import { orgId, teamId, projectId, publicChannelId, stewardUserId, withDb,
  createPersonOwnedAgent } from './agent-edit-authority.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('all core metadata writers publish one exact committed row hint; no-op saves and rollbacks stay quiet', () =>
  withDb(async (prisma) => {
    const listener = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await listener.connect()
    await listener.query('LISTEN nessie_realtime')
    const notices: { scopes: unknown[]; message: { event: string; data: { kind: string; id: string } } }[] = []
    listener.on('notification', (notice) => {
      try {
        const value = JSON.parse(notice.payload ?? '')
        if (value.message?.event === 'directory.updated' && value.scopes?.some(
          (scope: { organizationId?: string }) => scope.organizationId === orgId)) notices.push(value)
      } catch { /* Private barrier tokens contain no JSON. */ }
    })
    const barrier = async () => {
      const token = randomUUID()
      const received = new Promise<void>((resolve) => {
        const onNotice = (notice: pg.Notification) => {
          if (notice.payload !== token) return
          listener.off('notification', onNotice)
          resolve()
        }
        listener.on('notification', onNotice)
      })
      await listener.query('SELECT pg_notify($1,$2)', ['nessie_realtime', token])
      await received
    }
    await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: stewardUserId } },
      create: { teamId, userId: stewardUserId }, update: {} })
    await barrier()
    assert.ok(notices.some((notice) => notice.message.data.kind === 'person'
      && notice.message.data.id === stewardUserId))
    notices.length = 0
    const agent = await createPersonOwnedAgent(prisma)
    await barrier()
    assert.ok(notices.some((notice) => notice.message.data.kind === 'agent' && notice.message.data.id === agent.id))
    notices.length = 0
    const app = Fastify()
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorId: stewardUserId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: orgId, projectId, teamId },
      actionContext: { requestId: 'directory-rename', teamId },
    })
    const prepared = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma, { uoaConfigured: false }), actor)
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    registerAgentConfigurationRoutes(app, {
      prisma, config: { model: {} }, requireActorContext: () => prepared.actorContext,
      isAgentAccessibleToActor: async () => true,
      realtimeHub: { publishWs: async () => undefined },
    } as unknown as Parameters<typeof registerAgentConfigurationRoutes>[1],
    {} as Parameters<typeof registerAgentConfigurationRoutes>[2])
    try {
      const save = () => app.inject({ method: 'PUT', url: `/api/v1/agents/${agent.id}`, payload: { name: 'The Sales Guy' } })
      const renamed = await save()
      assert.equal(renamed.statusCode, 200, renamed.body)
      await barrier()
      assert.deepEqual(notices.map((notice) => ({ data: notice.message.data, scopes: notice.scopes })), [{
        data: { kind: 'agent', id: agent.id }, scopes: [{ kind: 'team', organizationId: orgId, teamId }],
      }])
      notices.length = 0
      assert.equal((await save()).statusCode, 200)
      await barrier()
      assert.equal(notices.length, 0)
      await assert.rejects(prisma.$transaction(async (tx) => {
        await tx.agent.update({ where: { id: agent.id }, data: { name: 'Rolled back' } })
        await tx.project.update({ where: { id: projectId }, data: { name: 'Rolled back' } })
        throw new Error('rollback')
      }), /rollback/)
      await barrier()
      assert.equal(notices.length, 0)
      await prisma.project.update({ where: { id: projectId }, data: { name: 'New project name' } })
      await prisma.channel.update({ where: { id: publicChannelId }, data: { label: 'New channel name' } })
      await barrier()
      assert.deepEqual(notices.map((notice) => notice.message.data), [
        { kind: 'project', id: projectId }, { kind: 'channel', id: publicChannelId },
      ])
      notices.length = 0
      await prisma.user.update({ where: { id: stewardUserId }, data: { displayName: 'Current local person' } })
      await barrier()
      assert.deepEqual(notices.map((notice) => notice.message.data), [
        { kind: 'person', id: stewardUserId, source: 'local' },
      ])
      notices.length = 0
      await assert.rejects(prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: stewardUserId }, data: { displayName: 'Rolled back person' } })
        throw new Error('rollback')
      }), /rollback/)
      await barrier()
      assert.equal(notices.length, 0)
    } finally { await app.close(); await listener.end() }
  }))
