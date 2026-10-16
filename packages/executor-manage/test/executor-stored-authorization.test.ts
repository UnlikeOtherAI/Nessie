import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { pollExecutorCommandInTransaction } from '../src/executor-commands.js'
import { resolveExecutorActorEntitlements, prepareStoredExecutorAuthorizationRead } from '../src/executor-access.js'

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyB64 = Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs1' })).toString('base64')

test('stored background authorization consumes one bound subject and epoch, then rejects revocation or epoch change', async () => {
  const environment = { ...process.env }
  process.env.UOA_DOMAIN = 'nessie.example.test'
  process.env.UOA_CONFIG_URL = 'https://nessie.example.test/config'
  process.env.UOA_CONFIG_JWT_KID = 'executor-test'
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = privateKeyB64
  process.env.UOA_CLIENT_SECRET = 'test-only'
  process.env.UOA_BASE_URL = 'https://example.com'

  let link = {
    activeOrgId: 'uoa-org', activeTeamId: 'uoa-team', status: 'linked',
    uoaSub: 'uoa-subject', uoaTokenVersion: 7,
  }
  let fetches = 0
  const requestDeps: ResolveLiveEntitlementsDeps = {
    fetchImpl: async () => {
      fetches += 1
      return new Response(JSON.stringify({ org: {
        org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team'], team_roles: {},
      } }), { status: 200 })
    },
    resolveHost: async () => ['93.184.216.34'],
  }

  const fakePrisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({ ...link }) },
    team: { findMany: async () => [{ id: 'local-team' }] },
  } as unknown as PrismaClient
  const subject = { organizationId: 'local-org', userId: 'person' }

  try {
    const receipt = await prepareStoredExecutorAuthorizationRead(fakePrisma, subject, requestDeps)
    assert.ok(receipt)
    assert.deepEqual(await resolveExecutorActorEntitlements(fakePrisma, subject, receipt), {
      kind: 'uoa', organizationId: 'local-org', organizationRole: 'member',
      teamIds: ['local-team'], teamRoles: {}, userId: 'person',
    })
    assert.equal(fetches, 1, 'consumption uses the prepared response without another HTTP request')

    const revokedReceipt = await prepareStoredExecutorAuthorizationRead(fakePrisma, subject, requestDeps)
    link = { ...link, status: 'revoked' }
    assert.deepEqual(await resolveExecutorActorEntitlements(fakePrisma, subject, revokedReceipt), { kind: 'denied' })

    link = { ...link, status: 'linked', uoaTokenVersion: 7 }
    const oldEpochReceipt = await prepareStoredExecutorAuthorizationRead(fakePrisma, subject, requestDeps)
    link = { ...link, uoaTokenVersion: 8 }
    assert.deepEqual(await resolveExecutorActorEntitlements(fakePrisma, subject, oldEpochReceipt), { kind: 'denied' })
    assert.equal(fetches, 3, 'each prepare fetches current UOA authority; mismatched receipts cannot renew')
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key]
    Object.assign(process.env, environment)
  }
})

test('a poll prepared for command A never settles or delivers a later command B', async () => {
  let settlements = 0
  const tx = {
    executorCommand: {
      findFirst: async () => ({
        id: 'command-b', bindingId: 'binding-b', deliveryPayloadCiphertext: 'ciphertext',
        payloadExpiresAt: new Date(Date.now() + 60_000), cancelRequestedAt: null,
        binding: { candidateHandleDigest: 'candidate-b' },
      }),
      updateMany: async () => { settlements += 1 },
    },
  } as unknown as Prisma.TransactionClient
  const result = await pollExecutorCommandInTransaction(tx, 'unused', 'executor', {
    authorizationRead: null,
    preparedCommand: {
      actorUserId: 'person-a', bindingId: 'binding-a',
      candidateHandleDigest: 'candidate-a', commandId: 'command-a',
    },
  })
  assert.equal(result, null)
  assert.equal(settlements, 0, 'a stale receipt cannot terminally refuse a different command')
})
