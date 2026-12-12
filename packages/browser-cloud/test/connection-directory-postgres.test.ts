import assert from 'node:assert/strict'
import test from 'node:test'
import { paidBrowserFixture } from './paid-browser-fixture.js'
import { listCloudBrowserConnectionMetadata } from '../src/connection-directory.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('an entitled member discovers central availability without keys or legacy accounts', async () => {
  const f = await paidBrowserFixture()
  try {
    await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id } })
    await f.prisma.cloudBrowserConnection.create({ data: { organizationId: f.org.id, scope: 'user',
      userId: f.user.id, createdByUserId: f.user.id, apiKeyRef: 'retired-private-key' } })
    const rows = await listCloudBrowserConnectionMetadata(f.prisma, {
      organizationId: f.org.id, teamId: f.team.id, userId: f.user.id,
    })
    assert.deepEqual(rows.map(row => row.id), [f.connection.id])
    assert.equal(JSON.stringify(rows).includes('apiKey'), false)
    assert.equal(JSON.stringify(rows).includes('retired-private-key'), false)
  } finally { await f.cleanup() }
})
