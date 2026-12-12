import assert from 'node:assert/strict'
import test from 'node:test'

import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { listOwnedCommsConnections, queueOwnedCommsConnectionSync, selectUserGoogleConnection } from '@nessie/team-admin'

import { persistConnectedAccount } from '../src/routes/comms/persist.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('reconnect preserves a stored refresh token when Google omits one', async () => {
  let credentialUpdate: Record<string, unknown> | undefined
  const healthWrites: unknown[][] = []
  const transaction = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    commsConnection: {
      findUnique: async () => ({ grantedScopes: ['scope-a'], status: 'active' }),
      upsert: async (input: { update: Record<string, unknown> }) => {
        credentialUpdate = input.update
        return { id: 'connection-1' }
      },
    },
    commsSyncJob: {
      findFirst: async () => ({ id: 'existing-job' }),
      create: async () => undefined,
    },
    // Connecting again clears the account's health (recordCommsConnectionHealth).
    $queryRaw: async (query: { values?: unknown[] }) => { healthWrites.push(query.values ?? []); return [] },
  }
  const prisma = {
    $transaction: async (
      callback: (tx: typeof transaction) => Promise<string>,
    ) => callback(transaction),
  } as unknown as PrismaClient

  await persistConnectedAccount(prisma, {
    encryptionSecret: 'encryption-secret',
    organizationId: '00000000-0000-4000-8000-000000000001',
    teamId: '00000000-0000-4000-8000-000000000003',
    userId: '00000000-0000-4000-8000-000000000002',
    provider: 'google',
    connect: {
      externalTenantId: 'person@example.com',
      externalUserId: 'person@example.com',
      grantedScopes: ['scope-a'],
      credential: {
        accessToken: 'new-access-token',
        scopes: ['scope-a'],
      },
    },
  })

  assert.ok(credentialUpdate)
  assert.equal('credentialRefreshTokenCiphertext' in credentialUpdate, false)
  assert.equal(healthWrites.length, 1)
  assert.deepEqual(healthWrites[0]?.slice(0, 2), [null, 'connection-1'])
})

/**
 * A person's provider account belongs to the team it was connected in
 * (docs/standards/team-model.md): the same Google account connected from two
 * teams is two rows, each listed and used only in its own team.
 */
