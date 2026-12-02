import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { executorCustodyHttpFixture } from './support/executor-custody-http-fixture.js'
import { mintPrivateAssignmentProof } from '../../packages/executor-manage/test/private-assignment-fixture.js'
import { executorCodingSessionResultScope } from '@nessie/schemas'
import { executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import { consumeExecutorPrivateSessionOwner, prepareExecutorPrivateSessionOwner } from '@nessie/executor-manage'

const custodyOf = (identity: unknown) => (identity as { assuranceCredentialId?: string } | null)?.assuranceCredentialId

if (!process.env.DATABASE_URL) throw new Error('ORIGINAL_CUSTODY_HTTP_REQUIRES_ISOLATED_DATABASE')

test('owning HTTP viewer route issues a finite signed lease and refuses replaced demand at publication', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start()
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    f.as(phone)
    const path = `/api/executors/${f.executorId}/coding-sessions/${started.sessionId}/view?conversation=1`
    const view = await f.app.inject({ method: 'GET', url: path })
    assert.equal(view.statusCode, 200, view.body)
    const offers = await f.report([])
    const scope = offers.requests[0]!.codingSessionAuthority!
    const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), commandId: scope.commandId,
      selectionDigest: executorCommandDigest(executorCodingSessionResultScope(scope)), kind: 'view', phase: 'execute',
      observedAt: new Date().toISOString(), requestNonce: randomUUID() }
    const checked = await f.app.inject({ method: 'POST', url: '/api/executor-daemon/session-authority',
      payload: { ...payload, signature: f.signControl('session_authority', payload) } })
    assert.equal(checked.statusCode, 200, checked.body)
    assert.equal(checked.json().data.purpose, 'read')
    assert.deepEqual(executorCodingSessionResultScope(checked.json().data.authority),
      executorCodingSessionResultScope(scope))
    const replaced = await f.app.inject({ method: 'GET', url: path })
    assert.equal(replaced.statusCode, 200, replaced.body)
    const publish = { ...payload, phase: 'publish', requestNonce: randomUUID(), observedAt: new Date().toISOString() }
    const refused = await f.app.inject({ method: 'POST', url: '/api/executor-daemon/session-authority',
      payload: { ...publish, signature: f.signControl('session_authority', publish) } })
    assert.notEqual(refused.statusCode, 200)
  } finally { await f.cleanup() }
})

test('real sessions HTTP/realtime admit the same owner on A0 and an unrelated phone A1, which also controls and confirms without replacing a live proof', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start()
    const original = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    const sameFamily = await f.app.inject({ method: 'POST', url: `/api/executors/${f.executorId}/owner-confirmation` })
    assert.equal(sameFamily.statusCode, 200, sameFamily.body)
    assert.deepEqual((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity,
      original.pairingUoaIdentity, 'a valid no-op confirmation preserves the captured carrier')
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    f.as(phone)
    const list = await f.app.inject({ method: 'GET', url: '/api/executor-sessions' })
    assert.equal(list.statusCode, 200, list.body)
    assert.deepEqual(list.json().data.map((row: { sessionId: string }) => row.sessionId), [started.sessionId])
    const view = await f.app.inject({ method: 'GET',
      url: `/api/executors/${f.executorId}/coding-sessions/${started.sessionId}/view?conversation=1` })
    assert.equal(view.statusCode, 200, view.body)
    assert.equal(view.json().data.canInteract, true, 'the owner controls from any live sign-in of their own')
    assert.equal(await f.delivery.canAccessExecutorSessionEvent({ organizationId: f.organizationId, teamId: f.teamId,
      userId: f.ownerId, uoaIdentity: phone.actionContext.uoaIdentity,
      executorId: f.executorId, sessionId: started.sessionId }), true)
    const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    const renewal = await f.app.inject({ method: 'POST', url: `/api/executors/${f.executorId}/owner-confirmation` })
    assert.equal(renewal.statusCode, 200, renewal.body)
    assert.deepEqual((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity,
      before.pairingUoaIdentity, 'a live proof from the current epoch is never replaced')
  } finally { await f.cleanup() }
})

