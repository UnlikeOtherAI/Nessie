import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { FinanceDraftEvidenceQuerySchema, FinanceDraftEvidencePageSchema } from '@nessie/schemas'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const queryFor = (file: { id: string; messageId: string | null }) => FinanceDraftEvidenceQuerySchema.parse({
  requestId: randomUUID(), source: { kind: 'message', id: file.messageId }, attachmentIds: [file.id],
})
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const holdInventory = (prisma: PrismaClient, fail = false) => {
  const entering = gate(), resume = gate()
  let once = true
  const db = new Proxy(prisma, { get(target, property) {
    if (property === 'attachment') return new Proxy(target.attachment, { get(delegate, method) {
      const value = Reflect.get(delegate, method)
      if (method === 'findMany') return async (...args: unknown[]) => {
        const result = await Reflect.apply(value, delegate, args)
        if (once) {
          once = false; entering.release(); await resume.promise
          if (fail) throw Error('private storage diagnostic')
        }
        return result
      }
      return typeof value === 'function' ? value.bind(delegate) : value
    } })
    const value = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  return { db, entering, resume }
}

dbTest('bounded evidence API lists current metadata without bytes, URLs or ambient project narrowing', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), input = queryFor(own.attachment)
  f.state.actor = { ...f.state.actor, tenant: { ...f.state.actor.tenant, projectId: randomUUID() } }
  const response = await f.app.inject({ method: 'POST', url: '/api/v1/finance/drafts/evidence/query',
    headers: f.headers, payload: input })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  const page = FinanceDraftEvidencePageSchema.parse(response.json().data)
  assert.equal(page.requestId, input.requestId)
  assert.deepEqual(page.scope, { organizationId: f.org.id, teamId: f.team.id, actorId: f.state.actor.actor.actorId })
  assert.deepEqual(page.files, [{ id: own.attachment.id, filename: own.attachment.filename,
    mime: own.attachment.mime, sizeBytes: '14' }])
  assert.equal(page.total, 1); assert.equal(page.coverage, 'provided_source_files')
  assert.equal(f.byteReads(), 0)
  assert.equal(JSON.stringify(page).includes('fixture/'), false)
  assert.equal('nextCursor' in page, false); assert.equal('withheldCount' in page, false)
  const bad = await f.app.inject({ method: 'POST', url: '/api/v1/finance/drafts/evidence/query',
    headers: f.headers, payload: { ...input, organizationId: randomUUID() } })
  assert.equal(bad.statusCode, 400)
  const noOrigin = await f.app.inject({ method: 'POST', url: '/api/v1/finance/drafts/evidence/query', payload: input })
  assert.equal(noOrigin.statusCode, 403)
})

dbTest('A/B/C selected-team holders and private messages have no org-admin evidence shortcut', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const project = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Third evidence team' } })
  const third = await f.prisma.team.create({ data: { projectId: project.id } })
  const a = await f.linkedFile(), b = await f.linkedFile(f.sibling.id), c = await f.linkedFile(third.id)
  f.human.state.role = 'owner'; f.state.actor = await f.human.admit()
  assert.equal((await f.drafts.evidence(f.state.actor, queryFor(a.attachment))).files.length, 1)
  for (const file of [b, c]) {
    const page = await f.drafts.evidence(f.state.actor, queryFor(file.attachment))
    assert.deepEqual(page.files, []); assert.equal(page.total, 0)
  }
  await f.prisma.channel.update({ where: { id: a.channel.id }, data: { visibility: 'private' } })
  assert.deepEqual((await f.drafts.evidence(f.state.actor, queryFor(a.attachment))).files, [])
  assert.equal(f.byteReads(), 0)
})

