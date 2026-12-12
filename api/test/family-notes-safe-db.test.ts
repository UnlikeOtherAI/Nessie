import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { findTeamNotesSpace } from '@nessie/schemas'
import {
  applyTeamInterface,
  createTeamEnvironmentInTransaction,
  readTeamStartingSet,
  writeMemberSupervision,
} from '@nessie/team-admin'
import {
  canWriteSpace,
  ensureMyDocsSpace,
  ensureProjectDocumentsSpace,
  loadSpaceViewer,
  readableKnowledgeSpaceWhere,
} from '@nessie/knowledge'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerProjectRoutes } from '../src/routes/projects.js'
import { registerSecretRoutes } from '../src/routes/secrets.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createLocalMemorySecretVault } from '../src/services/secret-vault.js'

/**
 * Nessie Family's Notes and Safe against the real tables
 * (docs/testing/focused-gates/family-notes-safe.md). Notes are documents and
 * the Safe is the parents' project, so every rule here is an existing rule of
 * any team, read for a family: the family notes are the family project's
 * documents space, everyone's to read and write; a person's own notes are
 * their personal space, theirs alone; the parents' project, its documents and
 * its secrets are its members' and the parents'. The one server change is that
 * a supervised member is never added to a protected project.
 */
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)

type Family = Awaited<ReturnType<typeof makeFamily>>

const makeFamily = async () => {
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `notes-safe-${suffix}` } })
  const environment = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    name: 'The Carters', organizationId: organization.id,
  }))
  const person = async (name: string, role: 'owner' | 'member') => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role, userId: user.id } })
    await prisma.teamMember.create({ data: { role: role === 'owner' ? 'admin' : 'member', teamId: environment.teamId, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId: environment.projectId, role: 'member', userId: user.id } })
    return user.id
  }
  const parent = await person('mum', 'owner')
  const grandma = await person('grandma', 'member')
  const child = await person('child', 'member')
  await prisma.$transaction((tx) => applyTeamInterface(tx, {
    familyName: 'The Carters', language: 'en-GB', teamId: environment.teamId, teamInterface: 'family', updatedByUserId: parent,
  }))
  await writeMemberSupervision(prisma, {
    ageBand: null, organizationId: organization.id, supervised: true, teamId: environment.teamId,
    updatedByUserId: parent, userId: child,
  })
  const set = await readTeamStartingSet(prisma, environment.teamId)
  assert.ok(set?.adminProjectId && set.notesSpaceId, 'the family has its parents\' project and its notes')
  return {
    adminProjectId: set.adminProjectId, child, grandma, homeProjectId: environment.projectId,
    notesSpaceId: set.notesSpaceId, organizationId: organization.id, parent, teamId: environment.teamId,
  }
}

const actor = (family: Family, userId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `notes-safe-${userId.slice(0, 6)}` },
  actor: { actorId: userId, actorType: 'user', roles: [userId === family.parent ? 'owner' : 'member'] },
  tenant: { organizationId: family.organizationId, projectId: family.homeProjectId, teamId: family.teamId },
} as AuthorizedActionContext)

/** The project routes as the server wires them, acting as whoever `as` names. */
const projectApp = (family: Family) => {
  let current = family.parent
  const helpers = createRequestHelpers(prisma)
  const app: FastifyInstance = Fastify({ logger: false })
  registerProjectRoutes(app, {
    MEMBERSHIP_ROLES: ['member', 'admin'],
    isProjectAccessibleToActor: helpers.isProjectAccessibleToActor,
    personDisplays: { resolve: async () => [] },
    prisma,
    requireActorContext: () => actor(family, current),
    requireProjectModifier: async (context: AuthorizedActionContext, projectId: string, reply: FastifyReply) => {
      if (await helpers.canActorModifyProject(context, projectId)) return true
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return false
    },
    resolveMembershipRole: (role: string | undefined) => (role === undefined ? 'member' : role),
  } as unknown as RouteDeps)
  return {
    app,
    as: (userId: string) => { current = userId; return app },
  }
}

const viewerOf = (family: Family, userId: string) => loadSpaceViewer(prisma, family.organizationId,
  { actorId: userId, actorType: 'user' },
  { liveEntitlements: { kind: 'local', organizationId: family.organizationId, userId }, teamId: family.teamId })

const reads = async (family: Family, userId: string, spaceId: string): Promise<boolean> => {
  const where = readableKnowledgeSpaceWhere(family.organizationId, await viewerOf(family, userId))
  return (await prisma.knowledgeSpace.count({ where: { AND: [{ id: spaceId }, ...(where ? [where] : [])] } })) === 1
}

const writes = async (family: Family, userId: string, spaceId: string): Promise<boolean> => {
  const space = await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: spaceId }, include: { members: true } })
  return canWriteSpace({
    ...space,
    memberAgentIds: space.members.flatMap((member) => (member.agentId ? [member.agentId] : [])),
    memberUserIds: space.members.flatMap((member) => (member.userId ? [member.userId] : [])),
  } as never, await viewerOf(family, userId))
}

