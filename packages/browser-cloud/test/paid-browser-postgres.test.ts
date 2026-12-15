import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { paidBrowserFixture } from './paid-browser-fixture.js'
import {
  openCloudBrowserSession,
  releaseCloudBrowserSession,
  reapExpiredCloudBrowserSessions,
} from '../src/session-lifecycle.js'
import { reconcileCloudBrowserBilling } from '../src/usage-reconciliation.js'
import { persistCloudBrowserConnection } from '../src/connection-management.js'
import { CloudBrowserError } from '../src/errors.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('funding refusals retain their recovery category through dispatch cleanup', async () => {
  const f = await paidBrowserFixture()
  try {
    for (const code of ['CLOUD_BROWSER_INSUFFICIENT_CREDITS', 'CLOUD_BROWSER_BUDGET_EXCEEDED',
      'CLOUD_BROWSER_BILLING_SETUP_REQUIRED', 'CLOUD_BROWSER_BILLING_ACCESS_REQUIRED',
      'CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED',
      'CLOUD_BROWSER_BILLING_UNAVAILABLE'] as const) {
      const error = new CloudBrowserError(code, 'Synthetic structured refusal')
      await assert.rejects(openCloudBrowserSession({ ...f.deps,
        billing: { ...f.deps.billing!, reserve: async () => { throw error } },
      }, f.input), (caught: unknown) => caught === error)
    }
    assert.ok(!f.calls.includes('create'))
    const rows = await f.prisma.cloudBrowser.findMany({ where: { connectionId: f.connection.id } })
    assert.equal(rows.length, 6)
    assert.ok(rows.every(row => row.billingState === 'released' && row.providerCreateStartedAt === null))
  } finally { await f.cleanup() }
})

dbTest('same-payer joins retain the opening run and deadline, while another payer cannot join', async () => {
  const f = await paidBrowserFixture()
  try {
    const store = await f.prisma.agentBrowser.create({ data: { organizationId: f.org.id, teamId: f.team.id,
      kind: 'team', connectionId: f.connection.id, browserbaseContextId: randomUUID() } })
    const agentBrowser = { id: store.id, connectionId: store.connectionId,
      browserbaseContextId: store.browserbaseContextId, hasLogins: false, viewport: { width: 1280, height: 720 } }
    const opened = await openCloudBrowserSession(f.deps, { ...f.input, agentBrowser })
    const agent = await f.prisma.agent.create({ data: { organizationId: f.org.id,
      projectId: f.team.projectId, teamId: f.team.id, name: 'Joining agent' } })
    const run = await f.prisma.run.create({ data: { agentId: agent.id, threadId: f.input.threadId } })
    const joined = await openCloudBrowserSession(f.deps, { ...f.input, agentBrowser,
      agentId: agent.id, runId: run.id })
    assert.equal(joined.joined, true)
    assert.equal(joined.browserId, opened.browserId)
    assert.ok(joined.expiresAt <= opened.expiresAt)
    assert.equal(f.calls.filter(call => call === 'reserve').length, 1)
    const row = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: opened.browserId } })
    assert.equal(row.billingRunId, f.input.runId)
    await assert.rejects(openCloudBrowserSession(f.deps, { ...f.input, agentBrowser, runId: null,
      agentId: null, billingPayer: { ...f.input.billingPayer!, userId: randomUUID() } }),
    { code: 'CLOUD_BROWSER_SESSION_ALREADY_OPEN' })
    await releaseCloudBrowserSession(f.deps, { sessionId: opened.sessionId, releasedBy: 'test', skipCapture: true })
    assert.equal(f.debits.size, 0)
    await releaseCloudBrowserSession(f.deps, { sessionId: joined.sessionId, releasedBy: 'test', skipCapture: true })
    assert.equal(f.debits.size, 1)
  } finally { await f.cleanup() }
})

