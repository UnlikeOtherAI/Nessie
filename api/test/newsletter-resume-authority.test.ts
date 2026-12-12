import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, NewsletterCampaignSchema, emptyNewsletterDocument } from '@nessie/schemas'
import { createNewsletterSendAuthority, readNewsletterSendAuthorization, loadNewsletterCampaign, newsletterCampaignView } from '@nessie/team-admin'
import { clientsNewsletterTools } from '../src/mcp/tools/clients-newsletter.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { resumeNewsletterCampaign } from '../src/services/comms/newsletter/resume.js'
import { createContactServiceDeps } from '../src/services/comms/contacts/deps.js'
import { crmRecord, stubCrm } from './comms-contacts-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'newsletter-resume-isolated-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

const fixture = async (t: test.TestContext, count = 18) => {
  const prisma = new PrismaClient()
  const proofIds = [randomUUID(), randomUUID()]
  const org = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const person = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Clients' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  t.after(async () => {
    const campaigns = await prisma.newsletterCampaign.findMany({ where: { organizationId: org.id },
      select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { OR: campaigns.map(c => ({ payload: { path: ['campaignId'], equals: c.id } })) } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.$disconnect()
  })
  let underLock = false
  const db = new Proxy(prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property, target)
    return async (use: Parameters<typeof target.$transaction>[0]) => {
      if (typeof use !== 'function') throw new Error('This fixture expects callback transactions')
      return target.$transaction(async tx => {
        underLock = true
        try { return await use(tx) } finally { underLock = false }
      })
    }
  } })
  const identity = { subject: person.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: proofIds[0]! }
  for (const id of proofIds) await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: id,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: 4, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', id) } })
  let recheckMs = 60_000
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL, init?: RequestInit) => {
      assert.equal(underLock, false, 'identity HTTP is outside transaction locks')
      const body = JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: body.assurance_ref, method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + recheckMs).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const actor = (proof: string) => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
      uoaIdentity: { ...identity, assuranceCredentialId: proof } } })
  const scope = { organizationId: org.id, teamId: team.id, userId: person.id }
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId: org.id, teamId: team.id,
    address: 'newsletter@test.invalid', label: 'Newsletter', username: 'newsletter', imapHost: 'mail.test.invalid',
    imapPort: 993, smtpHost: 'mail.test.invalid', smtpPort: 465, smtpSecurity: 'tls', status: 'active' } })
  const crm = stubCrm()
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: org.id, teamId: team.id,
    provider: 'deepcrm', connectionRef: 'fixture', externalOrgId: identity.organizationId, externalTeamId: identity.teamId } })
  const campaign = await prisma.newsletterCampaign.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Product campaign', content: emptyNewsletterDocument(), createdByUserId: person.id, sentByUserId: person.id, status: 'sending',
    senderConnectionId: mailbox.id, recipientCount: count, authorizationPause: 'required' } })
  const prepared = await prepareActorHumanAuthority(admission, actor(proofIds[0]!))
  assert.ok(prepared.actorContext)
  const epoch = await prisma.$transaction(tx => createNewsletterSendAuthority(tx, scope, { campaignId: campaign.id,
    actor: prepared.actorContext!, contentRevision: campaign.contentRevision, senderConnectionId: mailbox.id,
    previousEpochId: null, kind: 'initial' }))
  await prisma.newsletterCampaign.update({ where: { id: campaign.id }, data: { currentSendAuthorityId: epoch.id } })
  for (let i = 0; i < count; i++) {
    const recordId = `record-${i}`
    const email = `recipient-${i}@test.invalid`
    crm.records.set(recordId, crmRecord('deepcrm', recordId, { displayName: 'CRM customer', emails: [email] }))
    await prisma.newsletterRecipient.create({ data: { campaignId: campaign.id, organizationId: org.id, teamId: team.id,
      authorityId: authority.id, providerRecordId: recordId, email, name: 'CRM customer' } })
  }
  const get = crm.provider.get
  crm.provider.get = async id => { assert.equal(underLock, false, 'CRM HTTP is outside locks'); return get(id) }
  const contacts = createContactServiceDeps({ prisma: db, encryptionKeyRing: encryption, embeddingModel: null,
    deepCrm: { mcpUrl: 'https://crm.test/mcp', identity: null }, resolveProvider: async () => crm.provider })
  const input = { expectedEpochId: epoch.id, contentRevision: campaign.contentRevision,
    senderConnectionId: mailbox.id, senderAddress: mailbox.address }
  const resume = (reviewId?: string) => resumeNewsletterCampaign(contacts, admission, actor(proofIds[1]!), scope,
    campaign.id, { ...input, ...(reviewId ? { reviewId } : {}) })
  return { prisma, org, team, person, mailbox, campaign, epoch, admission, crm, proofIds, scope, input, resume,
    contacts, actor, authority, setRecheckMs: (value: number) => { recheckMs = value } }
}

