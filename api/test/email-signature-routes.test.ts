import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { signOutgoingMail } from '@nessie/team-admin'
import { DEFAULT_SIGNATURE_DESIGN, MailboxSignatureSettingsSchema,
  SIGNATURE_PICTURE_UPLOAD_MAX_BYTES, SignatureCatalogSchema, SignatureOverviewSchema } from '@nessie/schemas'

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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGPQiJ31X8Ii6j8ADyYDyATuBpsAAAAASUVORK5CYII=',
  'base64')

databaseTest('signature template, fields, values and published pictures', async (t) => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-signature-'))
  const fileService = createFileService({ prisma, maxUploadBytes: 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  let coverageReads = 0
  let coverageUnavailable = false
  const signatureDb = prisma.$extends({ query: { mailboxConnection: { findMany({ args, query }) {
    coverageReads += 1
    if (coverageUnavailable) throw new Error('Mailbox directory unavailable')
    return query(args)
  } } } }) as unknown as PrismaClient
  const h = await createAccountsHarness(prisma, (app, deps) =>
    registerEmailSignatureRoutes(app, { ...deps, prisma: signatureDb, fileService,
      config: { storage: {} } as RouteDeps['config'] }))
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
  assert.equal(first.coverage, null)
  assert.equal(coverageReads, 0)
  assert.deepEqual(first.fields.map((field) => field.key), ['POSITION', 'PHONE'])
  assert.equal((await call('PUT', '/api/email-signature/template',
    { bodyMarkdown: 'x', design: DEFAULT_SIGNATURE_DESIGN, applyToAll: true })).statusCode, 403)
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Mobile' })).statusCode, 403)

  // An owner or admin manages; a label becomes a key, taken keys are suffixed, builtins refused.
  h.as('admin')
  assert.equal(SignatureOverviewSchema.parse((await call('GET', '/api/email-signature')).json().data).canManage, true)
  assert.equal(coverageReads, 1)
  const mobile = await call('POST', '/api/email-signature/fields', { label: 'Mobilní telefon' })
  assert.equal(mobile.statusCode, 201)
  assert.equal(mobile.json().data.key, 'MOBILNI_TELEFON')
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Mobilní telefon' })).json().data.key,
    'MOBILNI_TELEFON_2')
  assert.equal((await call('POST', '/api/email-signature/fields', { label: 'Full name' })).statusCode, 400)
  const foreignField = { id: randomUUID() }
  await prisma.operationReceipt.upsert({
    where: { scopeKind_scopeId_operationKey: {
      scopeKind: 'email_signature_template', scopeId: 'org', operationKey: foreign.id,
    } },
    create: {
      scopeKind: 'email_signature_template', scopeId: 'org', operationKey: foreign.id,
      organizationId: foreign.id,
      payload: { organizationId: foreign.id, bodyMarkdown: '', applyToAll: true, design: null,
        fields: [{ id: foreignField.id, key: 'X', label: 'X', position: 0, createdAt: new Date().toISOString() }] },
    },
    update: {
      payload: { organizationId: foreign.id, bodyMarkdown: '', applyToAll: true, design: null,
        fields: [{ id: foreignField.id, key: 'X', label: 'X', position: 0, createdAt: new Date().toISOString() }] },
    },
  })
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
  await prisma.organization.update({ where: { id: h.ids.organizationId }, data: { stripImageMetadata: false } })
  const logo = await store(h.ids.organizationId)
  const banner = await store(h.ids.organizationId)
  await prisma.attachment.update({ where: { id: banner.id }, data: { width: 900, height: 300 } })
  const theirs = await store(foreign.id)
  const oversized = await store(h.ids.organizationId)
  await prisma.attachment.update({ where: { id: oversized.id },
    data: { sizeBytes: BigInt(SIGNATURE_PICTURE_UPLOAD_MAX_BYTES + 1) } })
  const rejected = await call('PUT', '/api/email-signature/template', {
    bodyMarkdown: `![Large logo](/api/attachments/${oversized.id})`, design: null, applyToAll: false,
  })
  assert.equal(rejected.statusCode, 413)
  assert.equal(rejected.json().error.code, 'SIGNATURE_PICTURE_TOO_LARGE')
  const withLogo = `![Logo](/api/attachments/${logo.id})\n{FULL_NAME}`
  assert.equal((await call('PUT', '/api/email-signature/template',
    { bodyMarkdown: '', applyToAll: true, design: { ...DEFAULT_SIGNATURE_DESIGN,
      logo: { attachmentId: theirs.id, width: 100, link: null } } })).statusCode, 400)
  const design = { ...DEFAULT_SIGNATURE_DESIGN, logo: { attachmentId: logo.id, width: 100, link: null },
    banner: { attachmentId: banner.id, description: 'News', link: null } }
  const savedTemplate = await call('PUT', '/api/email-signature/template', {
    bodyMarkdown: withLogo, design, applyToAll: false,
  })
  assert.equal(savedTemplate.statusCode, 200)
  assert.deepEqual(savedTemplate.json().data.design, design)
  const published = await prisma.emailSignatureImage.findMany({ where: { organizationId: h.ids.organizationId } })
  assert.deepEqual(new Set(published.map((row) => row.attachmentId)), new Set([logo.id, banner.id]))
  const publishedLogo = published.find((row) => row.attachmentId === logo.id)!
  const publishedBanner = published.find((row) => row.attachmentId === banner.id)!
  assert.equal(publishedLogo.width, 2)
  assert.equal(publishedLogo.height, 1)
  assert.equal(publishedBanner.width, 900)
  assert.equal(publishedBanner.height, 300)
  assert.deepEqual((await call('GET', '/api/email-signature')).json().data.coverage, { addresses: 1, signing: 0 })
  await prisma.operationReceipt.create({ data: {
    scopeKind: 'mailbox_signature_setting', scopeId: 'mailbox', operationKey: h.ids.mailboxShared,
    organizationId: h.ids.organizationId,
    payload: { enabled: true, organizationId: h.ids.organizationId, mailboxKind: 'mailbox',
      mailboxId: h.ids.mailboxShared, agentIdentity: 'agent', contactUserId: null, agentSubtitle: null, updatedById: null },
  } })
  assert.deepEqual((await call('GET', '/api/email-signature')).json().data.coverage, { addresses: 1, signing: 1 })
  coverageUnavailable = true
  const withoutCount = await call('GET', '/api/email-signature')
  assert.equal(withoutCount.statusCode, 200)
  const overview = SignatureOverviewSchema.parse(withoutCount.json().data)
  assert.equal(overview.coverage, null)
  assert.equal(overview.template.bodyMarkdown, withLogo)
  coverageUnavailable = false

  // An installed admin that sends only the details keeps the existing settings and image URLs.
  h.as('owner')
  const legacySave = await call('PUT', '/api/email-signature/template', { bodyMarkdown: '{FULL_NAME}' })
  assert.equal(legacySave.statusCode, 200)
  assert.equal(legacySave.json().data.bodyMarkdown, '{FULL_NAME}')
  assert.deepEqual(legacySave.json().data.design, design)
  assert.equal(legacySave.json().data.applyToAll, false)
  assert.deepEqual(new Set((await prisma.emailSignatureImage.findMany({
    where: { organizationId: h.ids.organizationId },
  })).map(({ id }) => id)), new Set([publishedLogo.id, publishedBanner.id]))

  // Served without a session; an unknown id is a plain 404.
  const image = await h.app.inject({ method: 'GET', url: `/api/email-signature/images/${publishedLogo.id}` })
  assert.equal(image.statusCode, 200)
  assert.equal(image.headers['content-type'], 'image/png')
  assert.deepEqual(image.rawPayload, PNG)
  assert.equal((await h.app.inject({ method: 'GET',
    url: `/api/email-signature/images/${foreignField.id}` })).statusCode, 404)
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/email-signature/images/nope' })).statusCode, 404)

  // A shared picture stays published until the last template stops using it.
  h.as('admin')
  const named = await call('POST', '/api/email-signature/templates', { scope: 'organization',
    template: { name: 'With logo', design: null, bodyMarkdown: withLogo } })
  assert.equal(named.statusCode, 201)
  h.as('owner')
  assert.equal((await call('PUT', `/api/email-signature/templates/${named.json().data.id}`,
    { name: 'Kept logo', design: null, bodyMarkdown: withLogo })).statusCode, 200)
  assert.equal((await call('PUT', '/api/email-signature/template',
    { bodyMarkdown: '{FULL_NAME}', design: null, applyToAll: false })).statusCode, 200)
  assert.equal(await prisma.emailSignatureImage.count({ where: { organizationId: h.ids.organizationId } }), 1)
  assert.equal((await h.app.inject({ method: 'GET',
    url: `/api/email-signature/images/${publishedLogo.id}` })).statusCode, 200)
  assert.equal((await call('DELETE', `/api/email-signature/templates/${named.json().data.id}`)).statusCode, 204)
  assert.equal((await h.app.inject({ method: 'GET',
    url: `/api/email-signature/images/${publishedLogo.id}` })).statusCode, 404)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    action: 'email.signature.template.updated' } }), 3)
})

