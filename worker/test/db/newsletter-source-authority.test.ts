import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  toEncryptionKeyRing } from '@nessie/runtime'
import { prepareNewsletterCampaignAuthority, stampAuthorizedNewsletterRecipient, loadNewsletterCampaignSource }
  from '../../src/control/newsletter/campaign-authority.js'
import { newsletterSenderBinding } from '@nessie/team-admin'
import { claimRecipients } from '../../src/control/newsletter/recipients.js'
import { prepareSubscriberAlertAuthority, consumeSubscriberAlertAuthority, subscriberRecipientAddress }
  from '../../src/control/newsletter/subscriber-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-newsletter-source-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

databaseTest('newsletter sending and subscriber delivery retain original custody without membership copies', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofIds = [randomUUID(), randomUUID()]
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Newsletter' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofIds[0]! }
  for (const id of proofIds) await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: id,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', id) } })
  let requests = 0
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL, init?: RequestInit) => {
      requests++
      const body = JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: body.assurance_ref ?? proofIds[0], method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'newsletter-source', uoaIdentity: identity } })
  const origin = captureActorAuthorityReference(actor)
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId: organization.id, teamId: team.id,
    address: 'newsletter@test.invalid', label: 'Newsletter', username: 'newsletter', imapHost: 'mail.test.invalid',
    imapPort: 993, smtpHost: 'mail.test.invalid', smtpPort: 465, smtpSecurity: 'tls', status: 'active' } })
  const campaign = await prisma.newsletterCampaign.create({ data: { organizationId: organization.id, teamId: team.id,
    name: 'Product campaign', content: {}, createdByUserId: user.id, sentByUserId: user.id,
    sendActorContext: origin, senderConnectionId: mailbox.id, status: 'sending' } })
  const epoch = await prisma.newsletterSendAuthorityEpoch.create({ data: { campaignId: campaign.id,
    organizationId: organization.id, teamId: team.id, userId: user.id, actorContext: origin, kind: 'initial',
    contentRevision: campaign.contentRevision, senderConnectionId: mailbox.id,
    senderBinding: newsletterSenderBinding(mailbox) } })
  await prisma.newsletterCampaign.update({ where: { id: campaign.id }, data: { currentSendAuthorityId: epoch.id } })
  const campaignSource = await loadNewsletterCampaignSource(prisma, campaign.id, epoch.id)
  assert.ok(campaignSource)
  await prisma.newsletterRecipient.create({ data: { campaignId: campaign.id, email: 'customer@test.invalid', name: 'Customer',
    organizationId: organization.id, teamId: team.id,
    authorityId: randomUUID(), providerRecordId: 'product-contact', state: 'pending' } })
  const [recipient] = await claimRecipients(prisma, campaign.id, 1, epoch.id)
  assert.ok(recipient)
  assert.equal(await stampAuthorizedNewsletterRecipient(prisma, campaignSource, admission, recipient, 'first@test.invalid'), 'allowed')
  const source = await prepareNewsletterCampaignAuthority(prisma, campaignSource, admission)
  assert.equal(source?.decision.status, 'allowed')
  const replacement = captureActorAuthorityReference({ ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...identity, assuranceCredentialId: proofIds[1]! } } })
  await assert.rejects(prisma.newsletterCampaign.update({ where: { id: campaign.id },
    data: { sendActorContext: replacement } }))
  assert.equal((await prepareNewsletterCampaignAuthority(prisma,
    { ...campaignSource, sendActorContext: null }, admission))
    ?.decision.status, 'denied')
  const preference = await prisma.newsletterSubscriberAlertPreference.create({ data: {
    organizationId: organization.id, teamId: team.id, userId: user.id, actorContext: origin, channel: 'email',
  } })
  const subscriber = await prepareSubscriberAlertAuthority(prisma, preference, admission)
  const beforeConsume = requests
  assert.equal(await prisma.$transaction(tx => consumeSubscriberAlertAuthority(tx, preference, subscriber)), true)
  assert.equal(requests, beforeConsume, 'original custody consumption does not perform HTTP under locks')
  assert.equal(await subscriberRecipientAddress(prisma, preference, subscriber, {
    invalidateOrganization: () => undefined,
    resolve: async (_db, scope) => {
      assert.equal(scope.identity?.assuranceCredentialId, proofIds[0])
      return [{ userId: user.id, subject: user.uoaSub, displayName: null, avatarUrl: null,
        email: 'current-person@test.invalid', lifecycle: 'ACTIVE' }]
    },
  }), 'current-person@test.invalid')
  await prisma.newsletterSubscriberAlertPreference.update({ where: { id: preference.id },
    data: { startedAt: new Date(preference.startedAt.getTime() + 1000), actorContext: replacement } })
  assert.equal(await prisma.$transaction(tx => consumeSubscriberAlertAuthority(tx, preference, subscriber)), false)
  await prisma.uoaAssuranceCredential.update({ where: { id: proofIds[0]! }, data: { revokedAt: new Date() } })
  const beforeRevoked = requests
  assert.equal(await stampAuthorizedNewsletterRecipient(prisma, campaignSource, admission, recipient, 'withdrawn@test.invalid'), 'required')
  assert.equal((await prepareNewsletterCampaignAuthority(prisma, campaignSource, admission))?.decision.status, 'denied')
  assert.equal(requests, beforeRevoked, 'withdrawn original refuses before any replacement lookup or network')
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email, null)
})
