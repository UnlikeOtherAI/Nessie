import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'

process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= 'https://nessie.test/login'
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const { readTeamInterface, readTeamStartingSet } = await import('@nessie/team-admin')
const { registerTeamProvisioningRoutes } = await import('../src/routes/team-provisioning.js')
const { materializeTeamTargetInTransaction } = await import('../src/services/team-target.js')

/**
 * Creating a family through the organisation create request
 * (docs/plans/2026-11-17-family-teams/build.md, "As built" → address and
 * creation): the address UOA is given is generated, a retry replays the first
 * result, a reused key with another interface is refused, and the team is
 * born a family where it is materialized — only for the person who created it.
 * The interface is the creating session's app, never the request's
 * (docs/standards/team-hosts.md, "Two apps, one sign-in").
 */
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)

type Captured = { name?: string; slug?: string; owner_user_id?: string }

const setup = async () => {
  const suffix = randomUUID().slice(0, 8)
  const uoaSub = `uoa-sub-${suffix}`
  const user = await prisma.user.create({ data: { displayName: 'Sarah', email: `family-${suffix}@example.test`, uoaSub } })
  const organization = await prisma.organization.create({ data: { name: `family-source-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const created: Captured[] = []
  const uoaFetch = async (url: URL, init?: { method?: string; body?: unknown }): Promise<Response> => {
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/org/organisations' && init?.method === 'POST') {
      const body = (typeof init.body === 'string' ? JSON.parse(init.body) : init.body) as Captured
      created.push(body)
      const n = `${suffix}-${created.length}`
      return json(201, { id: `uoa-org-${n}`, defaultTeam: { id: `uoa-team-${n}` } })
    }
    return json(404, { ok: false, error: 'NOT_FOUND' })
  }
  const app: FastifyInstance = Fastify({ logger: false })
  // Request admission sets the admitted session's app; this stands in for it.
  let sessionApp: 'work' | 'family' = 'work'
  app.addHook('preHandler', async (request) => { request.sessionApp = sessionApp })
  registerTeamProvisioningRoutes(app, {
    prisma,
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: organization.id },
      actionContext: { uoaIdentity: { subject: uoaSub } },
    }),
    requireUserActor: () => true,
    teamHostBaseDomain: 'nessie.test',
  } as never, { fetchImpl: uoaFetch as never, resolveHost: (async () => ['93.184.216.34']) as never })
  const post = (body: Record<string, unknown>, as: 'work' | 'family' = 'work') => {
    sessionApp = as
    return app.inject({ method: 'POST', url: '/api/teams/organizations', payload: body })
  }
  return { app, created, organization, post, suffix, uoaSub, user }
}

const materialize = (externalOrgId: string, externalTeamId: string, uoaSub: string) => prisma.$transaction(async (tx) => {
  const local = await tx.organization.create({ data: { name: `family-${externalOrgId}`, externalOrgId } })
  return materializeTeamTargetInTransaction(tx, local.id, externalTeamId, {
    teamIds: [externalTeamId], teamRoles: { [externalTeamId]: 'owner' },
    activeOrgId: externalOrgId, activeTeamId: externalTeamId, orgId: externalOrgId, orgRole: 'owner',
  }, uoaSub)
}, { timeout: 30_000 })

test('a family is created with a generated address, and a retry replays it', { skip: !DATABASE }, async () => {
  const { app, created, post, uoaSub } = await setup()
  const first = await post({ name: 'The Carters', idempotencyKey: 'family-key-0001' }, 'family')
  assert.equal(first.statusCode, 200, first.body)
  const team = first.json().data as { externalOrgId: string; externalTeamId: string; interface: string }
  assert.equal(team.interface, 'family')
  assert.equal(created.length, 1)
  assert.equal(created[0]?.name, 'The Carters')
  assert.equal(created[0]?.owner_user_id, uoaSub)
  assert.match(created[0]?.slug ?? '', /^family-[a-z2-7]{20}$/)

  const retry = await post({ name: 'The Carters', idempotencyKey: 'family-key-0001' }, 'family')
  assert.equal(retry.statusCode, 200)
  assert.deepEqual(retry.json().data, team)
  assert.equal(created.length, 1, 'a retry never creates a second organisation')

  const reused = await post({ name: 'The Carters', idempotencyKey: 'family-key-0001' })
  assert.equal(reused.statusCode, 409)
  assert.equal(reused.json().error.code, 'IDEMPOTENCY_KEY_REUSED')
  assert.equal(created.length, 1)
  await app.close()
})

test('a family has no address to choose; a work organisation is created as before', { skip: !DATABASE }, async () => {
  const { app, created, post } = await setup()
  const chosen = await post({ name: 'The Carters', slug: 'carters', idempotencyKey: 'family-key-0002' }, 'family')
  assert.equal(chosen.statusCode, 400)
  assert.equal(chosen.json().error.code, 'ADDRESS_NOT_CHOSEN')
  assert.equal(created.length, 0)

  const work = await post({ name: 'Acme', idempotencyKey: 'work-key-0001' })
  assert.equal(work.statusCode, 200, work.body)
  assert.equal(work.json().data.interface, 'work')
  assert.equal(created[0]?.slug, undefined, 'UOA still derives a work organisation’s address')
  const audit = await prisma.auditLog.findFirst({
    where: { resourceId: work.json().data.externalOrgId, action: 'organization.external_created' },
    select: { metadata: true },
  })
  assert.equal((audit?.metadata as Record<string, unknown>).teamInterface, undefined)
  await app.close()
})

test('the team is born a family where it is materialized, for its creator only', { skip: !DATABASE }, async () => {
  const { app, post, uoaSub } = await setup()
  const family = (await post({ name: 'The Carters', idempotencyKey: 'family-key-0003' }, 'family')).json()
    .data as { externalOrgId: string; externalTeamId: string }
  const target = await materialize(family.externalOrgId, family.externalTeamId, uoaSub)
  assert.equal(await readTeamInterface(prisma, target.teamId), 'family')

  // Somebody else entering first cannot claim the creator's record.
  const other = (await post({ name: 'The Smiths', idempotencyKey: 'family-key-0004' }, 'family')).json()
    .data as { externalOrgId: string; externalTeamId: string }
  const stranger = await setup()
  const strangerTarget = await materialize(other.externalOrgId, other.externalTeamId, stranger.uoaSub)
  assert.equal(await readTeamInterface(prisma, strangerTarget.teamId), 'work')

  const work = (await post({ name: 'Acme', idempotencyKey: 'work-key-0002' })).json()
    .data as { externalOrgId: string; externalTeamId: string }
  const workTarget = await materialize(work.externalOrgId, work.externalTeamId, uoaSub)
  assert.equal(await readTeamInterface(prisma, workTarget.teamId), 'work')
  await Promise.all([app.close(), stranger.app.close()])
})

test('a family is born with its starting set, named in its creator’s language', { skip: !DATABASE }, async () => {
  const { app, post, uoaSub } = await setup()
  const family = (await post({
    name: 'Novákovi', language: 'cs', idempotencyKey: 'family-key-0005',
  }, 'family')).json().data as { externalOrgId: string; externalTeamId: string }
  const target = await materialize(family.externalOrgId, family.externalTeamId, uoaSub)
  const set = await readTeamStartingSet(prisma, target.teamId)
  assert.ok(set?.mainChatId && set.toDoBoardId && set.shoppingBoardId && set.adminProjectId && set.notesSpaceId)
  // The chat the person entered is the family chat, under the family's name.
  assert.equal(target.channelId, set.mainChatId)
  assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: set.mainChatId } })).topic, 'Novákovi')
  assert.equal((await prisma.board.findUniqueOrThrow({ where: { id: set.shoppingBoardId } })).name, 'Nákup')

  const unsupported = await post({ name: 'Acme', language: 'xx', idempotencyKey: 'work-key-0003' })
  assert.equal(unsupported.statusCode, 400)

  // A work organisation keeps exactly what every team is created with.
  const work = (await post({ name: 'Acme', language: 'cs', idempotencyKey: 'work-key-0004' })).json()
    .data as { externalOrgId: string; externalTeamId: string }
  const workTarget = await materialize(work.externalOrgId, work.externalTeamId, uoaSub)
  const workSet = await readTeamStartingSet(prisma, workTarget.teamId)
  assert.equal(workSet?.shoppingBoardId, null)
  assert.equal(workSet?.adminProjectId, null)
  assert.equal(workSet?.notesSpaceId, null)
  await app.close()
})

test('a new team takes the session’s app, never the interface a request names', { skip: !DATABASE }, async () => {
  const { app, created, post, uoaSub } = await setup()
  // A work session asking for a family gets a work organisation, its address derived as any is.
  const asked = await post({ name: 'Not a family', interface: 'family', idempotencyKey: 'work-key-0010' }, 'work')
  assert.equal(asked.statusCode, 200, asked.body)
  assert.equal(asked.json().data.interface, 'work')
  assert.equal(created[0]?.slug, undefined)
  const askedTeam = asked.json().data as { externalOrgId: string; externalTeamId: string }
  assert.equal(await readTeamInterface(prisma, (await materialize(askedTeam.externalOrgId, askedTeam.externalTeamId,
    uoaSub)).teamId), 'work')
  // And a family session asking for work gets a family.
  const family = await post({ name: 'The Carters', interface: 'work', idempotencyKey: 'family-key-0010' }, 'family')
  assert.equal(family.statusCode, 200, family.body)
  assert.equal(family.json().data.interface, 'family')
  const familyTeam = family.json().data as { externalOrgId: string; externalTeamId: string }
  assert.equal(await readTeamInterface(prisma, (await materialize(familyTeam.externalOrgId, familyTeam.externalTeamId,
    uoaSub)).teamId), 'family')
  await app.close()
})

test.after(async () => { if (DATABASE) await prisma.$disconnect() })
