import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type UoaSessionIdentity } from '@nessie/schemas'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '../src/uoa-org-roster.js'
import { createTaskFieldDefinition } from '../src/task-fields.js'
import { updateProjectTask } from '../src/project-task-update.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const uoaSettings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_JWT_KID: 'task-fields-authority-test',
  UOA_CLIENT_SECRET: 'test-only-secret',
}

const withUoaSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(uoaSettings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, uoaSettings)
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

dbTest('bound user task fields require the current exact-team UOA roster', async () => {
  await withUoaSettings(async () => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const organizationId = randomUUID()
    const externalOrgId = `uoa-org-${suffix}`
    const externalTeamId = `uoa-team-${suffix}`
    const anchorProjectId = randomUUID()
    const teamId = randomUUID()
    const projectId = randomUUID()
    const taskId = randomUUID()
    const actorId = randomUUID()
    const targetId = randomUUID()
    const actorSubject = `actor-${suffix}`
    const targetSubject = `target-${suffix}`
    const identity: UoaSessionIdentity = {
      organizationId: externalOrgId,
      subject: actorSubject,
      teamId: externalTeamId,
      tokenVersion: 5,
    }
    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId },
      tenant: { organizationId, teamId },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity },
    })
    const activeRoster = [
      { subject: actorSubject, status: 'ACTIVE', displayName: 'Actor' },
      { subject: targetSubject, status: 'ACTIVE', displayName: 'Target' },
    ]
    const rosterDeps: UoaRosterDeps = {
      uoaConfigured: true,
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async () => new Response(JSON.stringify({ data: activeRoster }), { status: 200 }),
    }

    try {
      await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
      await prisma.user.createMany({ data: [
        { id: actorId, uoaSub: actorSubject },
        { id: targetId, uoaSub: targetSubject },
      ] })
      await prisma.organizationPrincipal.createMany({ data: [
        { organizationId, userId: actorId, uoaSub: actorSubject },
        { organizationId, userId: targetId, uoaSub: targetSubject },
      ] })
      await prisma.project.create({ data: { id: anchorProjectId, organizationId, name: null } })
      await prisma.team.create({ data: {
        id: teamId, projectId: anchorProjectId, externalOrgId, externalTeamId, name: null,
      } })
      await prisma.project.update({ where: { id: anchorProjectId }, data: { teamId } })
      await prisma.project.create({ data: {
        id: projectId, organizationId, teamId, name: `Task fields ${suffix}`,
      } })
      await prisma.task.create({ data: {
        id: taskId, organizationId, projectId, status: 'inbox', title: 'Bound task',
      } })
      await prisma.productAccountLink.create({ data: {
        organizationId, userId: actorId, productSlug: 'nessie', status: 'linked',
        activeOrgId: externalOrgId, activeTeamId: externalTeamId,
        uoaSub: actorSubject, uoaTokenVersion: identity.tokenVersion,
      } })
      const field = await createTaskFieldDefinition(prisma, { id: projectId, organizationId }, {
        name: 'Assignee', type: 'user',
      })
      assert.ok('id' in field)

      await assert.rejects(updateProjectTask(prisma, {
        taskId, organizationId, fields: { fieldValues: { [field.id]: targetId } },
      }, undefined, { uoaRoster: rosterDeps }), UoaRosterIdentityError)

      rosterDeps.fetchImpl = async () => new Response(JSON.stringify({ data: [activeRoster[0]] }), {
        status: 200,
      })
      const revoked = await updateProjectTask(prisma, {
        taskId, organizationId, fields: { fieldValues: { [field.id]: targetId } }, actorId, actorContext,
      }, undefined, { uoaRoster: rosterDeps })
      assert.deepEqual(revoked, { error: 'FIELD_VALUE_INVALID', fieldId: field.id,
        reason: 'not an active member of this team' })
      assert.deepEqual((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).fieldValues, {})

      rosterDeps.fetchImpl = async () => new Response(JSON.stringify({ data: [] }), { status: 503 })
      await assert.rejects(updateProjectTask(prisma, {
        taskId, organizationId, fields: { fieldValues: { [field.id]: targetId } }, actorId, actorContext,
      }, undefined, { uoaRoster: rosterDeps }), UoaRosterUnavailableError)
      assert.deepEqual((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).fieldValues, {})

      rosterDeps.fetchImpl = async () => new Response(JSON.stringify({ data: activeRoster }), { status: 200 })
      const accepted = await updateProjectTask(prisma, {
        taskId, organizationId, fields: { fieldValues: { [field.id]: targetId } }, actorId, actorContext,
      }, undefined, { uoaRoster: rosterDeps })
      assert.ok(!('error' in accepted))
      assert.deepEqual((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).fieldValues,
        { [field.id]: targetId })
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
    } finally {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [actorId, targetId] } } })
      await prisma.$disconnect()
    }
  })
})
