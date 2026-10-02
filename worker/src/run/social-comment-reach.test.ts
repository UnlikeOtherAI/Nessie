import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { listSocialCommentChannels, managesCommsMetaEndpoint } from '@nessie/team-admin'
import { liveTeamAdmissionFixture } from '../../../packages/runtime/test/helpers/live-team-admission-fixture.js'

const fixtureOptions = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  teamId: '00000000-0000-4000-8000-000000000002',
  principalId: '00000000-0000-4000-8000-000000000003',
}
const identity = {
  organizationId: 'fixture-org', subject: 'fixture-subject', teamId: 'fixture-team-a', tokenVersion: 5,
}

const prismaFor = (observe: (where: Record<string, unknown>) => void) => {
  let endpointReads = 0
  const grantReads: Record<string, unknown>[] = []
  const prisma = {
    organizationMember: {
      findUnique: async () => { throw new Error('UOA membership must not read a local membership mirror') },
    },
    commsEndpoint: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        endpointReads += 1
        observe(where)
        return []
      },
    },
    commsEndpointGrant: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        grantReads.push(where)
        return { id: 'manager-grant' }
      },
    },
  } as unknown as PrismaClient
  return { endpointReads: () => endpointReads, grantReads, prisma }
}

test('a UOA member reaches only manager-granted endpoints in the original selected Team', async () => {
  const authority = await liveTeamAdmissionFixture(true, { ...fixtureOptions, organizationRole: 'member' })
  const { endpointReads, grantReads, prisma } = prismaFor((where) => {
    assert.equal(where.organizationId, fixtureOptions.organizationId)
    assert.equal(where.teamId, fixtureOptions.teamId)
    assert.deepEqual(where.grants, { some: { userId: fixtureOptions.principalId, role: 'manager' } })
  })

  await authority.run(async () => {
    assert.deepEqual(await listSocialCommentChannels(prisma, {
      organizationId: fixtureOptions.organizationId,
      reach: { kind: 'person', userId: fixtureOptions.principalId, uoaIdentity: identity },
    }), [])
  })
  assert.equal(endpointReads(), 1)
  assert.equal(grantReads.length, 0)
})

test('a live UOA organisation administrator reaches endpoints without endpoint grants', async () => {
  const authority = await liveTeamAdmissionFixture(true, { ...fixtureOptions, organizationRole: 'admin' })
  const { endpointReads, prisma } = prismaFor((where) => {
    assert.equal(where.teamId, fixtureOptions.teamId)
    assert.equal('grants' in where, false)
  })

  await authority.run(async () => {
    await listSocialCommentChannels(prisma, {
      organizationId: fixtureOptions.organizationId,
      reach: { kind: 'person', userId: fixtureOptions.principalId, uoaIdentity: identity },
    })
  })
  assert.equal(endpointReads(), 1)
})

test('a mismatched original UOA session is denied before any endpoint or grant read', async () => {
  const authority = await liveTeamAdmissionFixture(true, fixtureOptions)
  const { endpointReads, prisma } = prismaFor(() => {
    assert.fail('a mismatched identity must be refused before endpoint queries')
  })

  await authority.run(async () => {
    assert.deepEqual(await listSocialCommentChannels(prisma, {
      organizationId: fixtureOptions.organizationId,
      reach: { kind: 'person', userId: fixtureOptions.principalId,
        uoaIdentity: { ...identity, subject: 'different-original-person' } },
    }), [])
  })
  assert.equal(endpointReads(), 0)
})

test('an active endpoint manager is checked only after live Team membership', async () => {
  const authority = await liveTeamAdmissionFixture(true, { ...fixtureOptions, organizationRole: 'member' })
  const { grantReads, prisma } = prismaFor(() => undefined)

  await authority.run(async () => {
    assert.equal(await managesCommsMetaEndpoint(prisma, {
      organizationId: fixtureOptions.organizationId, endpointId: 'endpoint-id', userId: fixtureOptions.principalId,
    }), true)
  })
  assert.deepEqual(grantReads, [{
    endpointId: 'endpoint-id',
    userId: fixtureOptions.principalId,
    role: 'manager',
    endpoint: { organizationId: fixtureOptions.organizationId },
  }])
})

test('a live UOA organisation admin needs no endpoint grant lookup', async () => {
  const authority = await liveTeamAdmissionFixture(true, { ...fixtureOptions, organizationRole: 'admin' })
  const { grantReads, prisma } = prismaFor(() => undefined)

  await authority.run(async () => {
    assert.equal(await managesCommsMetaEndpoint(prisma, {
      organizationId: fixtureOptions.organizationId, endpointId: 'endpoint-id', userId: fixtureOptions.principalId,
    }), true)
  })
  assert.equal(grantReads.length, 0)
})

test('a mismatched original UOA identity is refused before the endpoint manager grant query', async () => {
  const authority = await liveTeamAdmissionFixture(true, fixtureOptions)
  const { grantReads, prisma } = prismaFor(() => undefined)

  await authority.run(async () => {
    assert.equal(await managesCommsMetaEndpoint(prisma, {
      organizationId: fixtureOptions.organizationId, endpointId: 'endpoint-id',
      userId: fixtureOptions.principalId,
      uoaIdentity: { ...identity, subject: 'different-original-person' },
    }), false)
  })
  assert.equal(grantReads.length, 0)
})