const myDocs = (family: Family, userId: string) => ensureMyDocsSpace(prisma, {
  organizationId: family.organizationId, projectId: family.homeProjectId, teamId: family.teamId, userId,
}).then((result) => result.spaceId)

test('family notes are everyone\'s; a person\'s own notes are theirs alone', { skip: !DATABASE }, async () => {
  const family = await makeFamily()
  // The screen's find rule and the starting set name the same space.
  const spaces = await prisma.knowledgeSpace.findMany({ where: { organizationId: family.organizationId } })
  assert.equal(findTeamNotesSpace(spaces.map((space) => ({ ...space, metadata: space.metadata as Record<string, unknown> })),
    family.homeProjectId)?.id, family.notesSpaceId)
  const familyNotes = await ensureProjectDocumentsSpace(prisma, {
    actorId: family.child, organizationId: family.organizationId, projectId: family.homeProjectId,
  })
  assert.equal(familyNotes.spaceId, family.notesSpaceId, 'the Notes screen\'s read opens the family notes')

  for (const userId of [family.parent, family.grandma, family.child]) {
    assert.equal(await reads(family, userId, family.notesSpaceId), true, 'everyone reads the family notes')
    assert.equal(await writes(family, userId, family.notesSpaceId), true, 'everyone writes the family notes')
  }

  const childNotes = await myDocs(family, family.child)
  const parentNotes = await myDocs(family, family.parent)
  assert.equal(await reads(family, family.child, childNotes), true)
  assert.equal(await reads(family, family.parent, childNotes), false, 'a parent does not read a child\'s own notes')
  assert.equal(await reads(family, family.grandma, childNotes), false)
  assert.equal(await reads(family, family.child, parentNotes), false, 'a child does not read a parent\'s own notes')
})

