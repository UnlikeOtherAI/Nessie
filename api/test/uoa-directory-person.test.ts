import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { UoaRosterIdentityError, UoaRosterRejectedError, UoaRosterUnavailableError,
  type UoaRosterDeps } from '@nessie/team-admin'
import { readUoaDirectoryPerson } from '../src/services/uoa-directory-person.js'

const subject = 'subject/encoded:person'
const userId = '22222222-2222-4222-8222-222222222222'
const channelId = '33333333-3333-4333-8333-333333333333'
const hiddenChannelId = '44444444-4444-4444-8444-444444444444'
const identity = { organizationId: 'org-upstream', teamId: 'team-upstream', subject: 'viewer', tokenVersion: 3,
  assuranceCredentialId: '00000000-0000-4000-8000-000000000001' }
const input = { organizationId: 'org-local', teamId: 'team-local', viewerUserId: 'viewer-local',
  identity, subject, isAdmin: false }
const now = new Date(0)
const member = { subject, displayName: 'Current name', email: 'current@example.test',
  orgRole: 'member', status: 'ACTIVE' }
const fixture = () => {
  let writes = 0
  const prisma = {
    team: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: input.teamId, project: { organizationId: input.organizationId } },
        select: { externalOrgId: true, externalTeamId: true } })
      return { externalOrgId: identity.organizationId, externalTeamId: identity.teamId }
    } },
    user: {
      // The reader is an ordinary member, not a guest of the team.
      findFirst: async () => null,
      upsert: async (query: unknown) => {
        writes += 1
        assert.deepEqual(query, { where: { uoaSub: subject }, update: { uoaSub: subject },
          create: { uoaSub: subject, email: null, displayName: null }, select: { id: true, uoaSub: true } })
        return { id: userId, uoaSub: subject }
      },
      findMany: async (query: { select: Record<string, unknown>; where: unknown }) => {
        assert.deepEqual(query.where, { uoaSub: { in: [subject] } })
        for (const field of ['email', 'displayName', 'avatarUrl', 'organizationMembers', 'teamMembers']) {
          assert.equal(query.select[field], undefined)
        }
        return [{ id: userId, uoaSub: subject, createdAt: now, updatedAt: now,
          statuses: [], channelMembers: [{ channelId }, { channelId: hiddenChannelId }] }]
      },
    },
    channelMember: { findMany: async (query: unknown) => {
      assert.deepEqual(query, { where: { userId, channel: { organizationId: input.organizationId,
        teamId: input.teamId, members: { some: { userId: input.viewerUserId } } } }, select: { channelId: true } })
      return [{ channelId }]
    } },
  }
  return { prisma: prisma as never, writes: () => writes }
}
const withSettings = async (run: () => Promise<void>) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const settings = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'nessie.example.test',
    UOA_CLIENT_SECRET: 'fixture-client-secret', UOA_CONFIG_JWT_KID: 'fixture-key',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.example.test/uoa/config.jwt',
    UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json', UOA_REDIRECT_URL: 'https://nessie.example.test/login' }
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  try { await run() } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}
const transport = (respond: () => Response): UoaRosterDeps => ({
  assuranceResolver: async scope => {
    assert.equal(scope.subject, identity.subject)
    assert.equal(scope.assuranceCredentialId, identity.assuranceCredentialId)
    return 'confidential-original-proof'
  },
  resolveHost: async () => ['93.184.216.34'],
  fetchImpl: async (url, init) => {
    assert.equal(url.pathname, '/org/organisations/org-upstream/teams/team-upstream/members')
    assert.equal(url.searchParams.get('subject_ids'), subject)
    assert.equal(url.searchParams.get('status'), 'ACTIVE')
    const token = new Headers(init.headers).get('X-UOA-Subject-Assertion')
    assert.ok(token)
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())
    assert.equal(claims.assurance_ref, 'confidential-original-proof')
    assert.equal(claims.sub, identity.subject)
    assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
    return respond()
  },
})
const page = (data: unknown[], hasMore = false) => Response.json({ data, meta: { hasMore } })

test('an exact current person uses original proof and creates only a subject reference', async () => {
  await withSettings(async () => {
    const state = fixture()
    const record = await readUoaDirectoryPerson(state.prisma, input, transport(() => page([member])))
    assert.equal(state.writes(), 1)
    assert.equal(record?.id, userId)
    assert.equal(record?.uoaSub, subject)
    assert.equal(record?.displayName, member.displayName)
    assert.equal(record?.email, member.email)
    assert.deepEqual(record?.channelIds, [channelId])
  })
})

test('absent or removed people return a tombstone without creating a reference', async () => {
  await withSettings(async () => {
    for (const data of [[], [{ ...member, status: 'REMOVED' }], [{ ...member, orgRole: null }]]) {
      const state = fixture()
      assert.equal(await readUoaDirectoryPerson(state.prisma, input, transport(() => page(data))), null)
      assert.equal(state.writes(), 0)
    }
  })
})

test('foreign, duplicate and paginated exact-person responses are outages, never tombstones', async () => {
  await withSettings(async () => {
    for (const response of [() => page([{ ...member, subject: 'foreign' }]),
      () => page([member, member]), () => page([member], true)]) {
      const state = fixture()
      await assert.rejects(readUoaDirectoryPerson(state.prisma, input, transport(response)), UoaRosterUnavailableError)
      assert.equal(state.writes(), 0)
    }
  })
})

test('foreign-team proof fails before HTTP; refusal and transport outage remain distinct from removal', async () => {
  const state = fixture()
  await assert.rejects(readUoaDirectoryPerson(state.prisma,
    { ...input, identity: { ...identity, teamId: 'foreign-team' } },
    transport(() => { assert.fail('Foreign proof must not call UOA') })), UoaRosterIdentityError)
  await withSettings(async () => {
    await assert.rejects(readUoaDirectoryPerson(state.prisma, input,
      transport(() => new Response('Forbidden', { status: 403 }))),
    error => error instanceof UoaRosterRejectedError && error.statusCode === 403)
    await assert.rejects(readUoaDirectoryPerson(state.prisma, input,
      transport(() => new Response('Unavailable', { status: 503 }))), UoaRosterUnavailableError)
  })
  assert.equal(state.writes(), 0)
})
