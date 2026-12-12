import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { prepareSecretVaultAuthority } from '../src/services/secret-vault-authority/context.js'
import { canManageSecret, secretIdsManagedByActor } from '../src/services/secret-vault-write.js'
import { json, makeRevealWorld, revealApp, type RevealWorld } from './support/secret-reveal-world.js'

/**
 * A login is more than a password (docs/secret-management-spec.md → "Login
 * details"): the fields, their bounds, editing without the value, the
 * migration of the Safe's labelled lines, and the supervision mark that takes a
 * member out of the team's protected projects.
 */
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)
const opts = { skip: !DATABASE }

const create = (app: ReturnType<typeof revealApp>, userId: string, payload: Record<string, unknown>) =>
  app.as(userId).inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload })

test('login details are stored as fields, bounded, and the address is an http(s) one', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const base = { scopeType: 'personal', value: `obviously-fake-${randomUUID()}` }
  const refused = [
    { name: 'BAD_SCHEME', webAddress: 'javascript:alert(1)' },
    { name: 'BAD_FILE', webAddress: 'file:///etc/passwd' },
    { name: 'NO_SCHEME', webAddress: 'example.com' },
    { name: 'TWO_LINES', userName: 'carter\nfamily' },
    { name: 'LONG_USER', userName: 'u'.repeat(201) },
    { name: 'LONG_NOTE', note: 'n'.repeat(1_001) },
    { name: 'LONG_ADDRESS', webAddress: `https://example.com/${'a'.repeat(2_048)}` },
  ]
  for (const fields of refused) {
    const response = await create(app, world.owner, { ...base, ...fields })
    assert.equal(response.statusCode, 400, `${fields.name}: ${response.body}`)
  }
  const saved = await create(app, world.owner, { ...base, name: 'GOOD_LOGIN', note: 'Line one\nLine two',
    userName: '  carter.family ', webAddress: 'https://example.com/login' })
  assert.equal(saved.statusCode, 201, saved.body)
  const row = await prisma.secret.findUniqueOrThrow({ where: { reference: String(json(saved).data?.reference) } })
  assert.deepEqual([row.userName, row.webAddress, row.note, row.description],
    ['carter.family', 'https://example.com/login', 'Line one\nLine two', null], 'fields, not a parsed description')
  const listed = await app.as(world.owner).inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
  const listedRow = (json(listed).data as unknown as Record<string, unknown>[]).find((secret) => secret.name === 'GOOD_LOGIN')
  assert.equal(listedRow?.userName, 'carter.family', 'the list returns the fields')
  await app.app.close()
})

test('a manager edits the name, description and details without the value, audited by field name', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const value = `obviously-fake-${randomUUID()}`
  const saved = await create(app, world.grownUp, { description: 'Broadband', name: 'LOGIN_BROADBAND',
    scopeId: world.parentsProjectId, scopeType: 'project', userName: 'old.name', value })
  const reference = String(json(saved).data?.reference)
  const patch = (payload: unknown, userId = world.grownUp) =>
    app.as(userId).inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${reference}`, payload: payload as object })

  assert.equal((await patch({})).statusCode, 400, 'nothing to change')
  assert.equal((await patch({ value: 'new' })).statusCode, 400, 'the value is never changed here')
  assert.equal((await patch({ webAddress: 'javascript:alert(1)' })).statusCode, 400)

  const edited = await patch({ description: 'Home broadband', name: 'LOGIN_HOME_BROADBAND', note: 'Hall cupboard',
    userName: 'new.name', webAddress: 'https://isp.example' })
  assert.equal(edited.statusCode, 200, edited.body)
  const row = await prisma.secret.findUniqueOrThrow({ where: { reference } })
  assert.deepEqual([row.name, row.description, row.userName, row.webAddress, row.note],
    ['LOGIN_HOME_BROADBAND', 'Home broadband', 'new.name', 'https://isp.example', 'Hall cupboard'])
  assert.equal(await app.vault.revealValue({ name: `NESSIE_${reference.slice(4).toUpperCase()}`,
    namespace: { organizationId: world.organizationId, scopeId: world.parentsProjectId, scopeType: 'project' },
    vaultReference: row.vaultReference }), value, 'the value is untouched by an edit')
  const audit = await prisma.auditLog.findMany({ where: { organizationId: world.organizationId, action: 'secret.updated' } })
  assert.equal(audit.length, 1)
  assert.deepEqual((audit[0]!.metadata as { fields: string[] }).fields,
    ['description', 'name', 'note', 'userName', 'webAddress'])
  assert.equal(JSON.stringify(audit).includes('new.name'), false, 'the audit names fields, not their contents')

  const cleared = await patch({ note: null, userName: '' })
  assert.equal(cleared.statusCode, 200, cleared.body)
  assert.deepEqual([json(cleared).data?.note, json(cleared).data?.userName], [null, null])

  assert.equal((await patch({ note: 'not mine' }, world.member)).statusCode, 403, 'a non-manager cannot edit')

  // A rename is a write of the new name: it may not take a sibling's name, nor one locked above.
  await create(app, world.owner, { name: 'LOGIN_TAKEN', scopeId: world.parentsProjectId, scopeType: 'project', value })
  const taken = await patch({ name: 'LOGIN_TAKEN' })
  assert.equal(taken.statusCode, 409, taken.body)
  assert.equal(json(taken).error?.code, 'SECRET_NAME_TAKEN')
  await create(app, world.owner, { locked: true, name: 'TEAM_WIDE_KEY', scopeId: world.teamA, scopeType: 'team', value })
  const locked = await patch({ name: 'TEAM_WIDE_KEY' })
  assert.equal(locked.statusCode, 409, locked.body)
  assert.equal(json(locked).error?.code, 'SECRET_LOCKED_ABOVE')

  await app.as(world.grownUp).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/revoke`, payload: {} })
  const revoked = await patch({ note: 'after revoke' })
  assert.equal(json(revoked).error?.code, 'SECRET_NOT_ACTIVE')
  await app.app.close()
})

