import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerAgentIndexRoutes } from '../../src/routes/agent-index.js'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { installWeeklyRecipientClient } from './weekly-publication-recipient-client.mjs'
import { assertDisposableDatabase, seedWeeklyPublication } from './weekly-publication-seed.js'

test('an enrolled member discovers, grants, reopens and withdraws only her own weekly permission', async t => {
  assertDisposableDatabase()
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const f = await seedWeeklyPublication(server.prisma)
  const app = Fastify()
  t.after(() => app.close())
  const client = installWeeklyRecipientClient(t, { app, server, f, sessionOnly: true, enrolledSessions: true })
  registerAgentIndexRoutes(app, server)
  registerTriggerRoutes(app, server)
  await client.start()

  const request = async (method, path, payload, status = 200, userId = f.ada) => {
    const response = await client.request(method, path, payload, { userId })
    assert.deepEqual(response.receipt.roles, ['member'])
    assert.equal(response.receipt.status, status, method + ' ' + path + ' ' + JSON.stringify(response.data))
    t.diagnostic(JSON.stringify(response.receipt))
    return response.data?.data
  }
  const agent = await request('GET', `/api/v1/agents/${f.publisher}`)
  assert.equal(agent.name, 'Weekly reporter')
  const list = `/api/v1/workflows/agents/${agent.id}/weekly-projections`
  const open = async authorized => {
    const rows = await request('GET', list)
    assert.deepEqual(rows.map(row => row.id), [f.triggerId])
    const [proposal] = rows
    assert.equal(proposal.eligible, true)
    assert.equal(proposal.authorized, authorized)
    assert.equal(proposal.canWithdraw, authorized)
    assert.equal(proposal.calendarId, f.calendarId)
    assert.equal(proposal.channelId, f.destination.channelId)
    assert.deepEqual(proposal.cadence, f.schedule)
    return proposal
  }
  const proposal = await open(false)
  const task = '/api/v1/workflows/triggers/' + proposal.id
  const change = (authorize, expectedScope) => request('POST', task + '/weekly-projection', { authorize, expectedScope })
  await change(true, proposal.expectedScope)
  const reopened = await open(true)
  assert.deepEqual(await request('GET', list, undefined, 200, f.cy), [])
  await request('GET', '/api/v1/workflows/triggers', undefined, 403)
  await request('GET', `/api/v1/workflows/agents/${agent.id}/triggers?state=live`, undefined, 403)
  await request('GET', task, undefined, 404)
  await request('PUT', task, { config: { cron: '0 10 * * 3', timezone: 'Europe/London' } }, 403)
  await change(false, reopened.expectedScope)
  await open(false)
  assert.equal(await server.prisma.weeklyProjectionGrant.count({ where: { triggerId: proposal.id, withdrawnAt: null } }), 0)
  assert.equal(await server.prisma.run.count({ where: { triggerId: proposal.id } }), 0)
})
