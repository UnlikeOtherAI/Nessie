import assert from 'node:assert/strict'

import { UoaRosterIdentityError, UoaRosterUnavailableError, type LiveTeamPersonWithName } from '@nessie/team-admin'
import { registerKnowledgeShareRoutes } from '../src/routes/knowledge-shares.js'
import { ensureMyDocsSpace } from '@nessie/knowledge'
import { buildApp, dataOf, dbTest, errorCode, seed, teardown } from './knowledge-share-fixtures.js'
dbTest('share admission uses the admitted live roster even when a local projection still exists', async () => {
  const seeded = await seed()
  await seeded.prisma.teamMember.create({
    data: { teamId: seeded.teamId, userId: seeded.strangerId, role: 'member' },
  })
  let rosterInput: Parameters<NonNullable<Parameters<typeof registerKnowledgeShareRoutes>[2]>>[1] | undefined
  const people: LiveTeamPersonWithName[] = [seeded.ownerId, seeded.granteeId].map((userId) => ({
    userId,
    displayName: null,
    email: null,
    avatarImageUrl: null,
    orgRole: null,
    teamRole: null,
  }))
  const { app, as } = buildApp(seeded, async (_prisma, input) => {
    rosterInput = input
    return people
  })
  try {
    const page = await as('owner', {
      method: 'POST',
      url: `/api/knowledge-base/spaces/${seeded.personalSpaceId}/pages`,
      payload: { title: 'Live membership', body: '<p>Current source</p>' },
    })
    assert.equal(page.statusCode, 201, page.body)
    const pageId = dataOf<{ id: string }>(page).id
    const refused = await as('owner', {
      method: 'POST',
      url: `/api/knowledge-base/pages/${pageId}/shares`,
      payload: { granteeUserId: seeded.strangerId },
    })
    assert.equal(refused.statusCode, 404)
    assert.equal(errorCode(refused), 'USER_NOT_FOUND')
    assert.equal(rosterInput?.organizationId, seeded.organizationId)
    assert.equal(rosterInput?.teamId, seeded.teamId)
    assert.equal(rosterInput?.userId, seeded.ownerId)
    assert.equal(rosterInput?.uoaIdentity?.subject, `uoa-${seeded.ownerId}`)
  } finally {
    await app.close()
    await teardown(seeded)
  }
})

dbTest('share admission maps known UOA refusal and outage, while preserving unknown failures', async () => {
  const seeded = await seed()
  const space = await ensureMyDocsSpace(seeded.prisma, {
    organizationId: seeded.organizationId, projectId: seeded.projectId, teamId: seeded.teamId, userId: seeded.ownerId,
  })
  const cases = [
    { error: new UoaRosterIdentityError('identity refused'), status: 403 },
    { error: new UoaRosterUnavailableError('directory down'), status: 503 },
    { error: new Error('unexpected reader defect'), status: 500 },
  ] as const
  try {
    for (const { error, status } of cases) {
      const { app, as } = buildApp(seeded, async () => { throw error })
      try {
        const created = await as('owner', {
          method: 'POST',
          url: `/api/knowledge-base/spaces/${space.spaceId}/pages`,
          payload: { title: 'Current membership', body: '<p>Current source</p>' },
        })
        assert.equal(created.statusCode, 201, created.body)
        const pageId = dataOf<{ id: string }>(created).id
        const response = await as('owner', {
          method: 'POST',
          url: `/api/knowledge-base/pages/${pageId}/shares`,
          payload: { granteeUserId: seeded.granteeId },
        })
        assert.equal(response.statusCode, status)
        if (status === 403) assert.equal(errorCode(response), 'SCOPE_ENTITLEMENT_DENIED')
        if (status === 503) assert.equal(errorCode(response), 'UOA_DIRECTORY_UNAVAILABLE')
      } finally {
        await app.close()
      }
    }
  } finally {
    await teardown(seeded)
  }
})