dbTest('hidden filename search and paging depend only on authorised source files; duplicate names retain exact IDs', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), hidden = await f.linkedFile(f.sibling.id)
  await f.prisma.attachment.update({ where: { id: hidden.attachment.id }, data: { filename: 'SECRET-invoice.txt' } })
  const ids = [own.attachment.id]
  for (let n = 0; n < 12; n++) {
    const file = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
      messageId: own.attachment.messageId, filename: 'duplicate.txt', mime: 'text/plain', kind: 'file',
      sizeBytes: BigInt(n + 1), storageKey: 'fixture/' + randomUUID() } })
    ids.push(file.id)
  }
  const input = { ...queryFor(own.attachment), attachmentIds: ids, pageSize: 10 as const }
  const before = await f.drafts.evidence(f.state.actor, input)
  const withHidden = { ...input, attachmentIds: [...ids, hidden.attachment.id, randomUUID()] }
  const after = await f.drafts.evidence(f.state.actor, withHidden)
  assert.deepEqual(after, before, 'Hidden/missing candidates cannot change derived output')
  assert.deepEqual((await f.drafts.evidence(f.state.actor, { ...withHidden, search: 'SECRET' })).files, [])
  for (const search of ['', 'SECRET', 'not-present']) for (const page of [0, 1]) {
    const privatePage = await f.drafts.evidence(f.state.actor, { ...queryFor(hidden.attachment), search, page })
    assert.deepEqual(privatePage.files, []); assert.equal(privatePage.total, 0)
  }
  const page2 = await f.drafts.evidence(f.state.actor, { ...withHidden, page: 1 })
  assert.equal(page2.total, 13)
  assert.deepEqual(new Set([...before.files, ...page2.files].map(file => file.id)), new Set(ids))
  const exact = ids[8]!
  const selected = await f.drafts.evidence(f.state.actor, { ...input, attachmentIds: [exact], page: 0 })
  assert.equal(selected.files[0]?.id, exact)
  assert.equal(selected.files[0]?.filename, 'duplicate.txt')
  const wrongSource = await f.drafts.evidence(f.state.actor, { ...input,
    source: { kind: 'message', id: randomUUID() } })
  assert.deepEqual(wrongSource.files, []); assert.equal(wrongSource.total, 0)
})

dbTest('bare uploads and KB references remain unavailable even to their uploader', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), ids = []
  for (const knowledgePageId of [null, randomUUID()]) {
    const file = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
      uploaderId: f.state.actor.actor.actorId, knowledgePageId, filename: 'withheld.txt', mime: 'text/plain',
      kind: 'file', sizeBytes: 1n, storageKey: 'fixture/' + randomUUID() } })
    ids.push(file.id)
    const body = f.request(); body.content.evidence = [{ attachmentId: file.id, purpose: 'supporting' }]
    await assert.rejects(f.drafts.save(f.state.actor, body), { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  }
  const page = await f.drafts.evidence(f.state.actor, { ...queryFor(own.attachment), attachmentIds: ids })
  assert.deepEqual(page.files, []); assert.equal(page.total, 0); assert.equal(f.byteReads(), 0)
})

dbTest('Finance View retirement masks held metadata success and protected errors', async t => {
  for (const fail of [false, true]) {
    const f = await createFinanceDraftFixture(); t.after(f.close)
    const own = await f.linkedFile(), held = holdInventory(f.prisma, fail)
    const service = createFinanceDraftService({ ...f.deps, prisma: held.db })
    const pending = assert.rejects(service.evidence(f.state.actor, queryFor(own.attachment)),
      { code: 'FINANCE_DRAFT_POLICY_DENIED' })
    await held.entering.promise
    try {
      await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
        data: { effect: 'deny' } })
    } finally { held.resume.release() }
    await pending
  }
})

dbTest('source retirement during a held list removes names and counts before delivery', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), held = holdInventory(f.prisma)
  const service = createFinanceDraftService({ ...f.deps, prisma: held.db })
  const pending = service.evidence(f.state.actor, queryFor(own.attachment))
  await held.entering.promise
  try { await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } }) }
  finally { held.resume.release() }
  const page = await pending
  assert.deepEqual(page.files, []); assert.equal(page.total, 0); assert.equal(f.byteReads(), 0)
})