dbTest('explicit current-person confirmation replaces only the remaining newsletter authority', async t => {
  const f = await fixture(t)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofIds[0]! }, data: { revokedAt: new Date() } })
  const old = await f.prisma.newsletterSendAuthorityEpoch.findUniqueOrThrow({ where: { id: f.epoch.id } })
  assert.equal((await readNewsletterSendAuthorization(f.prisma, f.scope, f.campaign.id)).status, 'required')
  const first = await f.resume()
  assert.equal(first.complete, false)
  assert.equal(first.checked, 16)
  assert.equal((await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } }))
    .currentSendAuthorityId, f.epoch.id, 'checking alone does not publish permission')
  const final = await f.resume(first.reviewId)
  assert.equal(final.complete, true)
  const current = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } })
  assert.notEqual(current.currentSendAuthorityId, f.epoch.id)
  assert.equal(current.authorizationPause, null)
  const successor = await f.prisma.newsletterSendAuthorityEpoch.findUniqueOrThrow({
    where: { id: current.currentSendAuthorityId! } })
  assert.equal(successor.previousEpochId, f.epoch.id)
  assert.deepEqual((await f.prisma.newsletterSendAuthorityEpoch.findUniqueOrThrow({
    where: { id: f.epoch.id } })).actorContext,
    old.actorContext)
  await assert.rejects(f.prisma.newsletterSendAuthorityEpoch.update({ where: { id: f.epoch.id },
    data: { userId: randomUUID() } }))
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.equal((await f.prisma.user.findUniqueOrThrow({ where: { id: f.person.id } })).email, null)
  const jobs = await f.prisma.queueJob.findMany({ where: { payload: { path: ['campaignId'], equals: f.campaign.id } } })
  assert.equal(jobs.length, 1)
  assert.equal((jobs[0]!.payload as { authorityEpochId: string }).authorityEpochId, successor.id)
  // No authorization field is added to the older strict campaign wire.
  const wire = newsletterCampaignView(await loadNewsletterCampaign(f.prisma, f.scope, f.campaign.id))
  assert.equal(NewsletterCampaignSchema.safeParse(wire).success, true)
  assert.equal('authorizationPause' in wire, false)
})

dbTest('CRM changes and replacement sign-in alone cannot finish a partially reviewed send', async t => {
  const f = await fixture(t)
  const first = await f.resume()
  f.crm.hidden.add('record-0')
  await f.prisma.commsCrmAuthority.update({ where: { id: (await f.prisma.commsCrmAuthority.findFirstOrThrow({
    where: { teamId: f.team.id } })).id }, data: { connectionRef: 'replacement' } })
  await assert.rejects(f.resume(first.reviewId))
  const current = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } })
  assert.equal(current.currentSendAuthorityId, f.epoch.id)
  assert.equal(current.authorizationPause, 'required')
  assert.equal(await f.prisma.queueJob.count({ where: { payload: { path: ['campaignId'], equals: f.campaign.id } } }), 0)
})


dbTest('a first-admission deadline cannot be extended by later requests or a healthy proof', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = await fixture(t)
  f.setRecheckMs(5_000)
  const first = await f.resume()
  assert.equal(first.complete, false)
  await assert.rejects(f.prisma.newsletterResumeReview.update({ where: { id: first.reviewId },
    data: { admissionRecheckBy: new Date(Date.now() + 600_000) } }))
  t.mock.timers.tick(5_100)
  f.setRecheckMs(60_000)
  await assert.rejects(f.resume(first.reviewId), (error: unknown) => error instanceof Error
    && 'details' in error && typeof error.details === 'object' && error.details !== null
    && 'resumeReviewExpired' in error.details && error.details.resumeReviewExpired === true)
  assert.equal((await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } }))
    .currentSendAuthorityId, f.epoch.id)
  const restarted = await f.resume()
  assert.notEqual(restarted.reviewId, first.reviewId)
  assert.equal((await f.resume(restarted.reviewId)).complete, true)
})

