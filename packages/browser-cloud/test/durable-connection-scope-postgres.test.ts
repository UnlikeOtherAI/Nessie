import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { paidBrowserFixture } from './paid-browser-fixture.js'
import { ensureAgentBrowser } from '../src/agent-browser.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('one provider account retains independent team and personal cookie contexts', async () => {
  const f = await paidBrowserFixture()
  try {
    const other = await f.prisma.team.create({ data: { projectId: f.team.projectId, name: 'Another team' } })
    const contexts = []
    for (const teamId of [f.team.id, other.id]) {
      for (const principalUserId of [null, f.user.id]) {
        const input = { organizationId: f.org.id, teamId, principalUserId }
        const browser = await ensureAgentBrowser(f.deps, input)
        assert.equal((await ensureAgentBrowser(f.deps, input)).id, browser.id)
        assert.equal(browser.connectionId, f.connection.id)
        assert.equal(browser.principalUserId, principalUserId)
        contexts.push(browser.browserbaseContextId)
      }
    }
    assert.equal(new Set(contexts).size, 4)
  } finally { await f.cleanup() }
})

dbTest('the database permits central custody but refuses another tenant’s retained legacy key', async () => {
  const f = await paidBrowserFixture()
  const foreign = await f.prisma.organization.create({ data: { name: 'Foreign legacy owner' } })
  try {
    const legacy = await f.prisma.cloudBrowserConnection.create({ data: { scope: 'organization',
      organizationId: foreign.id, apiKeyRef: 'legacy-cleanup-only', createdByUserId: f.user.id } })
    await assert.rejects(f.prisma.agentBrowser.create({ data: { organizationId: f.org.id,
      teamId: f.team.id, kind: 'team', connectionId: legacy.id, browserbaseContextId: randomUUID() } }))
    await assert.rejects(f.prisma.cloudBrowserConnection.update({ where: { id: legacy.id },
      data: { organizationId: f.org.id } }))
  } finally { await f.prisma.organization.delete({ where: { id: foreign.id } }); await f.cleanup() }
})
