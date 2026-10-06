import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerTriggerRoutes } from '../src/routes/triggers.js'
import { registerWorkflowInstallationRoutes } from '../src/routes/workflows/installations.js'

// A workflow trigger stores the launch origin of the person who saves it, the
// way an agent schedule does, so a step of a fired run that Ledger signs as a
// person has one. Through the two routes a person saves a workflow trigger by:
// creating it, and saving one that was created before triggers kept an origin.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Identity = { createdByUserId?: unknown; launchOrigin?: unknown; authorUserId?: unknown }

runDatabaseTest('creating or saving a workflow trigger captures the saver’s launch origin', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `wf-trigger-origin-routes ${randomUUID()}` } })
  const [creator, colleague, outsider] = await Promise.all(['Creator', 'Colleague', 'Outsider'].map((displayName) =>
    prisma.user.create({ data: { displayName, email: `wf-${randomUUID()}@example.com` } })))
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.organizationMember.createMany({
    data: [creator!, colleague!, outsider!].map((user) => ({ organizationId: org.id, role: 'owner' as const, userId: user.id })),
  })
  // The outsider administers the organisation but is not in this team.
  await prisma.teamMember.createMany({
    data: [creator!, colleague!].map((user) => ({ teamId: team.id, userId: user.id })),
  })
  const template = await prisma.workflowTemplate.create({
    data: {
      createdByActorId: creator!.id,
      createdByActorType: 'user',
      graphJson: { steps: [{ id: 'read', input: { key: 'k', toolName: 'state_get' }, type: 'tool' }] },
      name: `wf ${randomUUID()}`,
      organizationId: org.id,
    },
  })
  const installation = await prisma.workflowInstallation.create({
    data: {
      createdByActorId: creator!.id,
      createdByActorType: 'user',
      organizationId: org.id,
      status: 'active',
      teamId: team.id,
      workflowTemplateId: template.id,
      workflowTemplateVersion: 1,
    },
  })

  /** A signed-in owner standing in the workflow's team, as the session resolver builds it. */
  const sessionOf = (userId: string): AuthorizedActionContext => ({
    actionContext: {
      requestId: `workflow-trigger-origin-${userId}`,
      uoaIdentity: { organizationId: 'uoa-org', subject: `uoa-${userId}`, teamId: 'uoa-team', tokenVersion: 2 },
    },
    actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: parseOrganizationId(org.id), teamId: parseTeamId(team.id) },
  })
  const originOf = (userId: string) => ({
    organizationId: org.id,
    teamId: team.id,
    uoaIdentity: sessionOf(userId).actionContext.uoaIdentity,
    userId,
  })

  let session = sessionOf(creator!.id)
  const app = Fastify({ logger: false })
  const deps = {
    isAgentAccessibleToActor: async () => true,
    isTriggerAccessibleToActor: async () => true,
    isWorkflowInstallationAccessibleToActor: async () => true,
    prisma,
    requireActorContext: () => session,
    requireOrgAdmin: () => true,
    requireUserActor: () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
  }
  registerTriggerRoutes(app, deps as unknown as Parameters<typeof registerTriggerRoutes>[1])
  registerWorkflowInstallationRoutes(app, deps as unknown as Parameters<typeof registerWorkflowInstallationRoutes>[1])
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [creator!.id, colleague!.id, outsider!.id] } } })
    await prisma.$disconnect()
  })

  const identityOf = async (triggerId: string): Promise<Identity> => {
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
    const config = row.config as Record<string, unknown>
    return {
      authorUserId: config['authorUserId'],
      createdByUserId: config['createdByUserId'],
      launchOrigin: config['launchOrigin'],
    }
  }
  const create = async (payload: Record<string, unknown>) => {
    const response = await app.inject({
      method: 'POST',
      payload,
      url: `/api/workflow-installations/${installation.id}/triggers`,
    })
    assert.equal(response.statusCode, 201, response.body)
    return (response.json() as { data: { config: Record<string, unknown>; id: string } }).data
  }
  const save = async (triggerId: string, payload: Record<string, unknown>) => {
    const response = await app.inject({ method: 'PUT', payload, url: `/api/triggers/${triggerId}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: { config: Record<string, unknown>; name: string | null } }).data
  }

  await t.test('a created trigger names its creator, and a client cannot name anybody', async () => {
    const created = await create({
      config: { createdByUserId: colleague!.id, launchOrigin: originOf(colleague!.id) },
      type: 'webhook',
    })
    assert.deepEqual(await identityOf(created.id), {
      authorUserId: creator!.id,
      createdByUserId: creator!.id,
      launchOrigin: originOf(creator!.id),
    })
    // Nothing about a trigger's provenance leaves the server.
    for (const key of ['authorUserId', 'createdByUserId', 'launchOrigin']) {
      assert.equal(key in created.config, false, key)
    }
  })

  await t.test('saving a trigger that names nobody gives it its saver, once', async () => {
    // As every workflow trigger written before capture is: an author, no identity.
    const legacy = await prisma.agentTrigger.create({
      data: {
        config: { authorUserId: creator!.id, interval_minutes: 30 },
        nextRunAt: new Date(Date.now() + 30 * 60_000),
        type: 'interval',
        workflowInstallationId: installation.id,
      },
    })

    session = sessionOf(colleague!.id)
    const saved = await save(legacy.id, { name: 'Every half hour' })
    assert.equal(saved.name, 'Every half hour')
    assert.equal('launchOrigin' in saved.config, false)
    assert.deepEqual(await identityOf(legacy.id), {
      authorUserId: creator!.id,
      createdByUserId: colleague!.id,
      launchOrigin: originOf(colleague!.id),
    })

    // Who a trigger signs as never changes as a side effect of a later edit.
    session = sessionOf(creator!.id)
    await save(legacy.id, { config: { interval_minutes: 45 } })
    const after = await identityOf(legacy.id)
    assert.equal(after.createdByUserId, colleague!.id)
    assert.deepEqual(after.launchOrigin, originOf(colleague!.id))
  })

  await t.test('a saver who is not in the team leaves the trigger naming nobody', async () => {
    session = sessionOf(outsider!.id)
    const created = await create({ config: { interval_minutes: 15 }, type: 'interval' })
    assert.deepEqual(await identityOf(created.id), {
      authorUserId: outsider!.id,
      createdByUserId: undefined,
      launchOrigin: undefined,
    })
  })
})
