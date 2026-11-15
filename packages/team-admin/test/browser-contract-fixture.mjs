import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { createBrowserbaseClient, openCloudBrowserSession, releaseCloudBrowserSession,
  reapExpiredCloudBrowserSessions } from '@nessie/browser-cloud'
import { reconcileCloudBrowserBilling } from '../../browser-cloud/dist/usage-reconciliation.js'
import { createUoaCloudBrowserBilling, readUoaCloudBrowserTariff } from '../dist/uoa-billing/browser.js'

/** Cross-repository test support. Only provider HTTP is synthetic; both financial stores are real. */
export async function browserContractFixture(config) {
  const url = new URL(config.databaseUrl)
  assert.match(url.pathname, /browser_billing/, 'Use the dedicated, migrated browser billing test database')
  const prisma = new PrismaClient({ datasources: { db: { url: config.databaseUrl } } })
  let org, user, connection, custody
  const cleanup = async () => {
    try {
      if (org) await prisma.organization.deleteMany({ where: { id: org.id } })
      if (connection) await prisma.cloudBrowserConnection.deleteMany({ where: { id: connection.id } })
      if (custody) await prisma.uoaAssuranceCredential.deleteMany({ where: { id: custody.id } })
      if (user) await prisma.user.deleteMany({ where: { id: user.id } })
    } finally { await prisma.$disconnect() }
  }
  try {
    org = await prisma.organization.create({ data: { externalOrgId: config.subject.organisation_id } })
    user = await prisma.user.create({ data: { uoaSub: config.subject.user_id } })
    const project = await prisma.project.create({ data: { name: 'Browser contract', organizationId: org.id } })
    const team = await prisma.team.create({ data: { projectId: project.id,
      externalOrgId: config.subject.organisation_id, externalTeamId: config.subject.team_id } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'Browser contract', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: {
      name: 'Browser contract agent', organizationId: org.id, projectId: project.id, teamId: team.id,
    } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
    connection = await prisma.cloudBrowserConnection.create({ data: {
      scope: 'platform', organizationId: null, projectId: config.projectId,
      apiKeyRef: 'synthetic-provider-reference', createdByUserId: user.id,
    } })
    const store = await prisma.agentBrowser.create({ data: { organizationId: org.id, teamId: team.id,
      kind: 'team', connectionId: connection.id, browserbaseContextId: randomUUID() } })
    const custodyKey = 'synthetic-browser-contract-custody'
    custody = await prisma.uoaAssuranceCredential.create({ data: {
      id: randomUUID(), assuranceId: config.assurance.id, subject: config.subject.user_id,
      organizationId: config.subject.organisation_id, teamId: config.subject.team_id, tokenVersion: 0,
      clientDomain: config.env.UOA_DOMAIN, expiresAt: new Date(config.assurance.expiresAt),
      ...encryptWithKeyRing(toEncryptionKeyRing(custodyKey), 'uoa.assurance', config.assurance.reference),
    } })
    const payer = { userId: user.id, uoaIdentity: { subject: config.subject.user_id,
      organizationId: config.subject.organisation_id, teamId: config.subject.team_id, tokenVersion: 0,
      assuranceCredentialId: custody.id } }
    const billingDeps = { env: config.env, fetchImpl: config.transport, resolveHost: async () => ['93.184.216.34'],
      assuranceResolver: createUoaAssuranceResolver(prisma, custodyKey) }
    const billing = createUoaCloudBrowserBilling(prisma, billingDeps)
    const rows = new Map()
    const requests = []
    let loseCreate = false
    const provider = createBrowserbaseClient({ apiKey: 'synthetic-unused', projectId: config.projectId }, {
      fetchImpl: async (address, init) => {
        const target = new URL(address)
        requests.push({ method: init.method, path: target.pathname })
        if (target.pathname === '/v1/sessions' && init.method === 'POST') {
          const body = JSON.parse(init.body)
          const dispatchId = body.userMetadata.nessieBrowserId
          await config.beforeCreate(dispatchId)
          const row = { id: randomUUID(), projectId: body.projectId, userMetadata: body.userMetadata,
            status: 'RUNNING', startedAt: new Date().toISOString(), endedAt: null, proxyBytes: 0,
            connectUrl: 'wss://connect.browserbase.com/synthetic' }
          rows.set(row.id, row)
          if (loseCreate) { loseCreate = false; throw new Error('Synthetic lost provider response') }
          return Response.json(row)
        }
        if (target.pathname === '/v1/sessions' && init.method === 'GET') {
          return Response.json([...rows.values()].filter(row => target.searchParams.get('q')
            === `user_metadata['nessieBrowserId']:'${row.userMetadata.nessieBrowserId}'`))
        }
        const row = rows.get(target.pathname.split('/').at(-1))
        assert.ok(row, 'Only an existing synthetic provider session may be read or stopped')
        if (init.method === 'POST') {
          assert.equal(JSON.parse(init.body).status, 'REQUEST_RELEASE')
          row.status = 'COMPLETED'
          row.endedAt = new Date().toISOString()
        }
        return Response.json(row)
      },
    })
    const deps = { prisma, billing, clientFactory: () => provider, resolveSecret: async () => 'synthetic-unused' }
    return {
      requests,
      providerRows: () => [...rows.values()],
      loseNextCreate: () => { loseCreate = true },
      quote: () => readUoaCloudBrowserTariff(prisma, {
        organizationId: org.id, teamId: team.id, payer, projectId: config.projectId,
      }, billingDeps),
      open: ({ shared = false, seconds = 120, asAgent = false } = {}) => openCloudBrowserSession(deps, {
        organizationId: org.id, teamId: team.id, requestedByUserId: user.id, billingPayer: payer,
        runId: asAgent ? run.id : null, agentId: asAgent ? agent.id : null, threadId: thread.id, originGate: {},
        expiresAt: new Date(Date.now() + seconds * 1000), encryptionSecret: 'synthetic-contract-encryption',
        ...(shared ? { agentBrowser: { id: store.id, connectionId: connection.id,
          browserbaseContextId: store.browserbaseContextId, hasLogins: false,
          viewport: { width: 1280, height: 720 } } } : {}),
      }),
      release: sessionId => releaseCloudBrowserSession(deps, { sessionId, releasedBy: 'contract', skipCapture: true }),
      reconcile: browserId => reconcileCloudBrowserBilling(deps, browserId),
      reap: () => reapExpiredCloudBrowserSessions(deps),
      readBrowser: browserId => prisma.cloudBrowser.findUniqueOrThrow({ where: { id: browserId } }),
      cleanup,
    }
  } catch (error) { await cleanup(); throw error }
}
