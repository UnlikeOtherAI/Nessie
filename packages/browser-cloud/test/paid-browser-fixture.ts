import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { CloudBrowserBilling, CloudBrowserPayer } from '../src/billing.js'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { BrowserbaseSessionReceipt } from '../src/browserbase-receipt.js'
import type { CloudBrowserDeps } from '../src/session-foundation.js'
import type { OpenSessionInput } from '../src/session-admission.js'
import { CloudBrowserError, CLOUD_BROWSER_ERROR_CODES } from '../src/errors.js'

/** An owned platform fixture; this suite uses an exclusive migrated database and serial tests. */
export async function paidBrowserFixture() {
  const prisma = new PrismaClient(),
    suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `paid-browser-${suffix}` } })
  const user = await prisma.user.create({
    data: { superAdmin: true, email: `${suffix}@example.test`, displayName: 'Billing fixture' },
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'Paid browser', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Paid browser', projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'Paid browser',
      slug: suffix,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: { name: 'Paid browser', organizationId: org.id, projectId: project.id, teamId: team.id },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
  const providerProject = randomUUID()
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      scope: 'platform',
      organizationId: null,
      projectId: providerProject,
      apiKeyRef: `fixture-${suffix}`,
      createdByUserId: user.id,
    },
  })
  const payer: CloudBrowserPayer = {
    userId: user.id,
    uoaIdentity: {
      subject: `uoa-${user.id}`,
      organizationId: `uoa-${org.id}`,
      teamId: `uoa-${team.id}`,
      tokenVersion: 0,
    },
  }
  const calls: string[] = [],
    holds = new Map<string, string>(),
    debits = new Set<string>()
  const receipts = new Map<string, BrowserbaseSessionReceipt>()
  const failures = { reserve: false, create: 0, lostCreate: false, stop: 0, settlementResponse: 0 }
  const billing: CloudBrowserBilling = {
    reserve: async (input) => {
      calls.push('reserve')
      if (failures.reserve) throw new Error('Insufficient credits')
      if (holds.get(input.dispatchId) === 'released') throw new Error('Cancelled')
      holds.set(input.dispatchId, 'reserved')
      return { reservationId: `reservation-${input.dispatchId}`, state: 'reserved' }
    },
    claim: async (id) => {
      calls.push('claim')
      if (holds.get(id) !== 'reserved') return false
      holds.set(id, 'dispatching')
      return true
    },
    releaseUncreated: async (id, proof) => {
      calls.push(`cancel:${proof.proof}`)
      holds.set(id, 'released')
    },
    settle: async (id, receipt) => {
      calls.push('settle')
      debits.add(receipt.id)
      holds.set(id, 'settled')
      if (failures.settlementResponse-- > 0) throw new Error('Lost settlement response')
      return 'settled'
    },
  }
  const client: BrowserbaseClient = {
    verifyProject: async () => undefined,
    createSession: async (input) => {
      calls.push('create')
      if (failures.create)
        throw new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.UNREACHABLE,
          'Provider refused',
          failures.create,
          failures.create === 429,
        )
      const id = randomUUID()
      receipts.set(id, {
        id,
        projectId: providerProject,
        dispatchId: input.dispatchId!,
        status: 'RUNNING',
        terminal: false,
        startedAt: new Date().toISOString(),
        endedAt: null,
        proxyBytes: 0,
      })
      if (failures.lostCreate) throw new Error('Lost provider response')
      return { id, connectUrl: 'wss://connect.browserbase.com/synthetic', status: 'RUNNING' }
    },
    endSession: async (id) => {
      calls.push('stop')
      if (failures.stop-- > 0) throw new Error('Stop response lost')
      const receipt = receipts.get(id)!
      receipts.set(id, { ...receipt, status: 'COMPLETED', terminal: true, endedAt: new Date().toISOString() })
    },
    receipt: async (id) => {
      calls.push('receipt')
      const row = receipts.get(id)
      if (!row) throw new Error('Unknown session')
      return row
    },
    findByDispatch: async (id) => {
      calls.push('lookup')
      return [...receipts.values()].filter((row) => row.dispatchId === id)
    },
    createContext: async () => ({ id: randomUUID() }),
    deleteContext: async () => undefined,
    liveView: async () => ({ debuggerFullscreenUrl: 'https://www.browserbase.com/synthetic', pages: [] }),
  }
  const deps: CloudBrowserDeps = {
    prisma,
    billing,
    clientFactory: () => client,
    resolveSecret: async () => 'synthetic',
  }
  const input: OpenSessionInput = {
    organizationId: org.id,
    teamId: team.id,
    threadId: thread.id,
    agentId: agent.id,
    runId: run.id,
    requestedByUserId: user.id,
    billingPayer: payer,
    encryptionSecret: 'synthetic-browser-test-secret',
    originGate: {},
  }
  return {
    prisma,
    deps,
    input,
    calls,
    holds,
    debits,
    receipts,
    failures,
    connection,
    user,
    team,
    org,
    providerProject,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.cloudBrowserConnection.delete({ where: { id: connection.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    },
  }
}
