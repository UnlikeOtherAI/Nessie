import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { AgentManagementError, AGENT_MANAGEMENT_ERROR_CODES, createAgentRecord,
  consumeAgentOwnerTransactionAdmission, prepareAgentOwnerAdmission, updateAgentRecord } from '../src/index.js'
import type { AgentOwnerTransactionAdmission } from '../src/index.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()

const uoaSettings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_JWT_KID: 'agent-owner-authority-test',
  UOA_CLIENT_SECRET: 'test-only-secret',
}

type Fixture = {
  actorId: string
  agentId: string
  identity: UoaSessionIdentity
  organizationId: string
  ownerAId: string
  ownerBId: string
  projectId: string
  teamId: string
}

const configureUoa = (): (() => void) => {
  const previous = Object.fromEntries(Object.keys(uoaSettings).map((key) => [key, process.env[key]]))
  Object.assign(process.env, uoaSettings)
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const createFixture = async (prisma: PrismaClient): Promise<Fixture> => {
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const actorId = randomUUID()
  const ownerAId = randomUUID()
  const ownerBId = randomUUID()
  const actorSubject = `agent-actor-${suffix}`
  const ownerASubject = `agent-owner-a-${suffix}`
  const ownerBSubject = `agent-owner-b-${suffix}`
  const externalOrgId = `org-${suffix}`
  const externalTeamId = `team-${suffix}`

  await prisma.$transaction(async (tx) => {
    await tx.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await tx.user.createMany({ data: [
      { id: actorId, uoaSub: actorSubject },
      { id: ownerAId, uoaSub: ownerASubject },
      { id: ownerBId, uoaSub: ownerBSubject },
    ] })
    await tx.organizationPrincipal.createMany({ data: [
      { organizationId, userId: actorId, uoaSub: actorSubject },
      { organizationId, userId: ownerAId, uoaSub: ownerASubject },
      { organizationId, userId: ownerBId, uoaSub: ownerBSubject },
    ] })
    await tx.project.create({ data: { id: projectId, name: null, organizationId } })
    await tx.team.create({ data: { id: teamId, name: null, projectId, externalOrgId, externalTeamId } })
    await tx.project.update({ where: { id: projectId }, data: { teamId } })
    await tx.productAccountLink.create({ data: {
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      organizationId,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: actorSubject,
      uoaTokenVersion: 7,
      userId: actorId,
    } })
  })

  return {
    actorId, agentId: randomUUID(), identity: {
      organizationId: externalOrgId, subject: actorSubject, teamId: externalTeamId, tokenVersion: 7,
    }, organizationId, ownerAId, ownerBId, projectId, teamId,
  }
}

const cleanupFixture = async (prisma: PrismaClient, fixture: Fixture): Promise<void> => {
  await prisma.agent.deleteMany({ where: { id: fixture.agentId } })
  // The organization owns this entire fixture; cascading it removes the bound
  // team and anchor together without attempting a forbidden anchor detach.
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.actorId, fixture.ownerAId, fixture.ownerBId] } } })
}