test('People and prepared-confirmation HTTP really commit B Admin; retained A inventory/view/input/share/Close/realtime still deny', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start()
    const sharing = `/api/executors/${f.executorId}/sharing`
    const set = (userId: string, role: 'use' | 'admin') => f.app.inject({ method: 'PUT', url: sharing,
      payload: { teamId: f.teamId, change: { kind: 'person', userId, role } } })
    assert.equal((await set(f.adminId, 'admin')).statusCode, 200)
    const team = await f.app.inject({ method: 'PUT', url: sharing,
      payload: { teamId: f.teamId, change: { kind: 'team', enabled: true } } })
    assert.equal(team.statusCode, 200, team.body)
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const b = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false, subject: `B/${f.ownerId}` })
    const admin = await f.actorFor(f.adminId)
    f.as(admin)
    const direct = await set(f.ownerId, 'admin')
    assert.equal(direct.statusCode, 200, direct.body)
    const demoted = await set(f.ownerId, 'use')
    assert.equal(demoted.statusCode, 403, 'the pairing-owner administration floor remains enforced')
    await f.stepUpLink(admin)
    const continuation = await f.preparedRegrant(f.ownerId)
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: continuation } })).status, 'consumed')
    const grant = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { executorId_userId: {
      executorId: f.executorId, userId: f.ownerId,
    } } })
    assert.equal(grant.userUoaSubject, b.actionContext.uoaIdentity!.subject)
    assert.equal(grant.role, 'admin')
    assert.equal(grant.invalidatedAt, null, 'both grant entry points must complete their setup')
    f.as(b)
    assert.equal((await f.app.inject({ method: 'GET', url: `${sharing}?teamId=${f.teamId}` })).statusCode, 200)
    const list = await f.app.inject({ method: 'GET', url: '/api/executor-sessions' })
    assert.equal(list.statusCode, 200, list.body)
    assert.deepEqual(list.json().data, [])
    const base = `/api/executors/${f.executorId}/coding-sessions/${started.sessionId}`
    assert.equal((await f.app.inject({ method: 'GET', url: `${base}/view?conversation=1` })).statusCode, 404)
    assert.equal((await f.app.inject({ method: 'POST', url: `${base}/shares`,
      payload: { email: `${f.memberId}@uoa.test` } })).statusCode, 404)
    assert.equal((await f.app.inject({ method: 'POST', url: `${base}/actions`,
      payload: { id: randomUUID(), kind: 'interrupt' } })).statusCode, 404)
    assert.equal((await f.app.inject({ method: 'POST', url: `/api/executors/${f.executorId}/coding-sessions/close`,
      payload: { sessionId: started.sessionId, ownerKey: f.ownerKey } })).statusCode, 403)
    assert.equal(await f.delivery.canAccessExecutorSessionEvent({ organizationId: f.organizationId, teamId: f.teamId,
      userId: f.ownerId, uoaIdentity: b.actionContext.uoaIdentity,
      executorId: f.executorId, sessionId: started.sessionId }), false)
    const retained = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal(retained.generationId, original.generationId)
    assert.equal(retained.ownerUoaSubject, original.ownerUoaSubject)
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally { await f.cleanup() }
})

test('explicit same-family same-human owner renewal succeeds through HTTP after original expiry and audits without moving history', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start()
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const related = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: true })
    await f.raw.uoaAssuranceCredential.update({ where: { id: original.originalAssuranceCredentialId },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    f.as(related)
    const confirmed = await f.app.inject({ method: 'POST', url: `/api/executors/${f.executorId}/owner-confirmation` })
    assert.equal(confirmed.statusCode, 200, confirmed.body)
    const machine = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.equal((machine.pairingUoaIdentity as { assuranceCredentialId?: string }).assuranceCredentialId,
      related.actionContext.uoaIdentity!.assuranceCredentialId)
    assert.equal((await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } }))
      .generationId, original.generationId)
    assert.equal((await f.raw.executorHostSession.findUniqueOrThrow({ where: { executorId_sessionId: {
      executorId: f.executorId, sessionId: started.sessionId,
    } } })).ownerKey, f.ownerKey)
    assert.equal(await f.raw.auditLog.count({ where: { organizationId: f.organizationId,
      action: 'executor.owner_confirmed', resourceId: f.executorId } }), 1)
  } finally { await f.cleanup() }
})

test('a pruned pairing proof recovers with one Confirm from a new sign-in of the owner, never another person', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const started = await f.start()
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    await f.raw.uoaAssuranceCredential.delete({ where: { id: original.originalAssuranceCredentialId } })
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    const path = `/api/executors/${f.executorId}/owner-confirmation`
    f.as(await f.actorFor(f.memberId))
    assert.equal((await f.app.inject({ method: 'POST', url: path })).statusCode, 404, 'another person never confirms')
    f.as(phone)
    const detail = await f.app.inject({ method: 'GET', url: `/api/executors/${f.executorId}` })
    assert.equal(detail.statusCode, 200, detail.body)
    assert.equal(detail.json().data.ownerConfirmationNeeded, true, 'the owner is told to confirm')
    const confirmed = await f.app.inject({ method: 'POST', url: path })
    assert.equal(confirmed.statusCode, 200, confirmed.body)
    const machine = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.equal(custodyOf(machine.pairingUoaIdentity), phone.actionContext.uoaIdentity!.assuranceCredentialId)
    const control = await prepareExecutorPrivateSessionOwner(f.prisma, phone, f.executorId)
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, control))?.generationId,
      original.generationId, 'control returns in the same owner generation, with no new pairing')
    assert.equal((await f.app.inject({ method: 'GET',
      url: `/api/executors/${f.executorId}/coding-sessions/${started.sessionId}/view?conversation=1` }))
      .json().data.canInteract, true)
    assert.equal(await f.raw.auditLog.count({ where: { organizationId: f.organizationId,
      action: 'executor.owner_confirmed', resourceId: f.executorId } }), 1)
  } finally { await f.cleanup() }
})

