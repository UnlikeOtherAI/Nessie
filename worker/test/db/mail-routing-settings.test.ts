import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { mailAutomationSettings } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { readMailArrivalRouting } from '../../src/control/mail-automation-routing.js'
import { loadEmailArrivalOwner } from '../../src/control/comms-arrival-access.js'
import { registerConnector, clearConnectors, type CommunicationsConnector } from '@nessie/comms-connect'
import { sealSecret } from '@nessie/runtime'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('shared incoming actions wake their granted agent once and recheck revoked grants and manager authority', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-routing-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Mail manager' } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${org.id}
        OR payload->>'organizationId' = ${org.id}`)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Mail' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { name: 'Incoming reader', organizationId: org.id,
    teamId: team.id, ownerUserId: user.id, visibility: 'team', toolPolicy: { mailbox_read: true } } })
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId: org.id, teamId: team.id,
    createdByUserId: user.id, label: 'Support', address: 'support@example.test', username: 'support@example.test',
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: mailbox.id, agentId: agent.id,
    organizationId: org.id, grantedByUserId: user.id } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: user.id, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const saved = await mailAutomationSettings({ prisma, encryptionKeyRing: 'synthetic-mail-settings-test-key-32' },
    { organizationId: org.id, teamId: team.id, userId: user.id, isManager: true }, actor,
    { id: mailbox.id, kind: 'mailbox' }, { defaultAction: agent.id, folderActions: {} },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }], async () => ({}))
  assert.ok(saved && typeof saved === 'object', JSON.stringify(saved))
  const receiptId = randomUUID()
  const arrival = { organizationId: org.id, accountId: mailbox.id, source: 'mailbox' as const,
    userId: user.id, teamId: team.id, receiptId, uidFrom: 1, uidUntil: 2, uidValidity: 1 }
  await prisma.$transaction((tx) => dispatchMailboxArrival(tx, arrival))
  await prisma.$transaction((tx) => dispatchMailboxArrival(tx, arrival))
  const jobs = await prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`SELECT payload FROM queue_jobs
    WHERE topic = 'trigger.event.dispatch' AND payload->'payload'->>'connectionId' = ${mailbox.id}`)
  assert.equal(jobs.length, 1)
  const job = TriggerEventDispatchJobPayloadSchema.parse(jobs[0]!.payload)
  assert.equal(job.actorContext.actor.actorId, user.id)
  await dispatchEventTriggers(prisma, job)
  await dispatchEventTriggers(prisma, job)
  const deliveries = await prisma.agentTriggerDelivery.findMany({ where: { trigger: { agentId: agent.id } } })
  assert.equal(deliveries.length, 1)
  const routeInput = { organizationId: org.id, teamId: team.id, ownerUserId: user.id, payload: job.payload }
  assert.equal((await readMailArrivalRouting(prisma, routeInput)).action, agent.id)
  await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: mailbox.id, agentId: agent.id } })
  assert.equal((await readMailArrivalRouting(prisma, routeInput)).action, 'none')
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } },
    data: { role: 'member' } })
  assert.equal(await loadEmailArrivalOwner(prisma, { connectionId: mailbox.id, organizationId: org.id,
    ownerUserId: user.id, teamId: team.id, source: 'mailbox', ownershipRevision: mailbox.ownershipRevision }), null)

  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } }, data: { role: 'admin' } })
  const secret = 'synthetic-mail-settings-test-key-32'
  const previous = { ring: process.env.NESSIE_ENCRYPTION_KEY_RING,
    active: process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION, auth: process.env.NESSIE_AUTH_SECRET }
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ 'legacy-inline': secret })
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'legacy-inline'
  process.env.NESSIE_AUTH_SECRET = secret
  t.after(() => {
    clearConnectors()
    for (const [key, value] of Object.entries({ NESSIE_ENCRYPTION_KEY_RING: previous.ring,
      NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: previous.active, NESSIE_AUTH_SECRET: previous.auth })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  registerConnector('google', () => ({ discoverResources: async () => [
    { externalId: 'INBOX', resourceType: 'mailbox_label', name: 'Inbox', syncEnabled: true },
    { externalId: 'SENT', resourceType: 'mailbox_label', name: 'Odeslaná pošta', syncEnabled: false },
  ] } as CommunicationsConnector))
  const native = await prisma.commsConnection.create({ data: { organizationId: org.id, teamId: team.id,
    ownerUserId: user.id, provider: 'google', externalUserId: user.email, externalTenantId: 'mail-test',
    grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'], credential: { create: {
      accessTokenCiphertext: sealSecret(secret, 'synthetic-provider-token', 'comms.credential'),
      scopeHash: 'mail-test', keyVersion: 'legacy-inline',
    } } } })
  const pa = await prisma.agent.create({ data: { organizationId: org.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
    surfacePolicy: 'dm_only' } })
  const context = { prisma, actorContext: actor, channel: { organizationId: org.id, teamId: team.id },
    agentId: pa.id, agentKind: 'personal_assistant' } as BuiltinToolRuntimeContext
  const ref = { accountId: native.id, accountKind: 'provider' }
  const read = await dispatchMailTool('email_account_actions_read', ref, context, 'read incoming actions')
  assert.equal(read?.success, true, read?.output)
  assert.deepEqual(JSON.parse(read!.output).agents, [{ id: pa.id, name: 'Personal Assistant' }])
  const set = await dispatchMailTool('email_account_actions_set', { ...ref,
    settings: { defaultAction: pa.id, folderActions: { SENT: 'none' } } }, context, 'set incoming actions')
  assert.equal(set?.success, true, set?.output)
  const reread = await dispatchMailTool('email_account_actions_read', ref, context, 'read saved actions')
  assert.equal(JSON.parse(reread!.output).defaultAction, pa.id)
  assert.equal(JSON.parse(reread!.output).settingsUrl, `/settings/accounts/comms:${native.id}`)

  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: org.id, teamId: team.id,
    mailboxConnectionId: mailbox.id, externalAccountId: mailbox.id, provider: 'email', address: mailbox.address,
    label: 'Support', status: 'active', monitorUserId: user.id,
    grants: { create: { userId: user.id, role: 'manager', grantedByUserId: user.id } } } })
  const helperRef = { accountId: mailbox.id, agentId: agent.id }
  const helperRead = await dispatchMailTool('email_account_clients_access', helperRef, context, '{}')
  assert.equal(helperRead?.success, true, helperRead?.output)
  assert.equal(JSON.parse(helperRead!.output).settingsUrl, `/comms/accounts/${endpoint.id}`)
  const helperGrant = await dispatchMailTool('email_account_clients_access',
    { ...helperRef, allowed: true }, context, '{}')
  assert.equal(helperGrant?.success, true, helperGrant?.output)
  const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  const foreign = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false },
    { ...context, actorContext: AuthorizedActionContextSchema.parse({ ...actor,
      tenant: { ...actor.tenant, teamId: otherTeam.id } }) }, '{}')
  assert.equal(foreign?.success, false, 'an organisation admin cannot use another selected team’s mailbox')
  await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
    endpointId: endpoint.id, userId: user.id } } })
  const revoked = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false }, context, '{}')
  assert.equal(revoked?.success, false, 'revoked channel management cannot remove helper access')
  const helperRole = await prisma.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
    endpointId_agentId: { endpointId: endpoint.id, agentId: agent.id } } })
  assert.equal(helperRole.mode, 'on_request')
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: {
    connectionId: mailbox.id, agentId: agent.id } }), 0,
    'Clients helper access does not recreate the revoked mailbox grant')

})