test('a child is refused the parents\' project, its documents and its logins on the server', { skip: !DATABASE }, async () => {
  const family = await makeFamily()
  const { app, as } = projectApp(family)
  const safeDocs = await ensureProjectDocumentsSpace(prisma, {
    actorId: family.parent, organizationId: family.organizationId, projectId: family.adminProjectId,
  })
  assert.equal(await reads(family, family.parent, safeDocs.spaceId), true)
  assert.equal(await reads(family, family.child, safeDocs.spaceId), false)

  const listed = await as(family.child).inject({ method: 'GET', url: '/api/v1/tasks/projects' })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal((listed.json().data as { id: string }[]).some((project) => project.id === family.adminProjectId), false)
  const members = await as(family.child).inject({ method: 'GET', url: `/api/v1/tasks/projects/${family.adminProjectId}/members` })
  assert.equal(members.statusCode, 404)

  // Nobody can let a supervised member in: not a parent, not a grown-up who was let in.
  const byParent = await as(family.parent).inject({
    method: 'POST', payload: { userId: family.child }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members`,
  })
  assert.equal(byParent.statusCode, 403, byParent.body)
  assert.equal(byParent.json().error.code, 'SUPERVISED_MEMBER_PROTECTED_PROJECT')
  assert.equal(await prisma.projectMember.count({ where: { projectId: family.adminProjectId, userId: family.child } }), 0)
  await as(family.parent).inject({ method: 'POST', payload: { userId: family.grandma }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members` })
  const byGrandma = await as(family.grandma).inject({
    method: 'POST', payload: { userId: family.child }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members`,
  })
  assert.equal(byGrandma.statusCode, 403, byGrandma.body)
  // The refusal is about protected projects only: a child still joins an ordinary one.
  const open = await prisma.project.create({ data: { name: 'Holiday', organizationId: family.organizationId, teamId: family.teamId } })
  await prisma.projectMember.create({ data: { projectId: open.id, role: 'member', userId: family.parent } })
  const ordinary = await as(family.parent).inject({ method: 'POST', payload: { userId: family.child }, url: `/api/v1/tasks/projects/${open.id}/members` })
  assert.equal(ordinary.statusCode, 201, ordinary.body)
  await app.close()
})

test('a grown-up opens the Safe only after a parent lets them in, and not after', { skip: !DATABASE }, async () => {
  const family = await makeFamily()
  const { app, as } = projectApp(family)
  const safeDocs = (await ensureProjectDocumentsSpace(prisma, {
    actorId: family.parent, organizationId: family.organizationId, projectId: family.adminProjectId,
  })).spaceId
  const listsSafe = async () => {
    const response = await as(family.grandma).inject({ method: 'GET', url: '/api/v1/tasks/projects' })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json().data as { id: string }[]).some((project) => project.id === family.adminProjectId)
  }

  assert.equal(await listsSafe(), false)
  assert.equal(await reads(family, family.grandma, safeDocs), false)

  const added = await as(family.parent).inject({
    method: 'POST', payload: { userId: family.grandma }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members`,
  })
  assert.equal(added.statusCode, 201, added.body)
  assert.equal(await listsSafe(), true, 'the Safe appears for the grown-up let in')
  assert.equal(await reads(family, family.grandma, safeDocs), true)
  assert.equal(await writes(family, family.grandma, safeDocs), true)

  // A project's members have equal rights (`canModifyProject`), so a grown-up let in
  // can let another grown-up in through the API; the Safe's screen offers it to parents only.
  const aunt = await prisma.user.create({ data: { displayName: 'aunt', email: `aunt-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: family.organizationId, role: 'member', userId: aunt.id } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: family.teamId, userId: aunt.id } })
  const byGrownUp = await as(family.grandma).inject({
    method: 'POST', payload: { userId: aunt.id }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members`,
  })
  assert.equal(byGrownUp.statusCode, 201, byGrownUp.body)

  const removed = await as(family.parent).inject({
    method: 'DELETE', url: `/api/v1/tasks/projects/${family.adminProjectId}/members/${family.grandma}`,
  })
  assert.equal(removed.statusCode, 200, removed.body)
  assert.equal(await listsSafe(), false, 'and goes when they are taken off')
  assert.equal(await reads(family, family.grandma, safeDocs), false)
  await app.close()
})

test('the Safe\'s logins list to its members as metadata only, never a value', { skip: !DATABASE }, async () => {
  const family = await makeFamily()
  const { app: projects, as } = projectApp(family)
  const value = `never-listed-${randomUUID()}`
  // Written as `POST /api/v1/workflows/secrets` writes its row; the value itself lives in the vault, never here.
  await prisma.secret.create({ data: {
    createdById: family.parent, description: 'Broadband\nUser name: carter', name: 'LOGIN_BROADBAND_TEST',
    organizationId: family.organizationId, reference: `sec_${randomUUID()}`, scopeId: family.adminProjectId,
    scopeType: 'project', vaultReference: `infisical://fixture/${value}`,
  } })
  // The secret store asks for the request's prepared human authority, as the server's auth layer attaches it.
  const admission = createUoaHumanAdmission(prisma)
  const prepared = new Map<string, AuthorizedActionContext>()
  for (const userId of [family.parent, family.grandma, family.child]) {
    const result = await prepareActorHumanAuthority(admission, actor(family, userId))
    assert.ok(result.actorContext, `${userId} is admitted`)
    prepared.set(userId, result.actorContext)
  }
  let current = family.parent
  const secrets: FastifyInstance = Fastify({ logger: false })
  const vault = createLocalMemorySecretVault()
  registerSecretRoutes(secrets, { prisma, requireActorContext: () => prepared.get(current),
    secretVault: () => vault } as unknown as RouteDeps)
  const list = async (userId: string) => {
    current = userId
    const response = await secrets.inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.body.includes(value), false, 'no list read carries the value or the vault location')
    return (response.json().data as { scopeId: string; scopeType: string; vaultReference?: string }[])
      .filter((secret) => secret.scopeType === 'project' && secret.scopeId === family.adminProjectId)
  }

  const forParent = await list(family.parent)
  assert.equal(forParent.length, 1)
  assert.equal('vaultReference' in forParent[0]!, false)
  assert.equal('value' in forParent[0]!, false)
  assert.equal((await list(family.child)).length, 0, 'a child lists no login')
  assert.equal((await list(family.grandma)).length, 0, 'nor does a grown-up who was not let in')
  await as(family.parent).inject({ method: 'POST', payload: { userId: family.grandma }, url: `/api/v1/tasks/projects/${family.adminProjectId}/members` })
  assert.equal((await list(family.grandma)).length, 1, 'a grown-up let in lists it')
  // A protected project's members manage its secrets (docs/secret-management-spec.md → "Scope"),
  // so a grown-up let in adds a login too — and a child never can.
  current = family.grandma
  const added = await secrets.inject({ method: 'POST', payload: {
    name: 'LOGIN_SCHOOL_TEST', scopeId: family.adminProjectId, scopeType: 'project', value,
  }, url: '/api/v1/workflows/secrets' })
  assert.equal(added.statusCode, 201, added.body)
  current = family.child
  const refused = await secrets.inject({ method: 'POST', payload: {
    name: 'LOGIN_GAME_TEST', scopeId: family.adminProjectId, scopeType: 'project', value,
  }, url: '/api/v1/workflows/secrets' })
  assert.equal(refused.statusCode, 403, refused.body)
  await as(family.parent).inject({ method: 'DELETE', url: `/api/v1/tasks/projects/${family.adminProjectId}/members/${family.grandma}` })
  assert.equal((await list(family.grandma)).length, 0)
  await secrets.close()
  await projects.close()
})
