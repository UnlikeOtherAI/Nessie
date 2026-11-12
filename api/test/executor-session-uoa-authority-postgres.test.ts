import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'
import { canReadExecutorHostSession, executorSessionAudience } from '@nessie/executor-manage'
import { browserSessionAuthorityFixture } from './fixtures/browser-session-authority.js'
import { registerExecutorSessionViewRoutes } from '../src/routes/executor-session-views.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createCodingSessionEventEntitlement } from '../src/realtime/coding-session-entitlement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('coding sessions read, share and revoke through UOA with no local people or membership copies', async t => {
  const f = await browserSessionAuthorityFixture()
  t.after(() => f.close())
  const owner = await f.actorFor(), recipient = await f.actorFor(f.recipient)
  let actor = owner
  const sessionId = randomUUID()
  const externalId = randomUUID()
  await f.prisma.executorHostSession.createMany({ data: [sessionId, externalId].map(id => ({
    executorId: f.team.executorId, sessionId: id,
    ownerKey: id === externalId ? EXISTING_CODING_SESSION_OWNER_KEY : 'sha256:' + 'a'.repeat(64),
    title: 'Fixture session', agent: 'codex', root: 'fixture', status: 'working',
    reportedAt: new Date(), requestedUntil: new Date(0),
  })) })
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerExecutorSessionViewRoutes(app, { prisma: f.prisma, humanAuthority: f.authority.humanAuthority,
    personDisplays: f.authority.personDisplays, uoaIdentityDirectory: f.directory,
    requireActorContext: () => actor, requireUserActor: () => true,
  } as Parameters<typeof registerExecutorSessionViewRoutes>[1])
  const path = '/api/executors/' + f.team.executorId + '/coding-sessions/' + sessionId + '/shares'
  const share = () => app.inject({ method: 'POST', url: path, payload: { email: f.recipient.email.toUpperCase() } })
  const sessions = () => app.inject({ method: 'GET', url: '/api/executor-sessions' })
  assert.equal((await sessions()).json().data.length, 2)
  const shared = await share()
  assert.equal(shared.statusCode, 200, shared.body)
  const people = await app.inject({ method: 'GET', url: path })
  assert.equal(people.statusCode, 200, people.body)
  assert.deepEqual(people.json().data, [{ userId: f.recipient.id, displayName: 'Recipient', email: f.recipient.email }])
  actor = recipient
  assert.deepEqual((await sessions()).json().data.map((row: { sessionId: string }) => row.sessionId), [sessionId])
  assert.equal((await share()).statusCode, 404, 'a recipient cannot reshare')
  const input = { organizationId: f.organizationId, userId: f.recipient.id, teamId: f.team.id,
    executorId: f.team.executorId, sessionId }
  assert.equal(await canReadExecutorHostSession(f.prisma, { ...input, actorContext: recipient }), true)
  assert.equal(await canReadExecutorHostSession(f.prisma, input), false, 'public candidates carry no authority')
  assert.equal(await canReadExecutorHostSession(f.prisma, {
    ...input, actorContext: JSON.parse(JSON.stringify(recipient)),
  }), false)
  const delivery = createCodingSessionEventEntitlement(f.prisma, f.authority.humanAuthority)
  const original = { ...input, uoaIdentity: recipient.actionContext.uoaIdentity }
  assert.equal(await delivery(original), true)
  assert.equal(await createCodingSessionEventEntitlement(f.prisma)(original), false)
  assert.equal(await delivery({ ...original, teamId: f.otherTeam.id }), false)
  // External sessions stay owner-only even if a legacy share survives.
  await f.prisma.executorHostSessionShare.create({ data: {
    executorId: f.team.executorId, sessionId: externalId, userId: f.recipient.id,
  } })
  assert.equal(await delivery({ ...original, sessionId: externalId }), false)
  assert.ok((await executorSessionAudience(f.prisma, f.team.executorId, sessionId))?.watchers
    .some(candidate => candidate.userId === f.recipient.id))
  actor = owner
  assert.equal((await app.inject({ method: 'DELETE', url: path + '/' + f.recipient.id })).statusCode, 200)
  assert.equal(await delivery(original), false)
  assert.equal((await share()).statusCode, 200)
  // The current roster can remove a recipient without changing any local membership.
  f.recipient.teamIds.length = 0
  assert.equal(await delivery(original), false)
  assert.equal((await share()).statusCode, 404)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: owner.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.equal((await sessions()).json().data.length, 0)
  assert.equal((await share()).statusCode, 404)
  const principal = await f.prisma.user.findUniqueOrThrow({ where: { id: f.recipient.id } })
  assert.equal(principal.email, null)
  assert.equal(principal.displayName, null)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: { in: [f.team.id, f.otherTeam.id] } } }), 0)
})