dbTest(
  'a physical browser is funded before creation and debited once despite a lost receipt response',
  async () => {
    const f = await paidBrowserFixture()
    try {
      const opened = await openCloudBrowserSession(f.deps, f.input)
      assert.deepEqual(f.calls, ['reserve', 'claim', 'create'])
      f.failures.settlementResponse = 1
      await releaseCloudBrowserSession(f.deps, {
        sessionId: opened.sessionId,
        releasedBy: 'test',
        skipCapture: true,
      })
      const pending = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: opened.browserId } })
      assert.equal(pending.status, 'released')
      assert.equal(pending.billingState, 'reserved')
      await reconcileCloudBrowserBilling(f.deps, opened.browserId)
      assert.equal(
        (await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: opened.browserId } })).billingState,
        'settled',
      )
      assert.equal(f.debits.size, 1)
    } finally {
      await f.cleanup()
    }
  },
)

for (const failure of ['reserve', 'rejected', 'ambiguous'] as const) {
  dbTest(
    `${failure} creation preserves the right cancellation proof and never retries creation`,
    async () => {
      const f = await paidBrowserFixture()
      try {
        if (failure === 'reserve') f.failures.reserve = true
        else f.failures.create = failure === 'rejected' ? 429 : 503
        await assert.rejects(openCloudBrowserSession(f.deps, f.input))
        const row = await f.prisma.cloudBrowser.findFirstOrThrow({ where: { organizationId: f.org.id } })
        assert.equal(f.calls.filter((call) => call === 'create').length, failure === 'reserve' ? 0 : 1)
        if (failure === 'ambiguous') {
          assert.equal(row.status, 'unknown')
          assert.equal(row.billingState, 'reserved')
          assert.equal(row.providerNoSessionProof, null)
          assert.equal(
            f.calls.some((call) => call.startsWith('cancel:')),
            false,
          )
        } else {
          assert.equal(row.billingState, 'released')
          assert.equal(
            row.providerNoSessionProof,
            failure === 'reserve' ? 'no_provider_dispatch' : 'provider_rejected',
          )
        }
      } finally {
        await f.cleanup()
      }
    },
  )
}

dbTest(
  'a lost create response is recovered by metadata and the reaper stops and bills the original session',
  async () => {
    const f = await paidBrowserFixture()
    try {
      f.failures.lostCreate = true
      await assert.rejects(openCloudBrowserSession(f.deps, f.input))
      const row = await f.prisma.cloudBrowser.findFirstOrThrow({ where: { organizationId: f.org.id } })
      assert.equal(row.browserbaseSessionId, [...f.receipts.keys()][0])
      assert.equal(row.status, 'unknown')
      await reapExpiredCloudBrowserSessions({ ...f.deps, now: () => new Date(row.expiresAt.getTime() + 1) })
      assert.equal(f.calls.filter((call) => call === 'create').length, 1)
      assert.equal(f.debits.size, 1)
      assert.equal(
        (await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: row.id } })).billingState,
        'settled',
      )
    } finally {
      await f.cleanup()
    }
  },
)

dbTest('shared provider custody does not allow a different team to open a saved context', async () => {
  const f = await paidBrowserFixture()
  try {
    const store = await f.prisma.agentBrowser.create({
      data: {
        organizationId: f.org.id,
        teamId: f.team.id,
        kind: 'team',
        connectionId: f.connection.id,
        browserbaseContextId: randomUUID(),
      },
    })
    await assert.rejects(
      openCloudBrowserSession(f.deps, {
        ...f.input,
        teamId: randomUUID(),
        agentBrowser: {
          id: store.id,
          connectionId: store.connectionId,
          browserbaseContextId: store.browserbaseContextId,
          hasLogins: false,
          viewport: { width: 1280, height: 720 },
        },
      }),
    )
    assert.deepEqual(f.calls, [])
  } finally {
    await f.cleanup()
  }
})

dbTest(
  'an organisation owner cannot rotate the instance key and cannot bypass the transaction gate',
  async () => {
    const f = await paidBrowserFixture()
    try {
      await f.prisma.user.update({ where: { id: f.user.id }, data: { superAdmin: false } })
      let writes = 0
      await assert.rejects(
        f.prisma.$transaction((tx) =>
          persistCloudBrowserConnection(
            {
              prisma: tx,
              storeSecret: async () => {
                writes++
                return 'forbidden'
              },
            },
            {
              organizationId: null,
              scope: 'platform',
              userId: null,
              actingUserId: f.user.id,
              apiKey: 'synthetic',
              projectId: f.providerProject,
            },
          ),
        ),
        (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_FORBIDDEN',
      )
      assert.equal(writes, 0)
    } finally {
      await f.cleanup()
    }
  },
)
