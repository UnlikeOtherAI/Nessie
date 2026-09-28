import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { isCommsMetaSingleOwnerViolation } from '../src/comms-meta-connect.js'
import { withMetaChannel } from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the database refuses a second live owner of one Page, and the refusal is recognised', async () => {
  await withMetaChannel(async (fixture) => {
    const { prisma } = fixture
    const other = await prisma.organization.create({ data: { name: `Other ${randomUUID()}` } })
    try {
      const project = await prisma.project.create({ data: { organizationId: other.id, name: 'Elsewhere' } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: 'Elsewhere' } })
      const second = {
        organizationId: other.id, teamId: team.id, provider: 'facebook' as const,
        externalAccountId: fixture.pageId, label: 'Harbour Books', address: 'facebook.com/harbourbooks',
      }
      const refused = await prisma.commsEndpoint.create({ data: { ...second, status: 'read_only' } })
        .then(() => null, (error: unknown) => error)
      assert.ok(refused, 'a second live owner is refused')
      assert.equal(isCommsMetaSingleOwnerViolation(refused), true)
      // A disconnected copy holds nothing, and the same organisation's own
      // uniqueness is not this refusal.
      await prisma.commsEndpoint.create({ data: { ...second, status: 'disconnected' } })
      const sameOrganisation = await prisma.commsEndpoint.create({ data: {
        ...second, organizationId: fixture.organizationId, teamId: fixture.teamId, status: 'disconnected',
      } }).then(() => null, (error: unknown) => error)
      assert.ok(sameOrganisation)
      assert.equal(isCommsMetaSingleOwnerViolation(sameOrganisation), false)
    } finally {
      await prisma.commsEndpoint.deleteMany({ where: { organizationId: other.id } })
      await prisma.organization.delete({ where: { id: other.id } })
    }
  })
})
