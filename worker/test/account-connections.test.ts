import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { platformConnectionFixture } from '../../packages/browser-cloud/test/platform-connection-fixture.js'
import { PrismaClient } from '@prisma/client'
import { listCloudBrowserConnections } from '@nessie/browser-cloud'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { AGENT_DESIGNER_BLUEPRINT } from '@nessie/team-admin'

import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { runAccountConnectionsListTool } from '../src/run/pa-tools/account-connections.js'
import { authorizeToolCall } from '../src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { prepareLocalFixtureActor } from '../src/run/local-human-authority.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('account discovery belongs to the PA and interactive Designer, never ordinary agents or unattended runs', () => {
  const id = 'account_connections_list'
  const enabled = new Set([id])
  assert.ok(AGENT_DESIGNER_BLUEPRINT.identityToolIds.includes(id))
  const gate = (kind: 'personal_assistant' | 'shared', liveRequester: boolean, delegated = false) =>
    authorizeToolCall(id, enabled, BUILTIN_TOOL_DEFINITIONS, null, null, kind, {
      identityToolIds: delegated ? enabled : new Set(), liveRequester,
    })
  assert.equal(gate('personal_assistant', true).allowed, true)
  assert.equal(gate('shared', true, true).allowed, true)
  assert.equal(gate('shared', true).allowed, false)
  assert.equal(gate('personal_assistant', false).allowed, false)
  assert.equal(gate('shared', false, true).allowed, false)
})

