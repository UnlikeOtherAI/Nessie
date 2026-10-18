import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { beginDeepWaterPersonAction, createLedgerIdentityService, LedgerIdentityError } from '@nessie/runtime'
import { DeepWaterBriefActionJobPayloadSchema, LedgerResearchReportSchema, parseUserId } from '@nessie/schemas'
import { deepWaterSystemAttribution } from '../../src/run/deepwater-ledger-call.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'
import { ensureProjectDocumentsSpace } from '@nessie/knowledge'
import { prepareDeepWaterSource, consumeDeepWaterSource } from '../../src/control/deepwater-source-authority.js'
import { seedWatchFixture } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'
import { storeDeepWaterArtifacts } from '../../src/control/deepwater-report-import.js'
import { createCommitAckLostFixture } from './completion-commit-ack-fixture.js'

runDatabaseTest('DeepWater consumes its original bound source without mirrors or HTTP under locks', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  assert.equal(await fixture.prisma.organizationMember.count({ where: { organizationId: run.organizationId } }), 0)
  assert.equal(await fixture.prisma.teamMember.count({ where: { teamId: run.teamId } }), 0)
  const prepared = await prepareDeepWaterSource(fixture.deps, run)
  assert.ok(prepared?.sourceAuthority)
  const requests = fixture.authorityRequests()
  assert.ok(requests > 0)
  await fixture.prisma.$transaction(tx => consumeDeepWaterSource(tx, prepared.sourceAuthority!))
  assert.equal(fixture.authorityRequests(), requests, 'no HTTP under the write lock')
  await assert.rejects(fixture.prisma.productIntegrationRun.update({ where: { id: run.id },
    data: { authorityActorContext: {} } }), /immutable/i)
  await fixture.prisma.productIntegrationRun.update({ where: { id: run.id }, data: { connectorId: null } })
  await assert.rejects(fixture.prisma.$transaction(tx => consumeDeepWaterSource(tx, prepared.sourceAuthority!)))
})

