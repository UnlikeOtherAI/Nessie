import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { beginDeepWaterPersonAction, createLedgerIdentityService, LedgerIdentityError } from '@nessie/runtime'
import { DeepWaterBriefActionJobPayloadSchema, parseUserId } from '@nessie/schemas'
import { deepWaterSystemAttribution } from '../../src/run/deepwater-ledger-call.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'
import { ensureProjectDocumentsSpace } from '@nessie/knowledge'
import { prepareDeepWaterSource, consumeDeepWaterSource } from '../../src/control/deepwater-source-authority.js'
import { seedWatchFixture } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'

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