dbTest('selection is a reference only; save and byte acquisition recheck source ACL', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), input = queryFor(own.attachment), body = f.request()
  const page = await f.drafts.evidence(f.state.actor, input)
  body.content.evidence = [{ attachmentId: page.files[0]!.id, purpose: 'supporting' }]
  await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } })
  await assert.rejects(f.drafts.save(f.state.actor, body), { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'public' } })
  await f.drafts.save(f.state.actor, body)
  const stream = Readable.from(['withheld'])
  const files = { openStream: async () => {
    await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } })
    return { attachment: own.attachment, stream }
  } } as unknown as FileService
  const service = createFinanceDraftService({ ...f.deps, fileService: files })
  await assert.rejects(service.file(f.state.actor, body.draftId, own.attachment.id), { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  assert.equal(stream.destroyed, true)
  assert.deepEqual((await f.drafts.evidence(f.state.actor, input)).files, [])
})

dbTest('policy and original authority expiry retire a held metadata response', async t => {
  for (const retirement of ['policy', 'expiry']) {
    const f = await createFinanceDraftFixture(); t.after(f.close)
    const own = await f.linkedFile(), held = holdInventory(f.prisma)
    const service = createFinanceDraftService({ ...f.deps, prisma: held.db })
    const pending = assert.rejects(service.evidence(f.state.actor, queryFor(own.attachment)),
      { code: retirement === 'policy' ? 'FINANCE_DRAFT_POLICY_DENIED' : 'FINANCE_DRAFT_AUTHORITY_UNAVAILABLE' })
    await held.entering.promise
    try {
      if (retirement === 'policy') await f.prisma.policyRule.delete({ where: { id: f.grants.find(rule => rule.action === 'view')!.id } })
      else f.human.state.now = Date.now() + 120000
    } finally { held.resume.release() }
    try { await pending } finally { f.human.state.now = null }
  }
})

const readStream = async (stream: Readable) => {
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}
dbTest('pre-link bytes require the exact current holder independently of a saved draft link', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), holder = queryFor(own.attachment).source
  const path = '/api/v1/finance/drafts/evidence/message/' + holder.id + '/files/' + own.attachment.id
  const wrong = await f.app.inject({ method: 'GET', url: path.replace(holder.id, randomUUID()) })
  assert.equal(wrong.statusCode, 404); assert.equal(f.byteReads(), 0)
  const deniedLinked = await f.app.inject({ method: 'GET',
    url: '/api/v1/finance/drafts/' + randomUUID() + '/files/' + own.attachment.id })
  assert.equal(deniedLinked.statusCode, 404); assert.equal(f.byteReads(), 0)
  const response = await f.app.inject({ method: 'GET', url: path + '?requestId=' + randomUUID() })
  assert.equal(response.statusCode, 200); assert.equal(response.body, 'document bytes')
  assert.equal(response.headers['cache-control'], 'private, no-store')
  assert.equal(response.headers.location, undefined)
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  const bad = await f.app.inject({ method: 'GET', url: path + '?requestId=not-a-uuid' })
  assert.equal(bad.statusCode, 400)
})