runDatabaseTest('a revoked original stays held despite a healthy successor login', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  const identity = fixture.sourceActor.actionContext.uoaIdentity!
  await fixture.prisma.uoaAssuranceCredential.update({ where: { id: identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  const successor = await fixture.successorActor()
  assert.notEqual(successor.actionContext.uoaIdentity?.assuranceCredentialId, identity.assuranceCredentialId)
  assert.equal(await prepareDeepWaterSource(fixture.deps, run), null)
  assert.equal((await fixture.read(run.id)).deliveryBlockedReason, 'requester_identity_changed')
})

runDatabaseTest('knowledge provisioning consumes the same source inside its write transaction', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  const prepared = await prepareDeepWaterSource(fixture.deps, run)
  assert.ok(prepared?.sourceAuthority)
  await fixture.prisma.uoaAssuranceCredential.update({
    where: { id: fixture.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  const count = () => fixture.prisma.knowledgeSpace.count({ where: { projectId: fixture.ids.project } })
  const before = await count()
  await assert.rejects(ensureProjectDocumentsSpace(fixture.prisma, {
    organizationId: run.organizationId, projectId: fixture.ids.project, actorId: fixture.ids.requester,
    consumeAuthority: tx => consumeDeepWaterSource(tx, prepared.sourceAuthority!),
  }))
  assert.equal(await count(), before)
})

runDatabaseTest('an unavailable original source defers without adopting a new source', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  fixture.authorityUnavailable(true)
  await assert.rejects(prepareDeepWaterSource(fixture.deps, run),
    (error: unknown) => error instanceof Error && 'authorityStatus' in error && error.authorityStatus === 'unavailable')
  assert.equal((await fixture.read(run.id)).deliveryBlockedReason, null)
  fixture.authorityUnavailable(false)
  assert.ok((await prepareDeepWaterSource(fixture.deps, run))?.sourceAuthority)
})

runDatabaseTest('an owner cancel carries independent custody and pins the queued action before dispatch', async t => {
  const fixture = await seedWatchFixture(true)
  let ownerAuthority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>> | undefined
  let ownerId: string | undefined
  t.after(async () => {
    await ownerAuthority?.cleanup()
    if (ownerId) await fixture.prisma.user.deleteMany({ where: { id: ownerId } })
    await fixture.cleanup()
  })
  const run = await fixture.insert('agent')
  const owner = await fixture.prisma.user.create({ data: { uoaSub: `owner-${randomUUID()}`,
    email: null, displayName: null } })
  ownerId = owner.id
  ownerAuthority = await createUoaWorkerAuthorityFixture(fixture.prisma, {
    organizationId: run.organizationId, teamId: run.teamId, users: [owner],
  })
  ownerAuthority.setRole(owner.id, 'owner')
  const identity = ownerAuthority.identity(owner.id)
  const sourceActor = await ownerAuthority.prepare({ ...fixture.sourceActor,
    actor: { actorId: owner.id, actorType: 'user', roles: [] },
    actionContext: { ...fixture.sourceActor.actionContext,
      effectiveUserId: parseUserId(owner.id), uoaIdentity: identity },
  })
  await fixture.attach(run.id, { id: `rs_${randomUUID().replaceAll('-', '')}`, status: 'running',
    title: null, errorCode: null, brief: null, turn: null })
  const actionId = randomUUID()
  const started = await fixture.prisma.$transaction(tx => beginDeepWaterPersonAction(tx, { job: {
    organizationId: run.organizationId, runId: run.id, actionId, sourceActor,
    actor: { userId: owner.id, role: 'owner', identity: { subject: identity.subject,
      organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion! } },
    action: { kind: 'cancel' },
  } }))
  assert.equal(started.kind, 'started')
  const queued = await fixture.prisma.queueJob.findUniqueOrThrow({ where: {
    idempotencyKey: `deep-water-brief-action:${run.id}:${actionId}` } })
  const payload = DeepWaterBriefActionJobPayloadSchema.parse(queued.payload)
  await fixture.prisma.uoaAssuranceCredential.update({
    where: { id: fixture.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  const scoped = await prepareDeepWaterSource({ ...fixture.deps,
    humanAuthorityAdmission: ownerAuthority.admission }, await fixture.read(run.id), payload)
  assert.ok(scoped?.sourceAuthority)
  assert.deepEqual(deepWaterSystemAttribution(run, { systemComponent: 'deep-water.owner-cancel',
    identity: payload.actor.identity, userId: owner.id, sourceActor }).uoaIdentity, identity)
  const requests = ownerAuthority.requestCount()
  await fixture.prisma.$transaction(tx => consumeDeepWaterSource(tx, scoped.sourceAuthority!, true))
  assert.equal(ownerAuthority.requestCount(), requests)
  await fixture.prisma.queueJob.update({ where: { id: queued.id }, data: {
    payload: { ...JSON.parse(JSON.stringify(queued.payload)), action: { kind: 'reply', message: 'changed' } },
  } })
  await assert.rejects(fixture.prisma.$transaction(tx => consumeDeepWaterSource(tx, scoped.sourceAuthority!, true)))
})

runDatabaseTest('inert Ledger addressing and a healthy product link cannot mint UOA authority', async t => {
  const fixture = await seedWatchFixture()
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  await fixture.prisma.productAccountLink.create({ data: {
    organizationId: run.organizationId, userId: fixture.ids.requester, productSlug: 'deep-water',
    status: 'linked', uoaSub: fixture.identity.subject, uoaTokenVersion: fixture.identity.tokenVersion,
    activeOrgId: fixture.identity.organizationId, activeTeamId: fixture.identity.teamId,
  } })
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem', type: 'pkcs8' }).toString()
  let delegated = 0
  const signer = createLedgerIdentityService({ prisma: fixture.prisma,
    settings: { authBaseUrl: 'https://93.184.216.34', clientSecret: 'fixture',
      configUrl: 'https://nessie.test/config', sourceDomain: 'nessie.test', kid: 'deepwater-original',
      ledgerAudience: 'https://ledger.example', privateKeyPem },
    fetchImpl: async () => { delegated++; throw new Error('No delegation is authorized') },
  })
  const attribution = deepWaterSystemAttribution(run, { systemComponent: 'deep-water.delivery',
    identity: fixture.identity })
  assert.equal(attribution.uoaIdentity, undefined)
  await assert.rejects(signer.requestHeaders(attribution, { requireUoaIdentity: true }),
    (error: unknown) => error instanceof LedgerIdentityError && error.code === 'LEDGER_UOA_IDENTITY_REQUIRED')
  assert.equal(delegated, 0)
})


runDatabaseTest('a stale action missing its source cannot settle the current healthy queued action', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('person')
  const actionId = run.scopeState!.pendingAction!.actionId
  const queued = await fixture.prisma.queueJob.findUniqueOrThrow({ where: {
    idempotencyKey: `deep-water-brief-action:${run.id}:${actionId}` } })
  const current = DeepWaterBriefActionJobPayloadSchema.parse(queued.payload)
  const stale = { ...current }
  delete stale.sourceActor
  assert.equal(await prepareDeepWaterSource(fixture.deps, run, stale), null)
  assert.equal((await fixture.read(run.id)).scopeState?.pendingAction?.actionId, actionId)
  assert.equal((await fixture.read(run.id)).scopeState?.pendingAction?.error, null)
  await fixture.prisma.queueJob.update({ where: { id: queued.id },
    data: { payload: JSON.parse(JSON.stringify(stale)) } })
  assert.equal(await prepareDeepWaterSource(fixture.deps, run, stale), null)
  const held = await fixture.read(run.id)
  assert.equal(held.scopeState?.pendingAction?.error?.code, 'identity_required',
    'only the matching source-less queued action is settled')
})

for (const existingReport of [false, true]) {
  runDatabaseTest(`withdrawal during artifact storage cleans only its unrecorded file (existing=${existingReport})`, async t => {
    const fixture = await seedWatchFixture(true)
    t.after(() => fixture.cleanup())
    let run = await fixture.insert('agent')
    let priorId: string | null = null
    if (existingReport) {
      const attachment = await fixture.prisma.attachment.create({ data: {
        organizationId: run.organizationId, kind: 'file', mime: 'text/markdown', filename: 'recorded.md',
        sizeBytes: 4n, storageKey: `test/${randomUUID()}` } })
      priorId = attachment.id
      await fixture.prisma.productIntegrationRun.update({ where: { id: run.id },
        data: { reportFileId: priorId } })
      run = await fixture.read(run.id)
    }
    const scoped = await prepareDeepWaterSource(fixture.deps, run)
    assert.ok(scoped?.sourceAuthority)
    const storedIds: string[] = []
    const removedIds: string[] = []
    const files = fixture.deps.fileService
    const report = LedgerResearchReportSchema.parse({ report_markdown: '# Report', references: [], depth: 'light',
      started_at: '2026-10-01T09:00:00.000Z', completed_at: '2026-10-01T10:00:00.000Z', truncated: false,
      title: 'Report', report_kind: 'full' })
    await assert.rejects(storeDeepWaterArtifacts({ ...scoped, fileService: { ...files,
      store: async input => {
        const result = await files.store(input)
        storedIds.push(result.attachment.id)
        await fixture.prisma.uoaAssuranceCredential.update({
          where: { id: fixture.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId },
          data: { revokedAt: new Date() } })
        return result
      },
      delete: async (...args) => { removedIds.push(args[0]); return files.delete(...args) },
    } }, run, { report, projectId: fixture.ids.project }))
    assert.equal(storedIds.length, 1)
    assert.deepEqual(removedIds, storedIds)
    assert.equal(await fixture.prisma.attachment.count({ where: { id: { in: storedIds } } }), 0)
    assert.equal((await fixture.read(run.id)).reportFileId, priorId)
    if (priorId) assert.ok(await fixture.prisma.attachment.findUnique({ where: { id: priorId } }))
  })
}


runDatabaseTest('artifact cleanup waits for an uncertain receipt commit and preserves its recorded file', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('agent')
  const scoped = await prepareDeepWaterSource(fixture.deps, run)
  assert.ok(scoped?.sourceAuthority)
  const fault = createCommitAckLostFixture(fixture.prisma, 1)
  const storedIds: string[] = []
  const removedIds: string[] = []
  const files = fixture.deps.fileService
  const report = LedgerResearchReportSchema.parse({ report_markdown: '# Report', references: [], depth: 'light',
    started_at: '2026-10-01T09:00:00.000Z', completed_at: '2026-10-01T10:00:00.000Z', truncated: false,
    title: 'Report', report_kind: 'full' })
  await assert.rejects(storeDeepWaterArtifacts({ ...scoped, prisma: fault.prisma, fileService: { ...files,
    store: async input => {
      const result = await files.store(input)
      storedIds.push(result.attachment.id)
      return result
    },
    delete: async (...args) => { removedIds.push(args[0]); return files.delete(...args) },
  } }, run, { report, projectId: fixture.ids.project }), /lost COMMIT acknowledgement/)
  assert.equal(storedIds.length, 1)
  assert.deepEqual(removedIds, [])
  assert.equal((await fixture.read(run.id)).reportFileId, storedIds[0])
  assert.ok(await fixture.prisma.attachment.findUnique({ where: { id: storedIds[0] } }))
  assert.equal(fault.topLevelDecisionReads, 0, 'readback waits under the original receipt row lock')
})