test('the list\'s viewerMayManage is exactly canManageSecret, row by row', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const value = `obviously-fake-${randomUUID()}`
  // An archived protected project the grown-up belongs to, with a key saved before it was archived.
  const archived = await prisma.project.create({ data: { name: 'Old parents', organizationId: world.organizationId,
    teamId: world.teamA, visibility: 'protected' } })
  await prisma.projectMember.create({ data: { projectId: archived.id, role: 'member', userId: world.grownUp } })
  for (const [userId, payload] of [
    [world.owner, { name: 'ORG_KEY', scopeId: world.organizationId, scopeType: 'organization' }],
    [world.owner, { name: 'TEAM_KEY', scopeId: world.teamA, scopeType: 'team' }],
    [world.owner, { name: 'PARENTS_KEY', scopeId: world.parentsProjectId, scopeType: 'project' }],
    [world.owner, { name: 'PUBLIC_KEY', scopeId: world.publicProjectId, scopeType: 'project' }],
    [world.owner, { name: 'ARCHIVED_KEY', scopeId: archived.id, scopeType: 'project' }],
    [world.owner, { name: 'HOME_KEY', scopeId: world.homeProjectA, scopeType: 'project' }],
    [world.grownUp, { name: 'OWN_KEY', scopeType: 'personal' }],
    [world.member, { name: 'MEMBER_KEY', scopeType: 'personal' }],
  ] as const) {
    assert.equal((await create(app, userId, { ...payload, value })).statusCode, 201)
  }
  await prisma.project.update({ where: { id: archived.id }, data: { archivedAt: new Date() } })
  const admission = createUoaHumanAdmission(prisma)
  const managed = async (userId: string) => {
    const source = { actionContext: { requestId: randomUUID() }, actor: { actorId: userId, actorType: 'user',
      roles: [] }, tenant: { organizationId: world.organizationId, teamId: world.teamA } } as AuthorizedActionContext
    const actor = (await prepareActorHumanAuthority(admission, source, { fresh: true })).actorContext!
    const authority = await prepareSecretVaultAuthority(prisma, actor)
    const secrets = await prisma.secret.findMany({ where: { organizationId: world.organizationId } })
    const batch = await secretIdsManagedByActor({ authority, prisma }, secrets)
    for (const secret of secrets) {
      assert.equal(batch.has(secret.id), await canManageSecret({ authority, prisma, secret, permission: 'manage' }),
        `${secret.name} for ${userId}: the list and the check agree`)
    }
    return secrets.filter((secret) => batch.has(secret.id)).map((secret) => secret.name).sort()
  }
  // An admin outside both projects: every shared key.
  assert.deepEqual(await managed(world.owner),
    ['ARCHIVED_KEY', 'HOME_KEY', 'ORG_KEY', 'PARENTS_KEY', 'PUBLIC_KEY', 'TEAM_KEY'])
  // A member of a protected project (archived or not) and of a public one: the protected ones only.
  assert.deepEqual(await managed(world.grownUp), ['ARCHIVED_KEY', 'OWN_KEY', 'PARENTS_KEY'])
  // A member of a public project who is not in the protected one: their own key only.
  assert.deepEqual(await managed(world.member), ['MEMBER_KEY'])
  await app.app.close()
})

