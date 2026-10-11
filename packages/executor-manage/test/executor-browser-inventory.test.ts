import assert from 'node:assert/strict'
import test from 'node:test'
import { listConfiguredExecutorBrowsers } from '../src/executor-browser-inventory.js'
import { leaseTestPrisma, localAppsDescriptor, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('configured browser inventory uses actual catalog shape, selected team and current agent grants', async () => {
  const prisma = leaseTestPrisma()
  const f = await seedLeaseWorld(prisma, { scope: 'private', pairingOwner: 'holder' })
  const teamId = (await prisma.channel.findUniqueOrThrow({ where: { id: f.channelId } })).teamId
  const holder = { ...f.holderContext, tenant: { ...f.holderContext.tenant, teamId } }
  const member = { ...f.memberContext, tenant: { ...f.memberContext.tenant, teamId } }
  const descriptor = localAppsDescriptor(1, ['mcp.tools', 'mcp.call'], { mcpServers: ['chrome'],
    browserTargets: [{ handle: 'chrome', label: 'Work Chrome', mode: 'managed', engine: 'chrome', localExtraction: false }] })
  const report = (observedAt: Date) => [{ server: 'chrome', available: true, observedAt: observedAt.toISOString(),
    catalogDigest: `sha256:${'a'.repeat(64)}`, toolCount: 14 }]
  try {
    await prisma.agent.update({ where: { id: f.agentId }, data: { teamId } })
    await prisma.executor.update({ where: { id: f.executorId }, data: { pairingTeamId: teamId,
      lastSeenAt: new Date(), localMcp: report(new Date()), localMcpObservedAt: new Date() } })
    await prisma.executorCapabilityRevision.updateMany({ where: { executorId: f.executorId }, data: { descriptor } })
    const scope = { agentId: f.agentId, projectId: f.projectId }
    const available = await listConfiguredExecutorBrowsers(prisma, holder, scope)
    assert.equal(available.length, 1)
    assert.equal(available[0]?.usable, true)
    assert.equal(available[0]?.status, 'configured', 'catalog readiness does not claim a browser has been launched')
    assert.ok(!JSON.stringify(available).includes('endpoint'))
    assert.deepEqual(await listConfiguredExecutorBrowsers(prisma, member, scope), [])
    await prisma.executorAgentOperationGrant.updateMany({ where: { executorId: f.executorId, operationKey: 'mcp.call' },
      data: { state: 'denied' } })
    assert.equal((await listConfiguredExecutorBrowsers(prisma, holder, scope))[0]?.usable, false)
    assert.equal((await listConfiguredExecutorBrowsers(prisma, holder))[0]?.usable, true,
      'person inventory may be usable while this agent lacks access')
    await prisma.executor.update({ where: { id: f.executorId }, data: { pairingTeamId: null } })
    assert.deepEqual(await listConfiguredExecutorBrowsers(prisma, holder), [])
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

dbTest('fresh heartbeats cannot renew a stale catalog observation', async () => {
  const prisma = leaseTestPrisma()
  const f = await seedLeaseWorld(prisma, { scope: 'private', pairingOwner: 'holder' })
  const teamId = (await prisma.channel.findUniqueOrThrow({ where: { id: f.channelId } })).teamId
  const holder = { ...f.holderContext, tenant: { ...f.holderContext.tenant, teamId } }
  try {
    const descriptor = localAppsDescriptor(1, ['mcp.tools', 'mcp.call'], { mcpServers: ['edge'],
      browserTargets: [{ handle: 'edge', label: 'Edge', mode: 'managed', engine: 'msedge', localExtraction: false }] })
    await prisma.executorCapabilityRevision.updateMany({ where: { executorId: f.executorId }, data: { descriptor } })
    await prisma.executor.update({ where: { id: f.executorId }, data: { pairingTeamId: teamId,
      lastSeenAt: new Date(), localMcpObservedAt: new Date(), localMcp: [{ server: 'edge', available: true,
        catalogDigest: `sha256:${'b'.repeat(64)}`, toolCount: 14, observedAt: new Date(Date.now() - 301_000).toISOString() }] } })
    const targets = await listConfiguredExecutorBrowsers(prisma, holder)
    assert.equal(targets[0]?.usable, false)
    assert.equal(targets[0]?.reason, 'not_ready')
  } finally { await f.cleanup(); await prisma.$disconnect() }
})