dbTest('platform browser availability and personal Kimi plans respect membership and credential privacy', async () => {
  const database = new PrismaClient()
  const organizations = [randomUUID(), randomUUID()]
  const users = [randomUUID(), randomUUID()]
  const teams = [randomUUID(), randomUUID(), randomUUID()]
  const prisma = platformConnectionFixture(database, { organizationId: organizations[0]!, teamId: teams[0]! })
  const secretRefs: string[] = []
  const context = {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: users[0]!, actorType: 'user', roles: ['owner'] },
      // The person stands in the first team: only its team account is listed.
      tenant: { organizationId: organizations[0]!, teamId: teams[0]! },
    },
    channel: { id: randomUUID(), organizationId: organizations[0]!, teamId: randomUUID() },
    consumedSources: createConsumedSourceSink(),
    prisma, run: { interactive: true },
  } as unknown as BuiltinToolRuntimeContext
  try {
    await prisma.organization.createMany({ data: organizations.map((id) => ({ id, name: 'Connection test' })) })
    await prisma.user.createMany({ data: users.map((id) => ({
      id, email: `${id}@example.test`, displayName: 'Connection test',
    })) })
    await prisma.organizationMember.createMany({ data: organizations.flatMap((organizationId) =>
      users.map((userId) => ({ organizationId, userId, role: 'member' as const }))) })
    for (const [index, id] of teams.entries()) {
      const project = await prisma.project.create({ data: {
        name: 'Browser team', organizationId: organizations[index === 2 ? 1 : 0]!,
      } })
      await prisma.team.create({ data: { id, name: `Browser team ${index}`, projectId: project.id } })
    }
    await prisma.teamMember.create({ data: { teamId: teams[0]!, userId: users[0]! } })
    context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)
    const addConnection = async (scope: 'team' | 'user' | 'organization', index: number, otherUser = false) => {
      const ref = `secret_browserbase_${randomUUID()}`
      secretRefs.push(ref)
      await prisma.mcpOAuthSecret.create({ data: { ref, authTag: 'tag', iv: 'iv', ciphertext: 'SECRET-CANARY' } })
      return prisma.cloudBrowserConnection.create({ data: {
        organizationId: organizations[index === 2 ? 1 : 0]!,
        scope, apiKeyRef: ref, createdByUserId: users[0]!,
        ...(scope === 'team' ? { teamId: teams[index]! } : {}),
        ...(scope === 'user' ? { userId: users[otherUser ? 1 : 0]! } : {}),
      } })
    }
    const ownTeam = await addConnection('team', 0)
    const otherTeam = await addConnection('team', 1)
    const foreign = await addConnection('team', 2)
    const org = await addConnection('organization', 0)
    const own = await addConnection('user', 0)
    const other = await addConnection('user', 0, true)
    const plan = await prisma.modelSubscription.create({ data: {
      organizationId: organizations[0]!, userId: users[0]!, provider: 'kimi',
      accountLabel: 'PRIVATE-LABEL-CANARY', providerAccountId: randomUUID(),
    } })
    await prisma.modelSubscription.create({ data: {
      organizationId: organizations[0]!, userId: users[1]!, provider: 'glm', providerAccountId: randomUUID(),
    } })
    const list = () => listCloudBrowserConnections(prisma, { organizationId: organizations[0]!, teamId: teams[0]!, userId: users[0]! })
    const rows = await list()
    assert.deepEqual(new Set(rows.map((row) => row.id)), new Set([ownTeam.id]))
    assert.equal(rows[0]?.scope, 'platform')
    assert.ok(!rows.some(row => [org.id, own.id, otherTeam.id, foreign.id, other.id].includes(row.id)))
    assert.doesNotMatch(JSON.stringify(rows), /apiKeyRef|SECRET-CANARY/)
    const output = (await runAccountConnectionsListTool(context)).outputPreview
    assert.match(output, /centrally managed cloud browser service is connected/)
    assert.match(output, /Kimi for Coding: status=active/)
    assert.match(output, /provider=subscription\/kimi; models=/)
    assert.match(output, /discovery=Models could not be checked/)
    assert.doesNotMatch(output, /k3 \(unverified\)/)
    assert.doesNotMatch(output, /context=1048576/)
    assert.doesNotMatch(output, /health=unknown|Browserbase setup or repair|Model plan setup or repair/)
    assert.doesNotMatch(output, /\/settings\/account\?|\/settings\/organization|\/settings\/connections/)
    assert.doesNotMatch(output, /PRIVATE-LABEL-CANARY|SECRET-CANARY|GLM/)
    assert.deepEqual(context.consumedSources?.list(), [{ scopeType: 'user', scopeId: users[0] }])

    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: organizations[0]!, userId: users[0]! } },
      data: { role: 'owner' },
    })
    const ownerRows = await list()
    assert.deepEqual(ownerRows.map(row => row.id), [ownTeam.id])
    assert.ok(!ownerRows.some((row) => row.id === other.id || row.id === foreign.id))
    await prisma.modelSubscription.update({ where: { id: plan.id }, data: { status: 'needs_reauthorization' } })
    const unhealthy = (await runAccountConnectionsListTool(context)).outputPreview
    assert.match(unhealthy, /Kimi for Coding: status=needs_reauthorization/)

    await prisma.cloudBrowserConnection.updateMany({
      where: { organizationId: organizations[0]!, status: 'active' },
      data: { status: 'needs_attention', healthReason: 'auth_failed' },
    })
    const repair = (await runAccountConnectionsListTool(context)).outputPreview
    assert.match(repair, /needs an instance superuser to repair it/)
    assert.match(repair, /\/admin\/advanced\/browsers/)
    assert.doesNotMatch(repair, /auth_failed|apiKeyRef|SECRET-CANARY/)
    assert.match(repair, /\/settings\/accounts\?tab=ai/)

    let unrelatedReads = 0
    const browserOnly = await runAccountConnectionsListTool({
      ...context,
      prisma: prisma.$extends({ query: { modelSubscription: {
        findMany: async () => { unrelatedReads += 1; throw new Error('unrequested family was read') },
      } } }) as unknown as PrismaClient,
    }, { area: 'browser' })
    assert.match(browserOnly.outputPreview, /cloud browser service/)
    assert.doesNotMatch(browserOnly.outputPreview, /model subscription|model plan|Kimi|unrequested family/)
    const plansOnly = await runAccountConnectionsListTool({
      ...context,
      prisma: prisma.$extends({ query: { cloudBrowserConnection: {
        findMany: async () => { unrelatedReads += 1; throw new Error('unrequested family was read') },
      } } }) as unknown as PrismaClient,
    }, { area: 'model_plans' })
    assert.match(plansOnly.outputPreview, /Kimi/)
    assert.doesNotMatch(plansOnly.outputPreview, /Browserbase connections|unrequested family/)
    assert.equal(unrelatedReads, 0, 'unrequested account families are never queried')
    await assert.rejects(runAccountConnectionsListTool(context, { area: 'invented' }))

    // A UOA-bound organisation cannot reuse a local admission receipt.
    await prisma.organization.update({ where: { id: organizations[0]! }, data: { externalOrgId: randomUUID() } })
    await assert.rejects(runAccountConnectionsListTool(context), /original author to sign in/)
    await prisma.organization.update({ where: { id: organizations[0]! }, data: { externalOrgId: null } })

    const brokenPlans = prisma.$extends({ query: { modelSubscription: {
      findMany: async () => { throw new Error('provider read canary') },
    } } })
    const partial = await runAccountConnectionsListTool({
      ...context, prisma: brokenPlans as unknown as PrismaClient,
    })
    assert.match(partial.outputPreview, /Personal model subscriptions could not be read/)
    assert.doesNotMatch(partial.outputPreview, /No personal model subscription|provider read canary/)

    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: organizations[0]!, userId: users[0]! } },
      data: { deactivatedAt: new Date() },
    })
    await assert.rejects(runAccountConnectionsListTool(context), /access.*not active/)
    const unattended = { ...context, run: { ...context.run, interactive: false } }
    await assert.rejects(runAccountConnectionsListTool(unattended), /live turn/)
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.mcpOAuthSecret.deleteMany({ where: { ref: { in: secretRefs } } })
    await prisma.$disconnect()
  }
})