test('the migration moves the Safe\'s labelled lines into the fields, and nothing else', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const sql = await readFile(new URL('../prisma/historical-test-fixtures/20261118120000_secret_login_fields_and_reveal/migration.sql',
    import.meta.url), 'utf8')
  const update = sql.slice(sql.indexOf('WITH parsed AS'), sql.lastIndexOf(';') + 1)
  const row = (name: string, description: string | null, scopeType: 'project' | 'personal' = 'project') =>
    prisma.secret.create({ data: { createdById: world.owner, description, name, organizationId: world.organizationId,
      reference: `sec_${randomUUID().replaceAll('-', '')}`, scopeId: scopeType === 'project' ? world.parentsProjectId : world.owner,
      scopeType, vaultReference: `memory://fixture/${randomUUID()}` } })
  const full = await row('LOGIN_BROADBAND_A1B2', 'Broadband\nUser name: carter.family\nWeb address: example.net\nNote: Router is in the hall.\nSecond line.')
  const some = await row('LOGIN_SCHOOL_X1', 'School\nWeb address: https://school.example/login')
  const onlyFor = await row('LOGIN_GYM_Q', 'Gym')
  const foreign = await row('API_TOKEN', 'Ops\nUser name: robot')
  const personal = await row('LOGIN_MINE_Z', 'Mine\nUser name: me', 'personal')
  const badAddress = await row('LOGIN_ODD_K', 'Odd\nWeb address: javascript:alert(1)')
  const outOfOrder = await row('LOGIN_SWAP_W', 'Swap\nNote: first\nUser name: second')
  await prisma.$executeRawUnsafe(update)
  const read = (id: string) => prisma.secret.findUniqueOrThrow({ where: { id }, select: {
    description: true, note: true, userName: true, webAddress: true } })
  assert.deepEqual(await read(full.id), { description: 'Broadband', note: 'Router is in the hall.\nSecond line.',
    userName: 'carter.family', webAddress: 'https://example.net' })
  assert.deepEqual(await read(some.id), { description: 'School', note: null, userName: null,
    webAddress: 'https://school.example/login' })
  assert.deepEqual(await read(onlyFor.id), { description: 'Gym', note: null, userName: null, webAddress: null })
  assert.deepEqual(await read(foreign.id), { description: 'Ops\nUser name: robot', note: null, userName: null,
    webAddress: null }, 'not a Safe login')
  assert.equal((await read(personal.id)).userName, null, 'not a project secret')
  assert.equal((await read(badAddress.id)).description, 'Odd\nWeb address: javascript:alert(1)', 'an address it cannot keep')
  assert.deepEqual(await read(outOfOrder.id), { description: 'Swap', note: 'first\nUser name: second', userName: null,
    webAddress: null }, 'a note runs to the end, as the Safe wrote it')
})

test('marking a member supervised takes them out of the team\'s protected projects in the same step', opts, async () => {
  const world: RevealWorld = await makeRevealWorld(prisma)
  const open = await prisma.project.create({ data: { name: 'Holiday', organizationId: world.organizationId,
    teamId: world.teamA } })
  const otherTeamProtected = await prisma.project.create({ data: { name: 'B parents', organizationId: world.organizationId,
    teamId: world.teamB, visibility: 'protected' } })
  for (const projectId of [open.id, otherTeamProtected.id]) {
    await prisma.projectMember.create({ data: { projectId, role: 'member', userId: world.grownUp } })
  }
  const admin: AuthorizedActionContext = { actionContext: { requestId: randomUUID() },
    actor: { actorId: world.owner, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: world.organizationId, teamId: world.teamA } } as AuthorizedActionContext
  const app = Fastify()
  registerMemberSupervisionRoutes(app, { personDisplays: createLivePersonDisplayResolver(), prisma,
    requireActorContext: () => admin, uoaAssuranceResolver: undefined } as never)
  const marked = await app.inject({ method: 'PUT', url: `/api/v1/identity/people/${world.grownUp}/supervision`,
    payload: { supervised: true } })
  assert.equal(marked.statusCode, 200, marked.body)
  const memberships = await prisma.projectMember.findMany({ where: { userId: world.grownUp }, select: { projectId: true } })
  const ids = new Set(memberships.map((membership) => membership.projectId))
  assert.equal(ids.has(world.parentsProjectId), false, 'out of this team\'s protected project')
  assert.equal(ids.has(open.id), true, 'an ordinary project keeps them')
  assert.equal(ids.has(otherTeamProtected.id), true, 'another team\'s project is that team\'s business')
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: world.organizationId,
    action: 'member.supervision.marked', resourceId: world.grownUp } })
  assert.deepEqual((audit.metadata as { removedFromProtectedProjectIds: string[] }).removedFromProtectedProjectIds,
    [world.parentsProjectId], 'the mark\'s own audit row names what they left')
  await app.close()
})
