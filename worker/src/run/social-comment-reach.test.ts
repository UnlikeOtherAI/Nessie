import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { listSocialCommentChannels } from '@nessie/team-admin'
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
      findFirst: async () => { throw new Error('listing reach must filter grants in the endpoint query') },
    },
  } as unknown as PrismaClient
  return { endpointReads: () => endpointReads, prisma }
}

test('a UOA member reaches only manager-granted endpoints in the original selected Team', async () => {
  const authority = await liveTeamAdmissionFixture(true, { ...fixtureOptions, organizationRole: 'member' })
  const { endpointReads, prisma } = prismaFor((where) => {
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
