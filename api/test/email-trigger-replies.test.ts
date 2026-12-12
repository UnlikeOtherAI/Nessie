import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { emailReplyFixture } from '../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { registerEmailTriggerReplyRoutes } from '../src/routes/trigger-email-replies.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('owner HTTP review activates only its exact pending request; agents cannot self-consent', async t => {
  const f = await emailReplyFixture(t)
  let actor = f.actor
  const app = Fastify()
  t.after(() => app.close())
  registerEmailTriggerReplyRoutes(app, { prisma: f.prisma, requireActorContext: () => actor } as unknown as RouteDeps)
  const path = `/api/v1/workflows/triggers/${f.trigger.id}/email-replies`
  const pending = await app.inject({ method: 'POST', url: `${path}/request`,
    payload: { senderAccount: f.source.senderAccount, projectId: f.project.id } })
  assert.equal(pending.statusCode, 200, pending.body)
  assert.equal(pending.json().data.requests[0].state, 'pending')
  const id = pending.json().data.requests[0].id
  actor = { ...f.actor, actionContext: { ...f.actor.actionContext, agentCredentialId: randomUUID() } }
  const denied = await app.inject({ method: 'POST', url: `${path}/${id}/approve`, payload: { duration: '10m' } })
  assert.equal(denied.statusCode, 403)
  assert.equal((await f.prisma.emailTriggerReplyConsent.findUniqueOrThrow({ where: { id } })).approvedAt, null)
  actor = f.actor
  const forged = await app.inject({ method: 'POST', url: `${path}/request`,
    payload: { senderAccount: f.source.senderAccount, to: 'arbitrary@example.test', approved: true } })
  assert.equal(forged.statusCode, 400)
  const allowed = await app.inject({ method: 'POST', url: `${path}/${id}/approve`, payload: { duration: '10m' } })
  assert.equal(allowed.statusCode, 200, allowed.body)
  assert.equal(allowed.json().data.requests[0].state, 'active')
  actor = { ...f.actor, tenant: { ...f.actor.tenant, teamId: randomUUID() as typeof f.actor.tenant.teamId } }
  const otherTeam = await app.inject({ method: 'GET', url: path })
  assert.equal(otherTeam.statusCode, 404)
  actor = f.actor
  const stopped = await app.inject({ method: 'POST', url: `${path}/${id}/revoke`, payload: {} })
  assert.equal(stopped.statusCode, 200, stopped.body)
  assert.equal(stopped.json().data.requests[0].state, 'revoked')
  assert.equal(await f.prisma.emailTriggerReplyConsent.count({ where: { triggerId: f.trigger.id } }), 1)
})