databaseTest('bound agent ownership uses a live exact-team roster without membership or profile copies', async () => {
  const restoreEnvironment = configureUoa()
  const prisma = new PrismaClient()
  let fixture: Fixture | undefined
  const liveSubjects = new Set<string>()
  let unavailable = false
  let moveOwnerDuringRosterRead = false
  const rosterDeps: UoaRosterDeps = {
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (resource) => {
      const path = new URL(String(resource)).pathname
      if (unavailable) return new Response('{}', { status: 503 })
      if (path.endsWith('/org/me')) {
        return new Response(JSON.stringify({ org: {
          org_id: fixture?.identity.organizationId,
          org_role: 'owner',
          teams: [fixture?.identity.teamId],
          team_roles: { [fixture?.identity.teamId ?? '']: 'admin' },
        } }), { status: 200 })
      }
      if (path.endsWith('/members')) {
        if (moveOwnerDuringRosterRead && fixture) {
          moveOwnerDuringRosterRead = false
          await prisma.agent.update({ where: { id: fixture.agentId }, data: { ownerUserId: fixture.ownerBId } })
        }
        return new Response(JSON.stringify({ data: [...liveSubjects].map((subject) => ({
          subject,
          status: 'ACTIVE',
          role: 'member',
          orgRole: subject === fixture?.identity.subject ? 'owner' : 'member',
          identity: { displayName: `Live ${subject}` },
        })), meta: { hasMore: false } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    },
  }

  try {
    fixture = await createFixture(prisma)
    liveSubjects.add(fixture.identity.subject)
    liveSubjects.add(`agent-owner-a-${fixture.identity.subject.slice('agent-actor-'.length)}`)
    liveSubjects.add(`agent-owner-b-${fixture.identity.subject.slice('agent-actor-'.length)}`)

    const actor = { userId: fixture.actorId, uoaIdentity: fixture.identity }
    const created = await createAgentRecord(prisma, {
      id: fixture.agentId,
      name: `Bound owner ${fixture.agentId}`,
      organizationId: fixture.organizationId,
      teamId: fixture.teamId,
      ownerUserId: fixture.ownerAId,
      ownerActor: actor,
      role: 'assistant',
    }, rosterDeps)
    assert.equal(created.owner?.userId, fixture.ownerAId)
    assert.equal(created.owner?.displayName?.startsWith('Live agent-owner-a-'), true)

    const [profiles, localMemberships] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: [fixture.actorId, fixture.ownerAId, fixture.ownerBId] } },
        select: { displayName: true, email: true, avatarUrl: true, passwordHash: true } }),
      prisma.organizationMember.count({ where: { organizationId: fixture.organizationId } }),
    ])
    assert.deepEqual(profiles, Array.from({ length: 3 }, () => ({
      displayName: null, email: null, avatarUrl: null, passwordHash: null,
    })))
    assert.equal(localMemberships, 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: fixture.teamId } }), 0)

    liveSubjects.add(`agent-owner-b-${fixture.identity.subject.slice('agent-actor-'.length)}`)
    const transferred = await updateAgentRecord(prisma, fixture.agentId, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.actorId,
      uoaIdentity: fixture.identity,
    }, { organizationId: fixture.organizationId, ownerUserId: fixture.ownerBId }, undefined, rosterDeps)
    assert.equal(transferred?.ownerUserId, fixture.ownerBId)
    assert.equal(transferred?.owner?.displayName?.startsWith('Live agent-owner-b-'), true)

    liveSubjects.delete(ownerBSubject(fixture))
    await assert.rejects(createAgentRecord(prisma, {
      name: `Denied owner ${fixture.agentId}`,
      organizationId: fixture.organizationId,
      teamId: fixture.teamId,
      ownerUserId: fixture.ownerBId,
      ownerActor: actor,
      role: 'assistant',
    }, rosterDeps), (error: unknown) => error instanceof AgentManagementError
      && error.code === AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER)
    assert.equal(await prisma.agent.count({ where: {
      organizationId: fixture.organizationId, name: `Denied owner ${fixture.agentId}`,
    } }), 0)

    const currentOwner = await updateAgentRecord(prisma, fixture.agentId, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.actorId,
      uoaIdentity: fixture.identity,
    }, { organizationId: fixture.organizationId, name: 'Owner removed upstream' }, undefined, rosterDeps)
    assert.equal(currentOwner?.ownerUserId, fixture.ownerBId)
    assert.deepEqual(currentOwner?.owner, { userId: fixture.ownerBId, ownerState: 'unknown' })

    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: fixture.organizationId, userId: fixture.actorId, productSlug: 'nessie',
    } }, data: { status: 'revoked' } })
    await assert.rejects(updateAgentRecord(prisma, fixture.agentId, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.actorId,
      uoaIdentity: fixture.identity,
    }, { organizationId: fixture.organizationId, name: 'Revoked actor write' }, undefined, rosterDeps))
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: fixture.agentId } })).name,
      'Owner removed upstream')
    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: fixture.organizationId, userId: fixture.actorId, productSlug: 'nessie',
    } }, data: { status: 'linked' } })

    unavailable = true
    const beforeOutage = await prisma.agent.count({ where: { organizationId: fixture.organizationId } })
    await assert.rejects(createAgentRecord(prisma, {
      name: `Unavailable owner ${fixture.agentId}`,
      organizationId: fixture.organizationId,
      teamId: fixture.teamId,
      ownerUserId: fixture.ownerAId,
      ownerActor: actor,
      role: 'assistant',
    }, rosterDeps))
    assert.equal(await prisma.agent.count({ where: { organizationId: fixture.organizationId } }), beforeOutage)

    unavailable = false
    await prisma.agent.update({ where: { id: fixture.agentId }, data: { ownerUserId: fixture.ownerAId } })
    liveSubjects.add(`agent-owner-a-${fixture.identity.subject.slice('agent-actor-'.length)}`)
    moveOwnerDuringRosterRead = true
    const raced = await updateAgentRecord(prisma, fixture.agentId, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.actorId,
      uoaIdentity: fixture.identity,
    }, { organizationId: fixture.organizationId, name: 'Concurrent ownership change' }, undefined, rosterDeps)
    assert.equal(raced?.ownerUserId, fixture.ownerBId)
    assert.deepEqual(raced?.owner, { userId: fixture.ownerBId, ownerState: 'unknown' })
  } finally {
    try {
      if (fixture) await cleanupFixture(prisma, fixture)
    } finally {
      await prisma.$disconnect()
      restoreEnvironment()
    }
  }
})

const ownerASubject = (fixture: Fixture): string =>
  `agent-owner-a-${fixture.identity.subject.slice('agent-actor-'.length)}`

const ownerBSubject = (fixture: Fixture): string =>
  `agent-owner-b-${fixture.identity.subject.slice('agent-actor-'.length)}`