test('with grants available, Confirm swaps the new sign-in proof for the computer grant and revokes the one it replaced', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const config = f.deps.config as unknown as { api: Record<string, unknown> }
    config.api.publicUrl = 'https://api.nessie.test'
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    await f.raw.uoaAssuranceCredential.update({ where: { id: original.originalAssuranceCredentialId },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    f.as(phone)
    const path = `/api/executors/${f.executorId}/owner-confirmation`
    assert.equal((await f.app.inject({ method: 'POST', url: path })).statusCode, 200)
    const first = custodyOf((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity)!
    const grant = await f.raw.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: first } })
    assert.equal(grant.kind, 'agent_grant', 'the computer now holds its own grant, not the sign-in')
    assert.equal(grant.subject, phone.actionContext.uoaIdentity!.subject)
    const issued = f.grantCalls.find(call => call.path === '/auth/agent-grants')
    assert.equal(issued?.body.connection_id, f.executorId, 'the grant names the computer as its connection')
    const control = await prepareExecutorPrivateSessionOwner(f.prisma, phone, f.executorId)
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, control))?.generationId,
      original.generationId)
    // UOA later refuses the grant (the worker's renewal revokes it); the owner confirms once more.
    await f.raw.uoaAssuranceCredential.update({ where: { id: first }, data: { revokedAt: new Date() } })
    assert.equal((await f.app.inject({ method: 'POST', url: path })).statusCode, 200)
    const second = custodyOf((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity)
    assert.notEqual(second, first)
    assert.equal((await f.raw.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: second! } })).kind, 'agent_grant')
    assert.ok(f.grantCalls.some(call => call.path.endsWith('/revoke')), 'the replaced grant is revoked in UOA')
  } finally { await f.cleanup() }
})

test('legacy ownership without a captured subject cannot be confirmed or adopted from its new inventory row', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const legacy = await f.raw.executor.create({ data: { organizationId: f.organizationId, scopeKind: 'private',
      pairingOwnerUserId: f.ownerId, pairingTeamId: f.externalTeamId,
      label: 'Unproven retained connection' } })
    const sessionId = randomUUID(), ownerKey = `sha256:${'f'.repeat(64)}`
    await f.raw.executorHostSession.create({ data: { executorId: legacy.id, sessionId, ownerKey,
      title: 'Original retained history', agent: 'codex', root: 'original/path', status: 'idle',
      reportedAt: new Date(), requestedUntil: new Date(0) } })
    const confirmation = await f.app.inject({ method: 'POST', url: `/api/executors/${legacy.id}/owner-confirmation` })
    assert.equal(confirmation.statusCode, 401, confirmation.body)
    assert.equal(await f.raw.executorPrivateSessionOwner.count({ where: { executorId: legacy.id } }), 0)
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: { executorId: legacy.id } }), 0)
    const retained = await f.raw.executorHostSession.findUniqueOrThrow({ where: { executorId_sessionId: {
      executorId: legacy.id, sessionId,
    } } })
    assert.equal(retained.ownerKey, ownerKey)
    assert.equal(retained.root, 'original/path')
    assert.equal((await f.app.inject({ method: 'GET',
      url: `/api/executors/${legacy.id}/coding-sessions/${sessionId}/view?conversation=1` })).statusCode, 404)
  } finally { await f.cleanup() }
})

test('owner confirmation enrolls future sessions on an older computer without adopting retained history', async () => {
  const f = await executorCustodyHttpFixture()
  try {
    const legacy = await f.raw.executor.create({ data: { organizationId: f.organizationId,
      pairingOwnerUserId: f.ownerId, pairingTeamId: f.externalTeamId,
      pairingUoaIdentity: f.owner.actionContext.uoaIdentity,
      scopeKind: 'private', label: 'Existing computer' } })
    const sessionId = randomUUID()
    await f.raw.executorHostSession.create({ data: { executorId: legacy.id, sessionId, ownerKey: f.ownerKey,
      title: 'Retained session', root: 'work', agent: 'codex', status: 'idle',
      reportedAt: new Date(), requestedUntil: new Date(0) } })
    const path = `/api/executors/${legacy.id}/owner-confirmation`
    f.as(await f.actorFor(f.memberId))
    assert.equal((await f.app.inject({ method: 'POST', url: path })).statusCode, 404)
    const current = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    f.as(current)
    const confirmed = await f.app.inject({ method: 'POST', url: path })
    assert.equal(confirmed.statusCode, 200, confirmed.body)
    const owner = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: legacy.id } })
    assert.equal(owner.originalAssuranceCredentialId, current.actionContext.uoaIdentity!.assuranceCredentialId)
    assert.equal(owner.ownerUoaSubject, current.actionContext.uoaIdentity!.subject)
    assert.ok(await prepareExecutorPrivateSessionOwner(f.prisma, current, legacy.id),
      'the newly enrolled owner can prepare future session control')
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: { executorId: legacy.id } }), 0)
    assert.equal((await f.app.inject({ method: 'GET',
      url: `/api/executors/${legacy.id}/coding-sessions/${sessionId}/view?conversation=1` })).statusCode, 404)
    assert.equal((await f.app.inject({ method: 'POST', url: path })).statusCode, 200)
    assert.deepEqual(await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: legacy.id } }), owner)
  } finally { await f.cleanup() }
})
