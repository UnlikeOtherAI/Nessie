import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NewsletterSubscriberAlertAgentsResponseSchema,
  NewsletterSubscriberAlertPreferenceSchema,
} from '@nessie/schemas'

import { newsletterWorld, ROOT } from './newsletter-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const PATH = `${ROOT}/subscriber-alerts`

dbTest('subscriber alert preferences belong to one member in their selected team', async (t) => {
  const f = await newsletterWorld(t)
  const read = async () => NewsletterSubscriberAlertPreferenceSchema.parse((await f.get(PATH)).json().data)
  assert.deepEqual(await read(), {
    agentId: null, agentUnavailable: false, cadence: 'immediate', channel: 'off',
    emailUnavailable: true, timezone: 'Europe/London',
  })
  const privateAgent = await f.agent('Mine', { visibility: 'private' })
  const own = await f.send('PATCH', PATH, {
    agentId: privateAgent.id, cadence: 'daily', channel: 'notification', timezone: 'Europe/Prague',
  })
  assert.equal(own.statusCode, 200, own.body)
  assert.deepEqual(NewsletterSubscriberAlertPreferenceSchema.parse(own.json().data), {
    agentId: privateAgent.id, agentUnavailable: false, cadence: 'daily', channel: 'notification',
    emailUnavailable: true, timezone: 'Europe/Prague',
  })
  f.as(f.seed.responder.id)
  assert.equal((await read()).channel, 'off', 'a colleague has a separate choice in the same team')
  const responder = await f.send('PATCH', PATH, {
    agentId: null, cadence: 'weekly', channel: 'email', timezone: 'Europe/London',
  })
  assert.equal(responder.statusCode, 200, responder.body)
  assert.equal((await read()).cadence, 'weekly')
  f.as(f.seed.outsider.id)
  assert.equal((await read()).channel, 'off', 'another team cannot see either member preference')
  const crossTeam = await f.send('PATCH', PATH, {
    agentId: privateAgent.id, cadence: 'immediate', channel: 'notification', timezone: 'Europe/London',
  })
  assert.equal(crossTeam.statusCode, 404)
  assert.equal(crossTeam.json().error.code, 'NEWSLETTER_AGENT_NOT_ALLOWED')
  f.as(f.seed.manager.id)
  assert.equal((await read()).agentId, privateAgent.id)
  await f.prisma.agent.update({ where: { id: privateAgent.id }, data: { deletedAt: new Date() } })
  assert.equal((await read()).agentUnavailable, true, 'Settings can show the recovery choice')
  assert.equal((await f.send('PATCH', PATH, {
    agentId: privateAgent.id, cadence: 'daily', channel: 'notification', timezone: 'Europe/Prague',
  })).statusCode, 404)
  assert.equal((await f.send('PATCH', PATH, {
    agentId: null, cadence: 'daily', channel: 'notification', timezone: 'Europe/Prague',
  })).statusCode, 200)
  assert.equal((await read()).agentUnavailable, false)
})

dbTest('subscriber agent options are entitled within the selected team', async (t) => {
  const f = await newsletterWorld(t)
  const privateAgent = await f.agent('Private', { visibility: 'private' })
  const shared = await f.agent('Shared')
  await f.agent('Other team', { ownerUserId: f.seed.outsider.id, teamId: f.seed.teamB })
  await f.agent('Archived', { deletedAt: new Date() })
  await f.agent('External', { executionMode: 'external_mcp' })
  const read = async () => NewsletterSubscriberAlertAgentsResponseSchema.parse(
    (await f.get(`${PATH}/agents`)).json().data).agents
  assert.deepEqual(await read(), [
    { id: privateAgent.id, name: 'Private', visibility: 'private' },
    { id: shared.id, name: 'Shared', visibility: 'team' },
  ])
  f.as(f.seed.responder.id)
  assert.equal((await read()).some((agent) => agent.id === privateAgent.id), false)
  f.as(f.seed.outsider.id)
  assert.deepEqual((await read()).map((agent) => agent.name), ['Other team'])
  await f.prisma.teamMember.deleteMany({ where: { teamId: f.seed.teamB, userId: f.seed.outsider.id } })
  assert.equal((await f.get(PATH)).statusCode, 404)
  assert.equal((await f.get(`${PATH}/agents`)).statusCode, 404)
})
