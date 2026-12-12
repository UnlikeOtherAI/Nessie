import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceDraftInventorySchema, FinanceDraftRecordSchema } from '@nessie/schemas'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip

dbTest('draft HTTP inventory and stable detail survive CRM denial with exact money and separate permission', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const first = f.request(); const second = f.request('record-2', '50')
  assert.equal((await f.save(first)).statusCode, 200)
  assert.equal((await f.save(second)).statusCode, 200)
  const home = await f.app.inject({ url: '/api/v1/finance/drafts' })
  assert.equal(home.statusCode, 200)
  const inventory = FinanceDraftInventorySchema.parse(home.json().data)
  assert.deepEqual(new Set(inventory.drafts.map(row => row.id)), new Set([first.draftId, second.draftId]))
  assert.equal(inventory.financialMeaning, 'draft_intent_only')
  const query = new URLSearchParams({ authorityBindingId: f.reference.authorityBindingId,
    nativeObjectId: f.reference.nativeObjectId, nativeRecordId: f.reference.nativeRecordId })
  const filtered = await f.app.inject({ url: '/api/v1/finance/drafts?' + query })
  assert.deepEqual(filtered.json().data.drafts.map((row: { id: string }) => row.id), [first.draftId])
  const calls = f.calls.length
  f.state.mode = 'denied'
  const detail = await f.app.inject({ url: '/api/v1/finance/drafts/' + first.draftId })
  assert.equal(detail.statusCode, 200)
  const record = FinanceDraftRecordSchema.parse(detail.json().data)
  assert.equal(record.revision, 1); assert.equal(record.preview?.grossAmount, '120.00')
  assert.equal(record.referenceObservations[0]?.recordVersion, '4')
  assert.deepEqual(record.referenceObservations[0]?.reference, first.content.billTo.reference)
  assert.equal(record.content.billTo.commercial.legalName?.value, 'Accepted document name')
  assert.equal(record.validation.issueReadiness, 'unavailable')
  assert.equal(f.calls.length, calls, 'retained content never attempts a current CRM read')
  const saveDenied = await f.save({ ...first, key: randomUUID(), expectedRevision: 1 })
  assert.equal(saveDenied.statusCode, 403, 'global CRM refusal retains its access-denied meaning')
  assert.equal(saveDenied.json().error.code, 'FINANCE_CLIENT_DENIED')
  assert.equal(saveDenied.json().error.details.state, 'denied')
  const replay = await f.save(first)
  assert.equal(replay.statusCode, 200); assert.equal(replay.json().data.replayed, true)
  const receipt = await f.app.inject({ url: '/api/v1/finance/drafts/receipts/' + first.key })
  assert.equal(receipt.statusCode, 200)
  assert.equal(receipt.json().data.receipt.operationId, record.lastSavedReceipt.operationId)
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/finance/drafts/' + first.draftId + '/issue',
    headers: f.headers, payload: {} })).statusCode, 404, 'no issue route exists')
  await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
    data: { effect: 'deny' } })
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + first.draftId })).statusCode, 403)
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts' })).statusCode, 403)
})

dbTest('principal grants and live selected team never inherit owner, admin or ambient project reach', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); assert.equal((await f.save(body)).statusCode, 200)
  const original = f.state.actor
  f.state.actor = { ...original, actor: { ...original.actor, roles: ['owner'] },
    tenant: { ...original.tenant, teamId: f.sibling.id },
    actionContext: { ...original.actionContext, uoaTeamRoles: { [f.team.externalTeamId!]: 'member' } } }
  const before = f.calls.length
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId })).statusCode, 403)
  assert.equal(f.calls.length, before)
  assert.equal((await f.save(body)).statusCode, 403)
  assert.equal(f.calls.length, before, 'foreign write scope performs no source read')
  f.state.actor = original
  const other = await f.prisma.user.create({ data: { uoaSub: 'draft-other-' + randomUUID(), superAdmin: true } })
  f.state.actor = { ...original, actor: { ...original.actor, actorId: other.id, roles: ['admin'] },
    actionContext: { ...original.actionContext,
      uoaIdentity: { ...original.actionContext.uoaIdentity!, subject: other.uoaSub! } } }
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId })).statusCode, 403)
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/receipts/' + body.key })).statusCode, 403)
  f.state.actor = { ...original, tenant: { ...original.tenant, projectId: randomUUID() } }
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId })).statusCode, 200)
  const edit = f.grants.find(rule => rule.action === 'edit')!
  await f.prisma.policyRule.update({ where: { id: edit.id }, data: { effect: 'deny' } })
  assert.equal((await f.save({ ...body, key: randomUUID(), expectedRevision: 1 })).statusCode, 403)
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId })).statusCode, 200)
})

