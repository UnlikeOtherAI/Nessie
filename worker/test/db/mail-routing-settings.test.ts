import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { AGENT_DESIGNER_BLUEPRINT, AGENT_DESIGNER_SLUG, mailAutomationSettings, mailSyncSettings } from '@nessie/team-admin'
import { deleteAgentTrigger, getAgentTrigger } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, globalAgentHomeKey, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { readMailArrivalRouting } from '../../src/control/mail-automation-routing.js'
import { loadEmailArrivalOwner } from '../../src/control/comms-arrival-access.js'
import { registerConnector, clearConnectors, type CommunicationsConnector } from '@nessie/comms-connect'
import { BUILTIN_TOOL_DEFINITIONS, parseEmailAccountToolArgs, sealSecret } from '@nessie/runtime'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import { resolveDelegatedRequesterUserId, resolveIdentityDelegatedToolIds } from '../../src/run/delegated-identity.js'
import { authorizeToolCall, resolveAgentTools } from '../../src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('shared incoming actions wake each granted agent once and recheck revoked grants and manager authority', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-routing-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Mail manager' } })
  const manager = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Other manager' } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${org.id}
        OR payload->>'organizationId' = ${org.id}`)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, manager.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: manager.id, role: 'admin' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Mail' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: manager.id } })
  const agent = await prisma.agent.create({ data: { name: 'Incoming reader', organizationId: org.id,
    teamId: team.id, ownerUserId: user.id, visibility: 'team', toolPolicy: { mailbox_read: true } } })
  const second = await prisma.agent.create({ data: { name: 'Second reader', organizationId: org.id,
    teamId: team.id, ownerUserId: user.id, visibility: 'team', toolPolicy: { mailbox_read: true } } })
  // The second manager can see the team readers through their public team binding.
  // Organization management alone does not grant access to somebody else's agent.
  await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: project.id,
    label: 'Team readers', slug: 'team-readers', visibility: 'public',
    agentBindings: { create: [{ agentId: agent.id }, { agentId: second.id }] } } })
  const mailbox = await prisma.mailboxConnection.create({ data: { organizationId: org.id, teamId: team.id,
    createdByUserId: user.id, label: 'Support', address: 'support@example.test', username: 'support@example.test',
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: mailbox.id, agentId: agent.id,
    organizationId: org.id, grantedByUserId: user.id } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: mailbox.id, agentId: second.id,
    organizationId: org.id, grantedByUserId: user.id } })
  const actor = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorId: user.id, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: user.id } }))
  const saved = await mailAutomationSettings({ prisma, encryptionKeyRing: 'synthetic-mail-settings-test-key-32' },
    { organizationId: org.id, teamId: team.id, userId: user.id, isManager: true }, actor,
    { id: mailbox.id, kind: 'mailbox' }, { defaultAction: 'none', folderActions: {}, inboxAgentIds: [agent.id, second.id, agent.id] },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }], async () => ({}))
  assert.ok(saved && typeof saved === 'object', JSON.stringify(saved))
  assert.deepEqual(saved.inboxAgentIds, [agent.id, second.id])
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
  for (const agentId of [agent.id, second.id]) {
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId } } }), 1)
  }
  const routeInput = { organizationId: org.id, teamId: team.id, ownerUserId: user.id, payload: job.payload }
  assert.equal((await readMailArrivalRouting(prisma, routeInput)).action, agent.id)
  const primaryId = saved.readerStates?.[agent.id]?.triggerId
  assert.ok(primaryId)
  const original = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: primaryId } })
  const managerActor = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorId: manager.id, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: manager.id } }))
  const saveSibling = (folderActions: Record<string, string>) => mailAutomationSettings(
    { prisma, encryptionKeyRing: 'synthetic-mail-settings-test-key-32' },
    { organizationId: org.id, teamId: team.id, userId: manager.id, isManager: true }, managerActor,
    { id: mailbox.id, kind: 'mailbox' }, { defaultAction: 'none', folderActions, inboxAgentIds: [agent.id, second.id] },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Other', name: 'Other', excluded: false }],
    async () => ({}),
  )
  const dispatchNew = async () => {
    const receiptId = randomUUID()
    await prisma.$transaction(tx => dispatchMailboxArrival(tx, { ...arrival, receiptId }))
    const queued = await prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`SELECT payload FROM queue_jobs
      WHERE topic = 'trigger.event.dispatch' AND payload->'payload'->>'receiptId' = ${receiptId}`)
    assert.equal(queued.length, 1)
    await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(queued[0]!.payload))
  }
  await prisma.agentTrigger.update({ where: { id: primaryId }, data: { enabled: false, status: 'paused' } })
  const paused = await saveSibling({ Other: second.id })
  assert.ok(paused && typeof paused === 'object')
  assert.deepEqual(paused.readerStates?.[agent.id], { name: agent.name, status: 'paused', triggerId: primaryId })
  await dispatchNew()
  assert.equal(await deleteAgentTrigger(prisma, { organizationId: org.id, triggerId: primaryId }), true)
  const removed = await saveSibling({})
  assert.ok(removed && typeof removed === 'object')
  assert.deepEqual(removed.readerStates?.[agent.id], { name: agent.name, status: 'removed', triggerId: primaryId })
  assert.ok((await getAgentTrigger(prisma, { organizationId: org.id, triggerId: primaryId }))?.retiredAt)
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: primaryId } })).config, original.config)
  await dispatchNew()
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: agent.id } }), 1)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: primaryId } }), 1)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: second.id } } }), 3)
  await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: mailbox.id, agentId: agent.id } })
  assert.equal((await readMailArrivalRouting(prisma, routeInput)).action, second.id)
  await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: mailbox.id, agentId: second.id } })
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
    grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    credentialAccessTokenCiphertext: sealSecret(secret, 'synthetic-provider-token', 'comms.credential'),
    credentialScopeHash: 'mail-test', credentialKeyVersion: 'legacy-inline',
  } })
  const pa = await prisma.agent.create({ data: { organizationId: org.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user',
    surfacePolicy: 'dm_only' } })
  const context = { prisma, actorContext: actor, channel: { organizationId: org.id, teamId: team.id },
    agentId: pa.id, agentKind: 'personal_assistant' } as BuiltinToolRuntimeContext
  const ref = { accountId: native.id, accountKind: 'provider' }
  const ungranted = await dispatchMailTool('email_account_actions_read', ref, context, 'read incoming actions')
  assert.deepEqual(JSON.parse(ungranted!.output).agents, [])
  await prisma.operationReceipt.create({ data: {
    scopeKind: 'gmail_mailbox_agent_access',
    scopeId: native.id,
    operationKey: pa.id,
    inputHash: user.id,
    payload: {},
  } })
  const read = await dispatchMailTool('email_account_actions_read', ref, context, 'read incoming actions')
  assert.equal(read?.success, true, read?.output)
  assert.deepEqual(JSON.parse(read!.output).agents, [{ id: pa.id, name: 'Personal Assistant' }])
  const set = await dispatchMailTool('email_account_actions_set', { ...ref,
    settings: { defaultAction: pa.id, folderActions: { SENT: 'none' } } }, context, 'set incoming actions')
  assert.equal(set?.success, true, set?.output)
  const reread = await dispatchMailTool('email_account_actions_read', ref, context, 'read saved actions')
  assert.equal(JSON.parse(reread!.output).defaultAction, pa.id)
  assert.equal(JSON.parse(reread!.output).settingsUrl, `/settings/accounts/comms:${native.id}`)

  const sync = (target: Record<string, unknown>, minutes?: number | null, callContext = context) =>
    dispatchMailTool('email_account_sync_settings', { ...target,
      ...(minutes !== undefined ? { pollIntervalMinutes: minutes } : {}) }, callContext, 'recovery cadence')
  assert.equal(JSON.parse((await sync(ref))!.output).effectivePollIntervalMinutes, 10)
  assert.equal(JSON.parse((await sync(ref, 1))!.output).pollIntervalMinutes, 1)
  assert.equal(JSON.parse((await sync(ref))!.output).effectivePollIntervalMinutes, 1)
  assert.equal(JSON.parse((await sync(ref, null))!.output).effectivePollIntervalMinutes, 10)
  const beforeSync = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } })
  const sharedRef = { accountId: mailbox.id, accountKind: 'mailbox' }
  const sharedSync = await sync(sharedRef, 1)
  assert.equal(sharedSync?.success, true, sharedSync?.output)
  assert.equal(JSON.parse(sharedSync!.output).settingsUrl, `/admin/email-addresses/mailbox:${mailbox.id}`)
  const afterSync = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } })
  assert.deepEqual({ ...afterSync, pollIntervalMinutes: beforeSync.pollIntervalMinutes,
    updatedAt: beforeSync.updatedAt }, beforeSync, 'cadence must not change policy, cursor, endpoints or ownership')
  assert.equal(await prisma.auditLog.count({ where: { organizationId: org.id,
    resourceId: mailbox.id, action: 'mail.sync.settings.updated' } }), 1)
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } }, data: { role: 'member' } })
  const readable = await sync(sharedRef)
  assert.equal(readable?.success, true, readable?.output)
  assert.equal(JSON.parse(readable!.output).canManage, false)
  assert.equal((await sync(sharedRef, 2))?.success, false, 'shared reader cannot configure cadence')
  assert.equal((await sync(ref, 2))?.success, true, 'current private provider owner can configure cadence')
  assert.equal(await mailSyncSettings(prisma, { organizationId: org.id, teamId: team.id,
    userId: user.id, isManager: true }, { id: mailbox.id, kind: 'mailbox' }, { pollIntervalMinutes: 2 }, actor),
  'forbidden', 'a stale manager projection must not grant the shared writer')
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: org.id, userId: user.id } }, data: { role: 'admin' } })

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
  const designer = await prisma.agent.create({ data: { organizationId: org.id, name: 'Agent Designer',
    systemSlug: AGENT_DESIGNER_SLUG, systemManaged: true, delegationMode: 'act_as_requesting_user',
    agentKind: 'shared', surfacePolicy: 'dm_only' } })
  const designerHome = { agentKind: 'shared' as const, organizationId: org.id, systemSlug: AGENT_DESIGNER_SLUG,
    systemChannelType: 'system_agent', dmKey: globalAgentHomeKey({ organizationId: org.id,
      slug: AGENT_DESIGNER_SLUG, userId: user.id }) }
  const designerContext = { ...context, agentId: designer.id, agentKind: 'shared' as const }
  const enabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  const roles = (agentId: string, mode: 'on_request' | 'draft' | 'auto' | null, caller = context,
    questionChannelId?: string | null) => {
    const requester = resolveDelegatedRequesterUserId({ interactive: true,
      actorType: caller.actorContext.actor.actorType, actorId: caller.actorContext.actor.actorId,
      effectiveUserId: caller.actorContext.actionContext.effectiveUserId })
    assert.equal(requester, user.id, 'role configuration delegates from the live human requester')
    const identityToolIds = resolveIdentityDelegatedToolIds(designerHome, requester)
    const options = { liveRequester: requester !== null,
      ...(caller.agentKind === 'shared' ? { identityToolIds } : {}) }
    const policy = caller.agentKind === 'shared' ? AGENT_DESIGNER_BLUEPRINT.toolPolicy : {}
    const tools = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, policy, null, caller.agentKind, options)
    assert.ok(tools.allowedIds.has('email_account_clients_access'), 'the live caller has the actual role tool assembled')
    assert.equal(authorizeToolCall('email_account_clients_access', enabled, BUILTIN_TOOL_DEFINITIONS,
      null, null, caller.agentKind, options).allowed, true)
    assert.equal(authorizeToolCall('email_account_clients_access', enabled, BUILTIN_TOOL_DEFINITIONS,
      null, null, caller.agentKind, { ...options, liveRequester: false }).allowed, false,
    'an unattended PA or Designer cannot use the same role setter')
    const input = parseEmailAccountToolArgs('email_account_clients_access', { accountId: mailbox.id, agentId, mode,
      ...(questionChannelId !== undefined ? { questionChannelId } : {}) })
    return dispatchMailTool('email_account_clients_access', input, caller, 'Clients role')
  }
  const draft = await roles(agent.id, 'draft')
  assert.equal(draft?.success, true, draft?.output)
  assert.equal(JSON.parse(draft!.output).selectedAgent.mode, 'draft')
  const questionProject = await prisma.project.create({ data: { organizationId: org.id,
    teamId: team.id, name: 'Customer questions' } })
  const questionChannel = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: questionProject.id, label: 'Questions', slug: 'questions',
    agentBindings: { create: { agentId: agent.id } } } })
  const targeted = await roles(agent.id, 'draft', context, questionChannel.id)
  assert.equal(targeted?.success, true, targeted?.output)
  assert.equal(JSON.parse(targeted!.output).selectedAgent.questionChannelId, questionChannel.id)
  assert.equal(JSON.parse(targeted!.output).selectedAgent.questionChannels[0].id, questionChannel.id)
  assert.equal(JSON.parse(targeted!.output).questionToolPolicy, 'default')
  assert.equal(JSON.parse(targeted!.output).questionToolDefaultEnabled, true)
  await prisma.agent.update({ where: { id: agent.id },
    data: { toolPolicy: { mailbox_read: true, clients_ask: false } } })
  const disabledQuestion = await roles(agent.id, 'draft', context, questionChannel.id)
  assert.equal(JSON.parse(disabledQuestion!.output).questionToolPolicy, 'disabled')
  assert.equal(JSON.parse(disabledQuestion!.output).questionToolSettingsUrl, `/admin/agents/${agent.id}?tab=access`)
  assert.equal((await roles(agent.id, 'draft', context, randomUUID()))?.success, false,
    'a target must be a current same-team project channel to which the named agent belongs')
  assert.equal((await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false },
    context, 'legacy helper removal'))?.success, false, 'legacy helper removal cannot remove a responder')
  const otherResponder = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Other named responder', visibility: 'team', ownerUserId: user.id } })
  assert.throws(() => roles(otherResponder.id, 'auto', designerContext), /Invalid enum value/,
    'Designer cannot configure unrestricted automatic Clients email')
  const conflict = await roles(otherResponder.id, 'draft', designerContext)
  assert.equal(conflict?.success, false, 'one primary responder is a shared UI/tool invariant')
  assert.match(conflict!.output, /Incoming reader already answers this channel/)
  assert.equal(await prisma.commsEndpointAgentAccess.count({ where: {
    endpointId: endpoint.id, mode: { in: ['draft', 'auto'] } } }), 1)
  assert.equal((await roles(agent.id, 'on_request'))?.success, true, 'only the explicitly named primary is demoted')
  const responder = await roles(otherResponder.id, 'draft', designerContext)
  assert.equal(responder?.success, true, responder?.output)
  assert.equal(JSON.parse(responder!.output).selectedAgent.mode, 'draft')
  await prisma.agentBinding.create({ data: { channelId: questionChannel.id, agentId: otherResponder.id } })
  const designerTarget = await roles(otherResponder.id, 'draft', designerContext, questionChannel.id)
  assert.equal(designerTarget?.success, true, designerTarget?.output)
  assert.equal(JSON.parse(designerTarget!.output).selectedAgent.questionChannelId, questionChannel.id)
  assert.equal(JSON.parse(responder!.output).questionAnswerRepliesRequireExactFreshWake, true)
  assert.equal(JSON.parse(responder!.output).questionAnswerRepliesSubjectToDisclosureChecks, true)
  assert.equal(JSON.parse(responder!.output).questionAnswerRepliesSubjectToReplyLimits, true)
  assert.equal(JSON.parse(responder!.output).incomingMailActions.inboxEffectiveAction, agent.id,
    'draft role reports the existing reader instead of silently changing its route')
  assert.deepEqual((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } }))
    .mailAutomationSettings, beforeSync.mailAutomationSettings, 'named reply roles never rewrite incoming routing')

  assert.equal((await roles(agent.id, 'draft'))?.success, false, 'a new primary cannot silently replace the primary')
  assert.equal((await roles(otherResponder.id, null))?.success, true, 'explicit removal names the exact agent')
  assert.equal((await roles(agent.id, 'draft'))?.success, true)
  assert.equal((await roles(agent.id, 'on_request'))?.success, true, 'restore the helper fixture for revocation checks')

  const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  const foreignAgent = await prisma.agent.create({ data: { organizationId: org.id, teamId: otherTeam.id,
    name: 'Foreign team agent', visibility: 'team', ownerUserId: user.id } })
  assert.equal((await roles(foreignAgent.id, 'draft'))?.success, false, 'another team’s agent cannot answer this mailbox')
  await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { status: 'disabled' } })
  assert.equal((await roles(agent.id, 'draft'))?.success, false, 'disabled mailbox cannot acquire reply roles')
  await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { status: 'active' } })
  const foreign = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false },
    { ...context, actorContext: AuthorizedActionContextSchema.parse({ ...actor,
      tenant: { ...actor.tenant, teamId: otherTeam.id } }) }, '{}')
  assert.equal(foreign?.success, false, 'an organisation admin cannot use another selected team’s mailbox')
  assert.equal((await sync(sharedRef, 2, { ...context, actorContext: AuthorizedActionContextSchema.parse({ ...actor,
    tenant: { ...actor.tenant, teamId: otherTeam.id } }) }))?.success, false,
  'an organisation admin cannot configure another selected team’s recovery cadence')

  await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
    endpointId: endpoint.id, userId: user.id } } })
  const revoked = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false }, context, '{}')
  assert.equal(revoked?.success, false, 'revoked channel management cannot remove helper access')
  assert.equal((await roles(agent.id, 'draft'))?.success, false, 'revoked endpoint manager cannot configure a responder')
  const helperRole = await prisma.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
    endpointId_agentId: { endpointId: endpoint.id, agentId: agent.id } } })
  assert.equal(helperRole.mode, 'on_request')
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: {
    connectionId: mailbox.id, agentId: agent.id } }), 0,
    'Clients helper access does not recreate the revoked mailbox grant')

})