dbTest('the same Google account connected in two teams stays two team rows', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `persist ${randomUUID()}` } })
  const person = await prisma.user.create({
    data: { displayName: 'Person', email: `persist-${randomUUID()}@example.test` },
  })
  try {
    const team = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId: organization.id } })
      return (await prisma.team.create({ data: { name, projectId: project.id } })).id
    }
    const [teamA, teamB, teamC] = [await team('A'), await team('B'), await team('C')]
    const receipt = async (teamId: string) => {
      const token = randomUUID()
      const payload = { teamId }
      await prisma.ephemeralAuthToken.create({ data: {
        kind: 'comms_oauth_state', lookupKey: token, organizationId: organization.id, userId: person.id,
        subjectId: 'google', consumedAt: new Date(), expiresAt: new Date(Date.now() + 60_000), payload,
      } })
      return { token, payload }
    }
    const connect = (teamId: string, discovery?: Awaited<ReturnType<typeof receipt>>) =>
      persistConnectedAccount(prisma, {
        discovery,
        encryptionSecret: 'encryption-secret',
        organizationId: organization.id,
        teamId,
        userId: person.id,
        provider: 'google',
        connect: {
          externalTenantId: 'person@example.com',
          externalUserId: 'person@example.com',
          grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
          credential: { accessToken: 'token', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] },
        },
      })
    const firstReceipt = await receipt(teamA)
    const inA = await connect(teamA, firstReceipt)
    const readReceipt = async (token: string) =>
      (await prisma.ephemeralAuthToken.findUniqueOrThrow({ where: { kind_lookupKey: { kind: 'comms_oauth_state', lookupKey: token } } })).payload
    assert.deepEqual(await readReceipt(firstReceipt.token), { teamId: teamA, createdConnectionId: inA })
    const inB = await connect(teamB)
    const startup = await prisma.commsSyncJob.findMany({ where: { connectionId: { in: [inA, inB] } } })
    assert.equal(startup.length, 2)
    assert.ok(startup.every((job) => job.phase === 'incremental'), 'native consent requests arrival monitoring')
    const sync = await queueOwnedCommsConnectionSync(prisma, { connectionId: inA,
      organizationId: organization.id, teamId: teamA, userId: person.id })
    assert.equal(sync.phase, 'incremental', 'Sync now never turns an uninitialized native account into history')
    const jobs = await prisma.$queryRaw<Array<{ topic: string }>>(Prisma.sql`SELECT topic FROM queue_jobs
      WHERE payload->>'connectionId' = ${inA}`)
    assert.deepEqual(jobs.map((job) => job.topic), ['comms.sync.incremental'])
    assert.notEqual(inA, inB, 'one row per team')
    await prisma.commsSyncJob.update({ where: { id: startup.find((job) => job.connectionId === inA)!.id },
      data: { status: 'completed', cursor: JSON.stringify({ historyId: '123' }) } })
    const reconnectReceipt = await receipt(teamA)
    assert.equal(await connect(teamA, reconnectReceipt), inA, 'reconnecting in a team updates its own row')
    assert.deepEqual(await readReceipt(reconnectReceipt.token), { teamId: teamA })
    assert.equal(await prisma.commsSyncJob.count({ where: { connectionId: inA } }), 1,
      'reconnecting retains the last checkpoint rather than seeding a blank newer job')

    const listed = async (teamId: string) => (await listOwnedCommsConnections(prisma, {
      organizationId: organization.id, teamId, userId: person.id,
    })).map((row) => row.connection.id)
    assert.deepEqual(await listed(teamA), [inA])
    assert.deepEqual(await listed(teamB), [inB])
    assert.deepEqual(await listed(teamC), [])

    const select = (teamId: string) => selectUserGoogleConnection(prisma, {
      organizationId: organization.id,
      requiredScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      teamId,
      userId: person.id,
    })
    assert.equal((await select(teamB)).id, inB, 'a run in Team B uses Team B’s account, never Team A’s')
    await assert.rejects(select(teamC), /CONNECTION_NOT_FOUND|not found/i, 'Team C has none')
  } finally {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'connectionId' IN
      (SELECT id::text FROM comms_connections WHERE organization_id = ${organization.id}::uuid)`)
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: person.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})

/**
 * Gmail a person connects is a private mailbox like any other: its owner's
 * assistant starts allowed, wherever the sign-in began, and the owner's later
 * choice survives a reconnect (docs/standards/connected-mailboxes.md).
 */
dbTest('a Google sign-in that makes Gmail usable allows its owner’s assistant once', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `persist ${randomUUID()}` } })
  const person = await prisma.user.create({
    data: { displayName: 'Person', email: `persist-${randomUUID()}@example.test` },
  })
  try {
    const project = await prisma.project.create({ data: { name: 'Mail', organizationId: organization.id } })
    const teamId = (await prisma.team.create({ data: { name: 'Mail', projectId: project.id } })).id
    const assistant = await prisma.agent.create({ data: {
      agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user', name: 'Personal Assistant',
      organizationId: organization.id, systemManaged: true, surfacePolicy: 'dm_only', visibility: 'team',
    } })
    await prisma.agent.create({ data: { name: 'Shared helper', organizationId: organization.id, teamId } })
    const gmail = 'https://www.googleapis.com/auth/gmail.readonly'
    const calendar = 'https://www.googleapis.com/auth/calendar.readonly'
    const connect = (scopes: string[]) => persistConnectedAccount(prisma, {
      encryptionSecret: 'encryption-secret', organizationId: organization.id, teamId, userId: person.id,
      provider: 'google',
      connect: { externalTenantId: 'person@example.com', externalUserId: 'person@example.com',
        grantedScopes: scopes, credential: { accessToken: 'token', scopes } },
    })
    const allowed = async (connectionId: string) => (await prisma.operationReceipt.findMany({
      where: { scopeKind: 'gmail_mailbox_agent_access', scopeId: connectionId },
      select: { operationKey: true, inputHash: true },
    })).map((row) => ({ agentId: row.operationKey, ownerUserId: row.inputHash }))
    const id = await connect([calendar])
    assert.deepEqual(await allowed(id), [], 'a calendar-only sign-in is not a mailbox')
    assert.equal(await connect([calendar, gmail]), id)
    assert.deepEqual(await allowed(id), [{ agentId: assistant.id, ownerUserId: person.id }],
      'adding mail allows the assistant and no other agent')

    await prisma.operationReceipt.deleteMany({
      where: { scopeKind: 'gmail_mailbox_agent_access', scopeId: id },
    })
    assert.equal(await connect([calendar, gmail]), id)
    assert.deepEqual(await allowed(id), [], 'signing in again keeps the owner’s decision to switch it off')

    // What Disconnect leaves: the row, marked, with no credential and no grants.
    await prisma.commsConnection.update({ where: { id }, data: { status: 'disconnected' } })
    assert.equal(await connect([calendar, gmail]), id)
    assert.deepEqual(await allowed(id), [{ agentId: assistant.id, ownerUserId: person.id }],
      'connecting again after a disconnect is a new connection')

    // A switch-off on record outlives a Disconnect: it is still this person's account and their choice.
    await prisma.operationReceipt.deleteMany({
      where: { scopeKind: 'gmail_mailbox_agent_access', scopeId: id },
    })
    await prisma.auditLog.create({ data: {
      action: 'mailbox.access.revoked', actorId: person.id, actorType: 'user', metadata: { agentId: assistant.id },
      organizationId: organization.id, outcome: 'success', requestId: 'comms-persist-test', resourceId: id,
      resourceType: 'comms_connection',
    } })
    await prisma.commsConnection.update({ where: { id }, data: { status: 'disconnected' } })
    assert.equal(await connect([calendar, gmail]), id)
    assert.deepEqual(await allowed(id), [], 'an owner who switched their assistant off is not switched back on')
  } finally {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'connectionId' IN
      (SELECT id::text FROM comms_connections WHERE organization_id = ${organization.id}::uuid)`)
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: person.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