dbTest('evidence needs Finance and original source rights at every delivery; no persistent storage URLs', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  assert.notEqual(f.team.projectId, f.sibling.projectId, 'Source holders must have distinct owning teams')
  const own = await f.linkedFile(); const sibling = await f.linkedFile(f.sibling.id)
  const body = f.request()
  body.content.evidence = [{ attachmentId: sibling.attachment.id, purpose: 'supporting' }]
  assert.equal((await f.save(body)).statusCode, 404)
  body.content.evidence = [{ attachmentId: own.attachment.id, purpose: 'supporting' }]
  assert.equal((await f.save(body)).statusCode, 200)
  const path = '/api/v1/finance/drafts/' + body.draftId + '/files/' + own.attachment.id
  const metadataPath = path + '/metadata'
  const metadata = await f.app.inject({ url: metadataPath })
  assert.equal(metadata.statusCode, 200)
  assert.deepEqual(metadata.json().data, { id: own.attachment.id, filename: 'commercial-evidence.txt',
    mime: 'text/plain', sizeBytes: '14' })
  assert.equal(metadata.headers['cache-control'], 'private, no-store')
  assert.equal(f.byteReads(), 0, 'metadata does not acquire bytes or a signed URL')
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId
    + '/files/' + sibling.attachment.id + '/metadata' })).statusCode, 404)
  const allowed = await f.app.inject({ url: path })
  assert.equal(allowed.statusCode, 200); assert.equal(allowed.body, 'document bytes')
  assert.equal(allowed.headers.location, undefined); assert.equal(allowed.headers['cache-control'], 'private, no-store')
  assert.equal(f.byteReads(), 1)
  await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } })
  assert.equal((await f.app.inject({ url: path })).statusCode, 404)
  assert.equal((await f.app.inject({ url: metadataPath })).statusCode, 404)
  assert.equal(f.byteReads(), 1, 'denied source never reaches FileService')
  const pending = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
    uploaderId: f.state.actor.actor.actorId, kind: 'file', mime: 'text/plain', filename: 'pending.txt',
    sizeBytes: 1n, storageKey: 'fixture/' + randomUUID() } })
  const bare = f.request(); bare.content.evidence = [{ attachmentId: pending.id, purpose: 'source_document' }]
  assert.equal((await f.save(bare)).statusCode, 404, 'pending upload has no representable selected-team holder')
  assert.equal((await f.app.inject({ url: '/api/v1/finance/drafts/' + body.draftId })).statusCode, 200,
    'file denial does not erase retained commercial evidence')
  await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
    data: { effect: 'deny' } })
  assert.equal((await f.app.inject({ url: metadataPath })).statusCode, 403)
  assert.equal((await f.app.inject({ url: path })).statusCode, 403)
})

dbTest('draft action visibility uses current explicit grants and survives CRM denial without widening scope', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const path = '/api/v1/finance/drafts/capabilities'
  const before = f.calls.length
  f.state.mode = 'denied'
  const allowed = await f.app.inject({ url: path })
  assert.equal(allowed.statusCode, 200)
  assert.deepEqual(allowed.json().data, { contractVersion: 1, organizationId: f.org.id, teamId: f.team.id,
    actions: { create: true, edit: true, revoke: true } })
  await f.prisma.policyRule.updateMany({ where: { id: { in: f.grants.filter(rule =>
    ['create', 'edit', 'revoke'].includes(rule.action)).map(rule => rule.id) } }, data: { effect: 'deny' } })
  const viewOnly = await f.app.inject({ url: path })
  assert.equal(viewOnly.statusCode, 200)
  assert.deepEqual(viewOnly.json().data.actions, { create: false, edit: false, revoke: false },
    'Admin does not imply document actions')
  await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
    data: { effect: 'deny' } })
  assert.equal((await f.app.inject({ url: path })).statusCode, 403)
  assert.equal(f.calls.length, before, 'draft permission visibility does not read current CRM')
})