databaseTest('named signatures enforce scope and appear on the selecting person’s email', async (t) => {
  const prisma = new PrismaClient()
  let selectedTeam: string | undefined
  const h = await createAccountsHarness(prisma, (app, deps) => registerEmailSignatureRoutes(app, {
    ...deps, requireActorContext: (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      return actor && selectedTeam ? { ...actor, tenant: { ...actor.tenant, teamId: selectedTeam } } : actor
    },
  }))
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const { organizationId, team, users } = h.ids
  const existing = await prisma.team.findUniqueOrThrow({ where: { id: team }, select: { projectId: true } })
  const otherTeam = await prisma.team.create({ data: { projectId: existing.projectId, name: 'Other team' } })
  await prisma.teamMember.createMany({ data: [
    { teamId: team, userId: users.other }, { teamId: otherTeam.id, userId: users.other },
  ] })
  const base = '/api/email-signature'
  const write = (method: 'POST' | 'PUT', path: string, payload: object) => h.app.inject({
    method, url: base + path, payload,
  })
  const del = (id: string) => h.app.inject({ method: 'DELETE', url: base + '/templates/' + id })
  const catalog = async () => SignatureCatalogSchema.parse(
    (await h.app.inject({ method: 'GET', url: base + '/catalog' })).json().data)
  const content = (name: string) => ({ name, bodyMarkdown: name + ' — {FULL_NAME}', design: null })
  const create = (scope: 'organization' | 'team', name: string) =>
    write('POST', '/templates', { scope, template: content(name) })
  const choose = (signatureId: string | null) => write('PUT', '/choice', { signatureId })

  h.as('admin')
  assert.equal((await write('PUT', '/template', { bodyMarkdown: 'Default — {FULL_NAME}', design: null })).statusCode, 200)
  const shared = await create('organization', 'Company')
  assert.equal(shared.statusCode, 201)
  const sharedId = shared.json().data.id
  h.as('member')
  assert.equal((await create('team', 'Support')).statusCode, 403)
  await prisma.teamMember.update({ where: { teamId_userId: { teamId: team, userId: users.member } },
    data: { role: 'admin' } })
  assert.equal((await catalog()).canManageTeam, true)
  assert.equal((await create('organization', 'Refused')).statusCode, 403)
  assert.equal((await del(sharedId)).statusCode, 403)
  assert.equal((await write('PUT', '/templates/' + sharedId, content('Refused'))).statusCode, 403)
  const added = await create('team', 'Support')
  assert.equal(added.statusCode, 201)
  const teamSignature = added.json().data.id
  assert.equal((await write('PUT', '/templates/' + teamSignature, content('Support team'))).statusCode, 200)
  assert.equal((await catalog()).canManageOrganization, false)

  h.as('other')
  assert.deepEqual((await catalog()).templates.map(({ name }) => name), ['Company', 'Support team'])
  assert.equal((await choose(teamSignature)).statusCode, 200)
  const signed = (teamId: string, userId: string, include?: boolean) => signOutgoingMail(prisma, {
    organizationId, teamId, kind: 'mailbox', mailboxId: h.ids.mailboxShared, address: 'support@example.test',
    author: { kind: 'person', userId, include }, body: 'Hello', mediaAuthority: 'refuse',
  })
  assert.match((await signed(team, users.other)).text, /Support team — other /)
  assert.match((await signed(team, users.member)).text, /Default — member /)
  assert.equal((await signed(team, users.other, false)).text, 'Hello')
  selectedTeam = otherTeam.id
  assert.deepEqual((await catalog()).templates.map(({ id }) => id), [sharedId])
  assert.equal((await choose(teamSignature)).statusCode, 404)
  assert.equal((await choose(sharedId)).statusCode, 200)
  assert.match((await signed(otherTeam.id, users.other)).text, /Company — other /)
  h.as('admin')
  assert.equal((await del(teamSignature)).statusCode, 404)
  selectedTeam = team
  assert.equal((await del(teamSignature)).statusCode, 204)
  h.as('other')
  assert.equal((await catalog()).signatureId, null)
  assert.match((await signed(team, users.other)).text, /Default — other /)
  assert.match((await signed(otherTeam.id, users.other)).text, /Company — other /)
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
    .json().data), { enabled: true, source: 'company', canManage: true, agentIdentity: 'agent',
    contactUserId: null, agentSubtitle: null })
  const saved = await write(personal, { enabled: true, agentSubtitle: '  Support  ' })
  assert.equal(saved.statusCode, 200)
  assert.deepEqual(saved.json().data, { enabled: true, source: 'address', canManage: true, agentIdentity: 'agent', contactUserId: null,
    agentSubtitle: 'Support' })
  const tplKey = { scopeKind_scopeId_operationKey: {
    scopeKind: 'email_signature_template', scopeId: 'org', operationKey: h.ids.organizationId,
  } }
  await prisma.operationReceipt.create({ data: {
    scopeKind: 'email_signature_template', scopeId: 'org', operationKey: h.ids.organizationId,
    organizationId: h.ids.organizationId,
    payload: { organizationId: h.ids.organizationId, bodyMarkdown: '', applyToAll: false, design: null, fields: [] },
  } })
  const reset = await write(personal, { enabled: null })
  assert.equal(reset.statusCode, 200)
  assert.deepEqual(reset.json().data, { enabled: false, source: 'company', canManage: true, agentIdentity: 'agent',
    contactUserId: null, agentSubtitle: 'Support' })
  const settingsKey = { scopeKind_scopeId_operationKey: {
    scopeKind: 'mailbox_signature_setting', scopeId: 'mailbox', operationKey: h.ids.mailboxPersonal,
  } }
  const settingPayload = (await prisma.operationReceipt.findUniqueOrThrow({ where: settingsKey })).payload as { enabled?: unknown }
  assert.equal(settingPayload.enabled, null)
  assert.equal((await write(url('comms', h.ids.comms), { enabled: true })).statusCode, 200)
  assert.equal((await write(url('comms', h.ids.commsOthers), { enabled: true })).statusCode, 404)
  // A team mailbox a member may read but not manage.
  const shared = url('mailbox', h.ids.mailboxShared)
  assert.equal((await h.app.inject({ method: 'GET', url: shared })).statusCode, 200)
  assert.equal((await write(shared, { enabled: true })).statusCode, 403)
  h.as('admin')
  const identityWrite = await write(shared, { agentIdentity: 'person', contactUserId: h.ids.users.member })
  assert.equal(identityWrite.statusCode, 200)
  assert.equal(identityWrite.json().data.source, 'company')
  const curTpl = (await prisma.operationReceipt.findUniqueOrThrow({ where: tplKey })).payload as Record<string, unknown>
  await prisma.operationReceipt.update({ where: tplKey, data: { payload: { ...curTpl, applyToAll: true } } })
  const follows = (await h.app.inject({ method: 'GET', url: shared })).json().data
  assert.equal(follows.enabled, true)
  assert.equal(follows.source, 'company')
  assert.equal(follows.contactUserId, h.ids.users.member)
  const stranger = await prisma.user.create({ data: { displayName: 'S', email: `s-${Date.now()}@example.test` } })
  t.after(() => prisma.user.delete({ where: { id: stranger.id } }).then(() => undefined))
  assert.equal((await write(shared, { contactUserId: stranger.id })).statusCode, 400)
  assert.equal((await write(personal, { enabled: false })).statusCode, 404)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: h.ids.organizationId,
    action: 'mail.signature.settings.updated' } }), 4)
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
      await h.close(); await prisma.$disconnect(); await rm(directory, { recursive: true, force: true })
    })
    h.as('admin')
    const organizationId = h.ids.organizationId
    const store = async (filename: string) => (await real.store({ organizationId, uploaderId: h.ids.users.admin,
      filename, mime: 'image/gif', body: Readable.from(Buffer.from(`GIF89a-${filename}`)),
      attribution: { organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' } })).attachment
    const [logo, banner] = [await store('logo.gif'), await store('banner.gif')]
    const keyOf = (id: string) => `public/email-signature/${organizationId}/${id}.gif`
    const save = (bodyMarkdown: string) => h.app.inject({ method: 'PUT', url: '/api/email-signature/template',
      payload: { bodyMarkdown, design: null, applyToAll: false } })
    const publicKeys = async () => (await prisma.emailSignatureImage.findMany({ where: { organizationId },
      orderBy: { attachmentId: 'asc' } })).map((row) => [row.attachmentId, row.publicKey])

    assert.equal((await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)).statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)], [banner.id, keyOf(banner.id)]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    assert.deepEqual(await readFile(join(directory, keyOf(banner.id))), Buffer.from('GIF89a-banner.gif'))
    const overview = () => h.app.inject({ method: 'GET', url: '/api/email-signature' })
    assert.equal((await overview()).json().data.images.find((image: { attachmentId: string }) =>
      image.attachmentId === banner.id).publicUrl, `${base}/${keyOf(banner.id)}`)
    // A published picture is not a pending upload its uploader can discard.
    assert.equal((await h.app.inject({ method: 'DELETE', url: `/api/attachments/${banner.id}` })).statusCode, 404)

    // A store that serves nothing anonymously (Block Public Access) never gets
    // linked: the save stands, every picture falls back to the API link, and
    // the unreadable copies are removed.
    anonymousReadable = false
    assert.equal((await save(`![L](/api/attachments/${logo.id}) ![B](/api/attachments/${banner.id})`)).statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, null], [banner.id, null]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    assert.ok((await overview()).json().data.images.every((image: { publicUrl?: string }) => !image.publicUrl))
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
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)], [banner.id, keyOf(banner.id)]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))

    const setBanner = await h.app.inject({ method: 'PUT', url: '/api/email-signature/template',
      payload: { bodyMarkdown: `![L](/api/attachments/${logo.id})`, design: { ...DEFAULT_SIGNATURE_DESIGN,
        banner: { attachmentId: banner.id, link: null, description: '' } } } })
    assert.equal(setBanner.statusCode, 200)
    const legacy = await h.app.inject({ method: 'PUT', url: '/api/email-signature/template',
      payload: { bodyMarkdown: `Regards\n![L](/api/attachments/${logo.id})` } })
    assert.equal(legacy.statusCode, 200)
    assert.equal(legacy.json().data.design.banner.attachmentId, banner.id)
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)], [banner.id, keyOf(banner.id)]]
      .sort((a, b) => a[0]!.localeCompare(b[0]!)))
    await stat(join(directory, keyOf(banner.id)))

    // Dropping the banner removes its public copy after the save, and its usage with it.
    assert.equal((await save(`![L](/api/attachments/${logo.id})`)).statusCode, 200)
    assert.deepEqual(await publicKeys(), [[logo.id, keyOf(logo.id)]])
    await assert.rejects(stat(join(directory, keyOf(banner.id))), { code: 'ENOENT' })
    await stat(join(directory, keyOf(logo.id)))
    const publicUsage = await prisma.storageUsageEvent.aggregate({ _sum: { deltaBytes: true },
      where: { organizationId, operation: { in: ['store.public', 'delete.public'] } } })
    assert.equal(publicUsage._sum.deltaBytes, BigInt('GIF89a-logo.gif'.length))
  })
