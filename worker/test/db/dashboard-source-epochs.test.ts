import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { fixture } from '../../../packages/dashboard/test/dashboard-authority-fixture.js'
import { canAccessAttachment, createDashboardSource, setSourceCredential } from '@nessie/dashboard'
import type { FileService } from '@nessie/runtime'
import { refreshDashboardDataSource, sweepDueDashboardSources } from '../../src/control/dashboard-refresh.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const metricsSource = { name: 'Metrics', origin: 'https://metrics.test',
  transform: 'items' as const, outputColumns: [{ key: 'value', label: 'Value', type: 'number' as const, nullable: false }],
  refreshMode: 'interval' as const, intervalMinutes: 15 }

databaseTest('a source whose saved access is gone backs off instead of failing its job', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const source = await createDashboardSource(f.context, metricsSource, { deniedOrigins: [] })
  const deps = { prisma: f.prisma, humanAuthorityAdmission: f.admission, egressPolicy: { deniedOrigins: [] },
    fetchDeps: { fetchImpl: async () => { throw new Error('refused access must not fetch') } },
    fileService: {} as FileService,
    resolveCredential: async () => { throw new Error('refused access must not read a credential') } }
  const claimAt = async (now: Date) => (await sweepDueDashboardSources(f.prisma, { limit: 1000, now }))
    .find(claim => claim.sourceId === source.id)
  const read = () => f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
  await f.prisma.uoaAssuranceCredential.delete({ where: { id: f.proofId } })

  const first = await claimAt(new Date())
  assert.ok(first)
  assert.equal(await refreshDashboardDataSource(deps, first), 'failed')
  const refused = await read()
  assert.equal(refused.lastErrorCode, 'SOURCE_AUTHORITY_UNAVAILABLE')
  assert.equal(refused.consecutiveFailures, 1)
  assert.equal(refused.claimedAt, null)
  assert.ok(refused.nextRunAt! > new Date(), 'the next run waits')
  assert.equal(await claimAt(new Date()), undefined, 'the sweep leaves it alone until then')
  assert.equal(await refreshDashboardDataSource(deps, first), 'skipped', 'a repeated delivery changes nothing')

  const second = await claimAt(new Date(refused.nextRunAt!.getTime() + 1))
  assert.ok(second)
  assert.equal(await refreshDashboardDataSource(deps, second), 'failed')
  const again = await read()
  assert.equal(again.consecutiveFailures, 2)
  assert.ok(again.nextRunAt!.getTime() - again.lastAttemptAt!.getTime()
    > refused.nextRunAt!.getTime() - refused.lastAttemptAt!.getTime(), 'each refusal waits longer')
})

for (const outcome of ['reconnect', 'endpoint', 'archive', 'expired', 'revoked', 'not_modified', 'refreshed'] as const) {
  databaseTest(`HTTP ${outcome} uses exact original claim and fences late data/304/health`, async t => {
    const f = await fixture(); t.after(f.cleanup)
    const source = await createDashboardSource(f.context, { name: 'Metrics', origin: 'https://metrics.test',
      transform: 'items', outputColumns: [{ key: 'value', label: 'Value', type: 'number', nullable: false }],
      refreshMode: 'interval', intervalMinutes: 5 }, { deniedOrigins: [] })
    const saved = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
    const claim = { sourceId: source.id, authorityEpochId: saved.currentAuthorityEpochId!, attemptId: randomUUID() }
    await f.prisma.dashboardDataSource.update({ where: { id: source.id },
      data: { claimedAt: new Date(), refreshAttemptId: claim.attemptId } })
    let fetched = 0, stored = 0
    const fetchDeps = { fetchImpl: async () => {
        fetched++
        if (outcome === 'reconnect') await setSourceCredential(f.context,
          { sourceId: source.id, mode: 'bearer', plaintext: 'new-secret' }, {
            put: async () => `secret_dashboard_${randomUUID()}`,
            delete: async () => undefined, resolve: async () => null })
        if (outcome === 'endpoint') await f.prisma.dashboardDataSource.update({ where: { id: source.id },
          data: { path: '/different' } })
        if (outcome === 'archive') await f.prisma.dashboardDataSource.update({ where: { id: source.id },
          data: { archivedAt: new Date() } })
        if (outcome === 'expired') f.advance(60_001)
        if (outcome === 'revoked') await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId },
          data: { revokedAt: new Date() } })
        return outcome === 'not_modified' ? new Response(null, { status: 304 })
          : new Response(JSON.stringify({ items: [{ value: 7 }] }), { headers: { 'content-type': 'application/json' } })
      } }
    const deps = { prisma: f.prisma, humanAuthorityAdmission: f.admission,
      egressPolicy: { deniedOrigins: [] }, fetchDeps,
      fileService: { store: async (file: Parameters<FileService['store']>[0]) => {
        stored++
        if (outcome !== 'refreshed') throw new Error('late result must not store')
        const attachment = await f.tx(async tx => {
          await file.admit?.(tx, randomUUID())
          return tx.attachment.create({ data: { organizationId: f.organization.id, uploaderId: f.user.id,
            kind: 'file', mime: 'application/json', filename: file.filename,
            sizeBytes: 1n, storageKey: `dashboard-fixture/${randomUUID()}` } })
        })
        return { attachment }
      }, delete: async (id: string) => {
        await f.prisma.attachment.delete({ where: { id } })
      } } as unknown as FileService,
      resolveCredential: async () => null }
    if (outcome === 'not_modified' || outcome === 'refreshed') {
      assert.equal(await refreshDashboardDataSource(deps, claim), outcome)
      assert.equal(await refreshDashboardDataSource(deps, claim), 'skipped', 'completed claims do not fetch twice')
    }
    else await assert.rejects(refreshDashboardDataSource(deps, claim))
    assert.equal(fetched, 1); assert.equal(stored, outcome === 'refreshed' ? 1 : 0)
    assert.equal(await f.prisma.dashboardDataset.count({ where: { sourceId: source.id } }),
      outcome === 'refreshed' ? 1 : 0)
    const current = await f.prisma.dashboardDataSource.findUniqueOrThrow({ where: { id: source.id } })
    assert.equal(Boolean(current.lastValidatedAt), outcome === 'not_modified' || outcome === 'refreshed')
    if (outcome === 'refreshed') {
      const dataset = await f.prisma.dashboardDataset.findFirstOrThrow({ where: { sourceId: source.id } })
      assert.equal(dataset.authorityEpochId, claim.authorityEpochId)
      await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
      const reader = (await f.replacement()).actorContext!
      assert.ok(reader)
      const attachment = await f.prisma.attachment.findUniqueOrThrow({ where: { id: dataset.attachmentId } })
      assert.equal(await canAccessAttachment(f.prisma, attachment, {
        organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id, sourceActor: reader,
      }), true, 'retained data keeps its current product read ACL independently of revoked source custody')
    }
  })
}