databaseTest('one owner receipt authorizes a multi-agent transaction only for its actor and requester', async () => {
  const restoreEnvironment = configureUoa()
  const prisma = new PrismaClient()
  let fixture: Fixture | undefined
  const liveSubjects = new Set<string>()
  let unavailable = false
  const rosterDeps: UoaRosterDeps = {
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (resource) => {
      const path = new URL(String(resource)).pathname
      if (unavailable) return new Response('{}', { status: 503 })
      if (path.endsWith('/org/me')) {
        return new Response(JSON.stringify({ org: {
          org_id: fixture?.identity.organizationId,
          org_role: 'owner',
          teams: [fixture?.identity.teamId],
          team_roles: { [fixture?.identity.teamId ?? '']: 'admin' },
        } }), { status: 200 })
      }
      if (path.endsWith('/members')) {
        return new Response(JSON.stringify({ data: [...liveSubjects].map((subject) => ({
          subject, status: 'ACTIVE', role: 'member',
          orgRole: subject === fixture?.identity.subject ? 'owner' : 'member',
          identity: { displayName: `Live ${subject}` },
        })), meta: { hasMore: false } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    },
  }

  try {
    fixture = await createFixture(prisma)
    liveSubjects.add(fixture.identity.subject)
    liveSubjects.add(ownerASubject(fixture))
    liveSubjects.add(ownerBSubject(fixture))
    const actor = { userId: fixture.actorId, uoaIdentity: fixture.identity }
    const preparedRoster = await prepareAgentOwnerAdmission(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, actor,
    }, rosterDeps)
    let transactionAdmission: AgentOwnerTransactionAdmission | null = null
    await prisma.$transaction(async (tx) => {
      transactionAdmission = await consumeAgentOwnerTransactionAdmission(tx, {
        organizationId: fixture!.organizationId,
        teamId: fixture!.teamId,
        actor,
        ownerUserIds: [fixture!.ownerAId],
        agentCreationCount: 2,
        preparedRoster,
      }, rosterDeps)
      assert(transactionAdmission)
      for (const name of ['First approved specialist', 'Second approved specialist']) {
        await createAgentRecord(tx, {
          id: randomUUID(), name, organizationId: fixture!.organizationId,
          teamId: fixture!.teamId, ownerUserId: fixture!.ownerAId, ownerActor: actor,
          ownerTransactionAdmission: transactionAdmission, role: 'assistant',
        }, rosterDeps)
      }
    })
    assert.equal(await prisma.agent.count({ where: { organizationId: fixture.organizationId,
      name: { in: ['First approved specialist', 'Second approved specialist'] } } }), 2)

    await assert.rejects(prisma.$transaction((tx) => createAgentRecord(tx, {
      id: randomUUID(), name: 'Cross-transaction owner', organizationId: fixture!.organizationId,
      teamId: fixture!.teamId, ownerUserId: fixture!.ownerAId, ownerActor: actor,
      ownerTransactionAdmission: transactionAdmission, role: 'assistant',
    }, rosterDeps)), /does not match this transaction/)
    assert.equal(await prisma.agent.count({ where: {
      organizationId: fixture.organizationId, name: 'Cross-transaction owner',
    } }), 0)

    unavailable = true
    await assert.rejects(prepareAgentOwnerAdmission(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, actor,
    }, rosterDeps))
    unavailable = false
    liveSubjects.delete(ownerASubject(fixture))
    const requesterMissingRoster = await prepareAgentOwnerAdmission(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, actor,
    }, rosterDeps)
    await assert.rejects(prisma.$transaction(async (tx) => {
      const missingOwnerAdmission = await consumeAgentOwnerTransactionAdmission(tx, {
        organizationId: fixture!.organizationId,
        teamId: fixture!.teamId,
        actor,
        ownerUserIds: [fixture!.ownerAId],
        agentCreationCount: 2,
        preparedRoster: requesterMissingRoster,
      }, rosterDeps)
      await createAgentRecord(tx, {
        id: randomUUID(), name: 'Must not publish partial setup', organizationId: fixture!.organizationId,
        teamId: fixture!.teamId, ownerUserId: fixture!.ownerAId, ownerActor: actor,
        ownerTransactionAdmission: missingOwnerAdmission, role: 'assistant',
      }, rosterDeps)
    }))
    assert.equal(await prisma.agent.count({ where: {
      organizationId: fixture.organizationId, name: 'Must not publish partial setup',
    } }), 0)
    liveSubjects.add(ownerASubject(fixture))

    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: fixture.organizationId, userId: fixture.actorId, productSlug: 'nessie',
    } }, data: { status: 'revoked' } })
    await assert.rejects(prepareAgentOwnerAdmission(prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, actor,
    }, rosterDeps))
    assert.equal(await prisma.agent.count({ where: { organizationId: fixture.organizationId, name: { in: [
      'First approved specialist', 'Second approved specialist', 'Cross-transaction owner',
    ] } } }), 2)
  } finally {
    try {
      if (fixture) await cleanupFixture(prisma, fixture)
    } finally {
      await prisma.$disconnect()
      restoreEnvironment()
    }
  }
})