dbTest('a warm display cache does not authorize a hidden CRM recipient', async t => {
  const f = await fixture(t, 2)
  await f.contacts.records.read(f.actor(f.proofIds[1]!), f.authority, ['record-0'])
  f.crm.hidden.add('record-0')
  await assert.rejects(f.resume())
  const current = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } })
  assert.equal(current.currentSendAuthorityId, f.epoch.id)
  assert.equal(current.authorizationPause, 'required')
  assert.equal(f.crm.calls.filter(call => call.method === 'get' && call.args === 'record-0').length, 2,
    'resume reads the exact CRM reference again instead of accepting its display cache')
})

dbTest('a changed mailbox source refuses a partial confirmation until the person restarts it', async t => {
  const f = await fixture(t)
  const first = await f.resume()
  await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
    data: { ownershipRevision: { increment: 1 } } })
  await assert.rejects(f.resume(first.reviewId))
  assert.equal((await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } }))
    .currentSendAuthorityId, f.epoch.id)
  const restarted = await f.resume()
  assert.equal((await f.resume(restarted.reviewId)).complete, true)
})


dbTest('another person’s private unattached mailbox cannot authorize or resume a newsletter', async t => {
  const f = await fixture(t, 2)
  const other = await f.prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  t.after(async () => {
    const cleanup = new PrismaClient()
    try { await cleanup.user.delete({ where: { id: other.id } }) } finally { await cleanup.$disconnect() }
  })
  await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
    data: { ownerUserId: other.id, teamId: null } })
  const prepared = await prepareActorHumanAuthority(f.admission, f.actor(f.proofIds[1]!))
  assert.ok(prepared.actorContext)
  await assert.rejects(f.prisma.$transaction(tx => createNewsletterSendAuthority(tx, f.scope, {
    campaignId: f.campaign.id, actor: prepared.actorContext!, contentRevision: f.campaign.contentRevision,
    senderConnectionId: f.mailbox.id, previousEpochId: f.epoch.id, kind: 'resume' })))
  await assert.rejects(f.resume())
  const held = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: f.campaign.id } })
  assert.equal(held.currentSendAuthorityId, f.epoch.id)
  assert.equal(held.authorizationPause, 'required')
  assert.equal(await f.prisma.newsletterSendAuthorityEpoch.count({ where: { campaignId: f.campaign.id } }), 1)
  await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
    data: { ownerUserId: null, teamId: f.team.id } })
  assert.equal((await f.resume()).complete, true, 'the permitted team mailbox can be explicitly confirmed after restoring its scope')
})

dbTest('newsletter MCP reads a bound team using live UOA membership and rejects revoked custody', async t => {
  const f = await fixture(t, 0)
  const context = {
    prisma: f.prisma, humanAuthority: f.admission, scopes: ['clients_read', 'clients_write'],
    actorContext: f.actor(f.proofIds[0]!),
  } satisfies Pick<McpToolContext, 'prisma' | 'humanAuthority' | 'scopes' | 'actorContext'>
  const tools = clientsNewsletterTools()
  const list = tools.find(tool => tool.name === 'nessie_newsletter_campaign_list')!
  const create = tools.find(tool => tool.name === 'nessie_newsletter_campaign_create')!
  const senders = tools.find(tool => tool.name === 'nessie_newsletter_settings_get')!
  const first = await list.run(context as McpToolContext, {}) as { campaigns: { id: string }[] }
  assert.ok(first.campaigns.some(campaign => campaign.id === f.campaign.id))
  const draft = await create.run(context as McpToolContext, { name: 'MCP draft' }) as { id: string; status: string }
  assert.equal(draft.status, 'draft')
  const savedDraft = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(savedDraft.createdByUserId, f.person.id)
  const listSenders = () =>
    senders.run(context as McpToolContext, { include: 'senders' }) as Promise<{ senders: { connectionId: string }[] }>
  assert.deepEqual((await listSenders()).senders.map(sender => sender.connectionId), [f.mailbox.id])
  const coworker = await f.prisma.user.create({ data: { uoaSub: randomUUID() } })
  t.after(async () => {
    const prisma = new PrismaClient()
    try { await prisma.user.delete({ where: { id: coworker.id } }) } finally { await prisma.$disconnect() }
  })
  await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
    data: { ownerUserId: coworker.id, teamId: null } })
  assert.deepEqual((await listSenders()).senders, [])
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofIds[0]! }, data: { revokedAt: new Date() } })
  for (const tool of [list, create, senders]) {
    assert.equal((await tool.run(context as McpToolContext, { name: 'Revoked draft' }) as { code: string }).code, 'NOT_IN_CLIENTS')
  }
})
