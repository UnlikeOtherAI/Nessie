import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { MailboxSignatureSettingsSchema, SignatureOverviewSchema } from '@nessie/schemas'

import { registerEmailSignatureRoutes } from '../src/routes/email-signature.js'
import { registerUploadRoutes } from '../src/routes/uploads.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createAccountsHarness } from './accounts-harness.js'

/*
 * The company signature routes (docs/standards/email-signatures.md): any
 * member reads, an owner or admin edits, a person fills their own values,
 * saving the template publishes exactly the pictures it shows, and each
 * account's signature settings follow its mail-sync access rule.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')

databaseTest('signature template, fields, values and published pictures', async (t) => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-signature-'))
  const fileService = createFileService({ prisma, maxUploadBytes: 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  const h = await createAccountsHarness(prisma, (app, deps) =>
    registerEmailSignatureRoutes(app, { ...deps, fileService, config: { storage: {} } as RouteDeps['config'] }))
  const foreign = await prisma.organization.create({ data: { name: `signature-foreign-${Date.now()}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: foreign.id } }).catch(() => undefined)
    await h.close(); await prisma.$disconnect(); await rm(directory, { recursive: true, force: true })
  })
  const call = (method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    h.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) })

  // Any member reads; the first read seeds the default fields once.
  h.as('member')
  const first = SignatureOverviewSchema.parse((await call('GET', '/api/email-signature')).json().data)
  assert.equal(first.canManage, false)
  assert.deepEqual(first.fields.map((field) => field.key), ['POSITION', 'PHONE'])
  assert.equal((await call('PUT', '/api/email-signature/template', { bodyMarkdown: 'x' })).statusCode, 403)
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Mobile' })).statusCode, 403)

  // An owner or admin manages; a label becomes a key, taken keys are suffixed, builtins refused.
  h.as('admin')
  assert.equal(SignatureOverviewSchema.parse((await call('GET', '/api/email-signature')).json().data).canManage, true)
  const mobile = await call('POST', '/api/email-signature/fields', { label: 'Mobilní telefon' })
  assert.equal(mobile.statusCode, 201)
  assert.equal(mobile.json().data.key, 'MOBILNI_TELEFON')
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Mobilní telefon' })).json().data.key,
    'MOBILNI_TELEFON_2')
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Full name' })).statusCode, 400)
  const foreignField = await prisma.emailSignatureField.create({ data: { organizationId: foreign.id, key: 'X',
    label: 'X' } })
  assert.equal((await call('PATCH', `/api/email-signature/fields/${foreignField.id}`, { label: 'Y' })).statusCode, 404)
  assert.equal((await call('DELETE', `/api/email-signature/fields/${foreignField.id}`)).statusCode, 404)

  // Values: a person their own, an admin anyone's in the organisation, nobody's elsewhere.
  h.as('member')
  const own = `/api/email-signature/values/${h.ids.users.member}`
  assert.equal((await call('PUT', own, { values: { POSITION: 'Analyst', MOBILNI_TELEFON: '+420 1' } })).statusCode, 200)
  assert.deepEqual((await call('GET', own)).json().data.values, { MOBILNI_TELEFON: '+420 1', POSITION: 'Analyst' })
  assert.equal((await call('PUT', own, { values: { NOT_A_FIELD: 'x' } })).statusCode, 400)
  assert.equal((await call('GET', `/api/email-signature/values/${h.ids.users.other}`)).statusCode, 404)
  h.as('admin')
  assert.equal((await call('GET', own)).json().data.values.POSITION, 'Analyst')
  const outsider = await prisma.user.create({ data: { displayName: 'Out', email: `out-${Date.now()}@example.test` } })
  t.after(() => prisma.user.delete({ where: { id: outsider.id } }).then(() => undefined))
  assert.equal((await call('GET', `/api/email-signature/values/${outsider.id}`)).statusCode, 404)
  // Deleting a field deletes its values.
  assert.equal((await call('DELETE', `/api/email-signature/fields/${mobile.json().data.id}`)).statusCode, 204)
  assert.deepEqual((await call('GET', own)).json().data.values, { POSITION: 'Analyst' })

  // Saving publishes the template's own pictures; another organisation's never.
  const store = async (organizationId: string) => (await fileService.store({ organizationId,
    uploaderId: h.ids.users.admin, filename: 'logo.png', mime: 'image/png', body: Readable.from(PNG),
    attribution: { organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' } })).attachment
  const logo = await store(h.ids.organizationId)
  const theirs = await store(foreign.id)
  const withLogo = `![Logo](/api/attachments/${logo.id})\n{FULL_NAME}`
  assert.equal((await call('PUT', '/api/email-signature/template',
    { bodyMarkdown: `![x](/api/attachments/${theirs.id})` })).statusCode, 400)
  assert.equal((await call('PUT', '/api/email-signature/template', { bodyMarkdown: withLogo })).statusCode, 200)
  const published = await prisma.emailSignatureImage.findMany({ where: { organizationId: h.ids.organizationId } })
  assert.deepEqual(published.map((row) => row.attachmentId), [logo.id])

  // Served without a session; an unknown id is a plain 404.
  const image = await h.app.inject({ method: 'GET', url: `/api/email-signature/images/${published[0]!.id}` })
  assert.equal(image.statusCode, 200)
  assert.equal(image.headers['content-type'], 'image/png')
  assert.deepEqual(image.rawPayload, PNG)
  assert.equal((await h.app.inject({ method: 'GET',
    url: `/api/email-signature/images/${foreignField.id}` })).statusCode, 404)
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/email-signature/images/nope' })).statusCode, 404)

  // A template that no longer shows the picture unpublishes it.
  assert.equal((await call('PUT', '/api/email-signature/template', { bodyMarkdown: '{FULL_NAME}' })).statusCode, 200)
  assert.equal(await prisma.emailSignatureImage.count({ where: { organizationId: h.ids.organizationId } }), 0)
  assert.equal((await h.app.inject({ method: 'GET',
    url: `/api/email-signature/images/${published[0]!.id}` })).statusCode, 404)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    action: 'email.signature.template.updated' } }), 2)
})

databaseTest('account signature settings: readers read, managers write, validated contact', async (t) => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const url = (kind: string, id: string) => `/api/accounts/${kind}:${id}/signature`
  const write = (address: string, payload: unknown) => h.app.inject({ method: 'PUT', url: address,
    payload: payload as object })
  h.as('member')
  const personal = url('mailbox', h.ids.mailboxPersonal)
  assert.deepEqual(MailboxSignatureSettingsSchema.parse((await h.app.inject({ method: 'GET', url: personal }))
    .json().data), { enabled: false, agentIdentity: 'agent', contactUserId: null, agentSubtitle: null })
  const saved = await write(personal, { enabled: true, agentSubtitle: '  Support  ' })
  assert.equal(saved.statusCode, 200)
  assert.deepEqual(saved.json().data, { enabled: true, agentIdentity: 'agent', contactUserId: null,
    agentSubtitle: 'Support' })
  assert.equal((await write(url('comms', h.ids.comms), { enabled: true })).statusCode, 200)
  assert.equal((await write(url('comms', h.ids.commsOthers), { enabled: true })).statusCode, 404)
  // A team mailbox a member may read but not manage.
  const shared = url('mailbox', h.ids.mailboxShared)
  assert.equal((await h.app.inject({ method: 'GET', url: shared })).statusCode, 200)
  assert.equal((await write(shared, { enabled: true })).statusCode, 403)
  h.as('admin')
  assert.equal((await write(shared, { agentIdentity: 'person', contactUserId: h.ids.users.member })).statusCode, 200)
  const stranger = await prisma.user.create({ data: { displayName: 'S', email: `s-${Date.now()}@example.test` } })
  t.after(() => prisma.user.delete({ where: { id: stranger.id } }).then(() => undefined))
  assert.equal((await write(shared, { contactUserId: stranger.id })).statusCode, 400)
  assert.equal((await write(personal, { enabled: false })).statusCode, 404)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    action: 'mail.signature.settings.updated' } }), 3)
})

databaseTest('with a public asset URL, saving copies every picture to the store first and removes dropped ones after',
  async (t) => {
    const prisma = new PrismaClient()
    const directory = await mkdtemp(join(tmpdir(), 'nessie-signature-public-'))
    const real = createFileService({ prisma, maxUploadBytes: 1024 * 1024,
      storage: getStorage({ provider: 'filesystem', localPath: directory }) })
    // Two switches standing in for a store's permissions: one refuses the write
    // under public/ (an IAM policy), one refuses the anonymous read back (Block
    // Public Access). The probe reads the store's own bytes, as the public URL would.
    let refuse = false
    let anonymousReadable = true
    const fileService = { ...real, publishPublicObject: (...args: Parameters<typeof real.publishPublicObject>) =>
      refuse ? Promise.reject(new Error('AccessDenied')) : real.publishPublicObject(...args) }
    const base = 'https://assets.nessie.test/nessie'
    const probe = async (url: string) => {
      if (!anonymousReadable) return { status: 403, contentType: 'application/xml', bytes: 120 }
      const bytes = await readFile(join(directory, url.slice(base.length + 1))).catch(() => null)
      return bytes ? { status: 200, contentType: 'image/gif', bytes: bytes.length }
        : { status: 404, contentType: 'application/xml', bytes: 0 }
    }
    const h = await createAccountsHarness(prisma, (app, deps) => {
      const config = { storage: { publicAssetUrl: base } } as RouteDeps['config']
      registerEmailSignatureRoutes(app, { ...deps, fileService, config }, probe)
      registerUploadRoutes(app, { ...deps, fileService: real, config })
    })
    t.after(async () => {
      await prisma.publicObjectPublication.deleteMany({ where: { organizationId: h.ids.organizationId } })
      await h.close(); await prisma.$disconnect(); await rm(directory, { recursive: true, force: true })
    })
    h.as('admin')
    const organizationId = h.ids.organizationId
    const store = async (filename: string) => (await real.store({ organizationId, uploaderId: h.ids.users.admin,
      filename, mime: 'image/gif', body: Readable.from(Buffer.from(`GIF89a-${filename}`)),
      attribution: { organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' } })).attachment
    const [logo, banner] = [await store('logo.gif'), await store('banner.gif')]
    const keys = new Map<string, string>()
    const keyOf = (id: string) => keys.get(id)!
    const captureKeys = async () => {
      for (const row of await prisma.emailSignatureImage.findMany({ where: { organizationId } })) {
        assert.ok(row.publicKey)
        assert.match(row.publicKey, new RegExp('^public/email-signature/' + organizationId
          + '/[0-9a-f-]{36}/' + row.attachmentId + '[.]gif$'))
        keys.set(row.attachmentId, row.publicKey)
      }
    }
    const save = (bodyMarkdown: string) => h.app.inject({ method: 'PUT', url: '/api/email-signature/template',
      payload: { bodyMarkdown } })
    const publicKeys = async () => (await prisma.emailSignatureImage.findMany({ where: { organizationId },
      orderBy: { attachmentId: 'asc' } })).map((row) => [row.attachmentId, row.publicKey])

    assert.equal((await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)).statusCode, 200)
    await captureKeys()
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)], [banner.id, keyOf(banner.id)]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    assert.deepEqual(await readFile(join(directory, keyOf(banner.id))), Buffer.from('GIF89a-banner.gif'))
    // A published picture is not a pending upload its uploader can discard.
    assert.equal((await h.app.inject({ method: 'DELETE', url: `/api/attachments/${banner.id}` })).statusCode, 404)

    // A store that serves nothing anonymously (Block Public Access) never gets
    // linked: the save stands, every picture falls back to the API link, and
    // the unreadable copies are removed.
    anonymousReadable = false
    assert.equal((await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)).statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, null], [banner.id, null]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    await assert.rejects(stat(join(directory, keyOf(banner.id))), { code: 'ENOENT' })
    anonymousReadable = true

    // A store that refuses the write (an IAM policy without public/*) does not
    // block the save either: the template is saved and links through the API.
    refuse = true
    const refused = await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)
    assert.equal(refused.statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, null], [banner.id, null]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    refuse = false

    // Once the store works again a save publishes and links both copies.
    assert.equal((await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)).statusCode, 200)
    await captureKeys()
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)], [banner.id, keyOf(banner.id)]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))

    // Dropping the banner removes its public copy after the save, and its usage with it.
    assert.equal((await save(`![L](/api/attachments/${logo.id})`)).statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)]])
    await assert.rejects(stat(join(directory, keyOf(banner.id))), { code: 'ENOENT' })
    await stat(join(directory, keyOf(logo.id)))
    const publicUsage = await prisma.storageUsageEvent.aggregate({ _sum: { deltaBytes: true },
      where: { organizationId, operation: { in: ['store.public', 'delete.public'] } } })
    assert.equal(publicUsage._sum.deltaBytes, BigInt('GIF89a-logo.gif'.length))
  })