dbTest('same-name files preview independently and reopen the exact saved link without another byte store', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile()
  const other = await f.prisma.attachment.create({ data: { organizationId: f.org.id,
    messageId: own.attachment.messageId, filename: own.attachment.filename, mime: 'text/plain',
    kind: 'file', sizeBytes: 19n, storageKey: 'fixture/' + randomUUID() } })
  const payloads = new Map([[own.attachment.id, 'first exact content'], [other.id, 'second exact content']])
  const files = { openStream: async (id: string, organizationId: string) => ({
    attachment: await f.prisma.attachment.findFirstOrThrow({ where: { id, organizationId } }),
    stream: Readable.from([payloads.get(id)!]),
  }) } as unknown as FileService
  const service = createFinanceDraftService({ ...f.deps, fileService: files })
  const holder = queryFor(own.attachment).source
  for (const attachment of [own.attachment, other]) {
    const preview = await service.evidenceFile(f.state.actor, holder, attachment.id)
    assert.equal(await readStream(preview.stream), payloads.get(attachment.id))
  }
  const body = f.request(); body.content.evidence = [{ attachmentId: other.id, purpose: 'supporting' }]
  await f.drafts.save(f.state.actor, body)
  assert.deepEqual(await service.fileSource(f.state.actor, body.draftId, other.id), holder)
  assert.equal((await service.fileMetadata(f.state.actor, body.draftId, other.id)).sizeBytes, '19')
  const reopened = await service.file(f.state.actor, body.draftId, other.id)
  assert.equal(await readStream(reopened.stream), 'second exact content')
  await assert.rejects(service.fileSource(f.state.actor, body.draftId, own.attachment.id),
    { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
})

dbTest('pre-link acquisition refuses ACL withdrawal, holder replacement and wrong FileService identity', async t => {
  for (const reason of ['acl', 'holder', 'identity'] as const) {
    const f = await createFinanceDraftFixture(); t.after(f.close)
    const own = await f.linkedFile(), other = await f.linkedFile(), holder = queryFor(own.attachment).source
    const stream = Readable.from(['must not be delivered'])
    const files = { openStream: async () => {
      if (reason === 'acl') await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } })
      if (reason === 'holder') await f.prisma.attachment.update({ where: { id: own.attachment.id },
        data: { messageId: other.attachment.messageId } })
      return { attachment: reason === 'identity' ? other.attachment : own.attachment, stream }
    } } as unknown as FileService
    const service = createFinanceDraftService({ ...f.deps, fileService: files })
    await assert.rejects(service.evidenceFile(f.state.actor, holder, own.attachment.id),
      { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
    assert.equal(stream.destroyed, true, reason)
  }
})

dbTest('byte or metadata refusal preserves the saved link and Finance document', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), body = f.request()
  body.content.evidence = [{ attachmentId: own.attachment.id, purpose: 'supporting' }]
  await f.drafts.save(f.state.actor, body)
  const noBytes = createFinanceDraftService({ ...f.deps,
    fileService: { openStream: async () => null } as unknown as FileService })
  await assert.rejects(noBytes.file(f.state.actor, body.draftId, own.attachment.id),
    { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  assert.equal((await f.drafts.fileMetadata(f.state.actor, body.draftId, own.attachment.id)).id, own.attachment.id)
  await f.prisma.channel.update({ where: { id: own.channel.id }, data: { visibility: 'private' } })
  await assert.rejects(f.drafts.fileMetadata(f.state.actor, body.draftId, own.attachment.id),
    { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  await assert.rejects(f.drafts.fileSource(f.state.actor, body.draftId, own.attachment.id),
    { code: 'FINANCE_DRAFT_FILE_NOT_FOUND' })
  const retained = await f.drafts.get(f.state.actor, body.draftId)
  assert.deepEqual(retained.content.evidence, body.content.evidence)
  assert.equal(retained.revision, 1)
})

dbTest('current Finance withdrawal after byte acquisition destroys pre-link streams and keeps source evidence', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const own = await f.linkedFile(), stream = Readable.from(['must not be delivered'])
  const files = { openStream: async () => {
    await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
      data: { effect: 'deny' } })
    return { attachment: own.attachment, stream }
  } } as unknown as FileService
  const service = createFinanceDraftService({ ...f.deps, fileService: files })
  await assert.rejects(service.evidenceFile(f.state.actor, queryFor(own.attachment).source, own.attachment.id),
    { code: 'FINANCE_DRAFT_POLICY_DENIED' })
  assert.equal(stream.destroyed, true)
  assert.equal((await f.prisma.attachment.findFirstOrThrow({ where: { id: own.attachment.id } })).storageKey,
    own.attachment.storageKey)
})
