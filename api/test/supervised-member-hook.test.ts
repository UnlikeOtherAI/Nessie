import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { writeMemberSupervision } from '@nessie/team-admin'

import { registerSupervisedMemberHook, SUPERVISED_MEMBER_REFUSED_ROUTES } from '../src/lib/supervised-member-hook.js'
import { cleanSupervision, seedSupervision } from './member-supervision-fixture.js'

/**
 * What a supervised member may not do, refused on the server
 * (docs/standards/member-supervision.md): the registry names real routes, a
 * supervised member is refused each, anybody else reaches them, and a card is
 * refused only when pressing it would run an action of its own.
 */

const ROUTES_DIR = join(import.meta.dirname, '..', 'src', 'routes')
const sourceOf = (dir: string): string => readdirSync(dir).map((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? sourceOf(path) : name.endsWith('.ts') ? readFileSync(path, 'utf8') : ''
}).join('\n')
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

test('every refused route is a route the API really registers', () => {
  const source = sourceOf(ROUTES_DIR)
  for (const entry of Object.values(SUPERVISED_MEMBER_REFUSED_ROUTES).flat()) {
    const [method, path] = entry.split(' ') as [string, string]
    // `app.post('/path'`, or with a type argument: `app.delete<{ … }>(\n  '/path'`.
    const declared = new RegExp(`app\\.${method.toLowerCase()}(?:<[^(]*?>)?\\(\\s*['"\`]${escape(path)}['"\`]`)
    assert.ok(declared.test(source), `${entry} is not declared in api/src/routes`)
  }
})

test('the registry covers each capability the contract names', () => {
  assert.deepEqual(Object.keys(SUPERVISED_MEMBER_REFUSED_ROUTES).sort(),
    ['accounts', 'agents', 'approvals', 'apps', 'people', 'secrets', 'supervision'])
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a supervised member is refused what is theirs to ask for, and nobody else is', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedSupervision(prisma, randomUUID())
  t.after(async () => {
    await cleanSupervision(prisma, fixture)
    await prisma.$disconnect()
  })
  await writeMemberSupervision(prisma, {
    organizationId: fixture.organizationId, teamId: fixture.teamOneId, userId: fixture.users.child,
    supervised: true, ageBand: null, updatedByUserId: fixture.users.admin,
  })
  const actors: Record<string, AuthorizedActionContext> = {
    child: fixture.actors.child, member: fixture.actors.member, inTeamTwo: {
      ...fixture.actors.child, tenant: { ...fixture.actors.child.tenant, teamId: fixture.teamTwoId },
    } as AuthorizedActionContext,
  }
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.actorContext = actors[String(request.headers['x-test-actor'])]
  })
  registerSupervisedMemberHook(app, prisma)
  // The API's own onSend hooks defer the write, as here: a refusal that does
  // not halt the route lets the handler run before the 403 is on the wire.
  app.addHook('onSend', async (_request, _reply, payload) => {
    await new Promise((settled) => setTimeout(settled, 20))
    return payload
  })
  // Every request that reaches a handler is counted: a refusal must stop
  // before it, or the handler answers a second time over the 403.
  const handled: string[] = []
  const reached = (request: { routeOptions: { url?: string }; headers: Record<string, unknown> }) => {
    handled.push(`${String(request.headers['x-test-actor'])} ${request.routeOptions.url}`)
    return { reached: true }
  }
  app.post('/api/v1/agents', reached)
  app.post('/api/v1/integrations/apps/:slug/connect', reached)
  app.post('/api/v1/identity/team/invitations', reached)
  app.post('/api/v1/workflows/approvals/:approvalId/resolve', reached)
  app.post('/api/v1/agents/agent-cards/:cardId/respond', reached)
  app.get('/api/v1/agents', reached)
  t.after(() => app.close())
  const send = (actor: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { 'x-test-actor': actor }, ...(payload ? { payload } : {}) })

  for (const url of ['/api/v1/agents', '/api/v1/integrations/apps/gmail/connect', '/api/v1/identity/team/invitations', `/api/v1/workflows/approvals/${randomUUID()}/resolve`]) {
    const before = handled.length
    const refused = await send('child', 'POST', url, {})
    assert.equal(refused.statusCode, 403, url)
    assert.equal(refused.json().error.code, 'SUPERVISED_MEMBER')
    assert.equal(handled.length, before, `the refused ${url} never reaches its handler`)
    assert.equal((await send('member', 'POST', url, {})).statusCode, 200, url)
    // Supervision is one team's: the same person standing in another team is not refused.
    assert.equal((await send('inTeamTwo', 'POST', url, {})).statusCode, 200, url)
  }
  // Reading is not refused.
  assert.equal((await send('child', 'GET', '/api/v1/agents')).statusCode, 200)

  // A choice in a conversation is the member's to make…
  const card = `/api/v1/agents/agent-cards/${fixture.cardId}/respond`
  assert.equal((await send('child', 'POST', card, { actionKey: 'a' })).statusCode, 200)
  // …a button that runs a prepared call, or Send on a mail draft, is not.
  await prisma.agentCard.update({ where: { id: fixture.cardId }, data: {
    preparedActions: { a: { tool: 'ticket_create', arguments: { title: 'x' } } } } })
  assert.equal((await send('child', 'POST', card, { actionKey: 'a' })).statusCode, 403)
  assert.equal((await send('child', 'POST', card, { actionKey: 'b' })).statusCode, 200)
  assert.equal((await send('member', 'POST', card, { actionKey: 'a' })).statusCode, 200)
  await prisma.agentCard.update({ where: { id: fixture.cardId }, data: {
    preparedActions: Prisma.DbNull, mailCompose: { to: ['someone@example.test'] } } })
  assert.equal((await send('child', 'POST', card, { actionKey: 'send' })).statusCode, 403)
})
