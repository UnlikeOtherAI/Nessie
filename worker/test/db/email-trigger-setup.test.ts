import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { assertTriggerRunAdmission } from '../../src/control/trigger-run-admission.js'
import { revalidateMailArrivalRun } from '../../src/run/execute/mail-arrival-admission.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, TriggerEventDispatchJobPayloadSchema, globalAgentHomeKey } from '@nessie/schemas'
import { AGENT_DESIGNER_SLUG, configureEmailTrigger, ensurePersonalAssistantHome, mailAutomationSettings,
  readEmailTriggerSetupOptions, updateAgentTrigger } from '@nessie/team-admin'
import { runEmailTriggerSetupTool } from '../../src/run/pa-tools/email-trigger-setup.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { holdAgent, whileItWaits } from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

runDatabaseTest('the live PA setup writer stamps an exact watch and preserves legacy notifications and account routing', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `email-setup-${randomUUID()}` } })
  let userId: string | undefined
  let editorId: string | undefined
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    if (userId) await prisma.user.delete({ where: { id: userId } })
    if (editorId) await prisma.user.delete({ where: { id: editorId } })
    await prisma.$disconnect()
  })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Email setup fixture' } })
  userId = user.id
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Selected team anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: organization.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const makeMailbox = (address: string) => prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, ownerUserId: user.id, createdByUserId: user.id,
    label: address, address, username: address, imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  const account = await makeMailbox('receiving@example.test')
  const correspondent = await makeMailbox('correspondent@example.test')
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: account.id, agentId: agent.id,
    organizationId: organization.id, grantedByUserId: user.id } })
  const actor = await admitLocalActor(prisma, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { effectiveUserId: user.id, requestId: randomUUID() } }))
  const home = await ensurePersonalAssistantHome(prisma, { agentId: agent.id,
    organizationId: organization.id, teamId: team.id, userId: user.id })
  // A conversation the person has with the PA in its home, as the chat a watch is set up from always is.
  const child = await prisma.thread.create({ data: { channelId: home.channelId, agentId: agent.id,
    title: 'Decision emails' } })
  const context = { prisma, agentId: agent.id, agentKind: 'personal_assistant', actorContext: actor,
    run: { id: randomUUID(), interactive: true, threadId: child.id }, atRestEncryptionKeyRing: 'synthetic-email-setup-key-not-a-secret',
    channel: { id: home.channelId, organizationId: organization.id, owningTeamId: team.id,
      systemChannelType: 'personal_assistant' } } as unknown as BuiltinToolRuntimeContext
  const input = { account: { kind: 'mailbox', id: account.id },
    senderAccount: { kind: 'mailbox', id: correspondent.id }, name: 'Decisions watch',
    instructions: 'Only review the decision and ask before sharing it.', replyBehavior: 'automatic' }
  const before = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: account.id } })
  const saved = JSON.parse((await runEmailTriggerSetupTool(context, input, true)).outputPreview)
  assert.equal(saved.kind, 'trigger')
  const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: saved.trigger.id } })
  const config = row.config as Record<string, unknown>
  assert.deepEqual(config['emailSource'], { version: 1, account: input.account, senderAccount: input.senderAccount })
  assert.equal(row.targetThreadId, child.id, 'private requester setup posts into its actual current conversation')
  assert.equal(row.targetChannelId, home.channelId)
  assert.ok(row.reportThreadId && row.reportThreadId !== child.id,
    'a watch set up from a chat reports into a conversation of its own in the home')
  const readback = JSON.parse((await runEmailTriggerSetupTool(context, {}, false)).outputPreview)
  assert.equal(readback.agentId, agent.id, 'no-argument discovery names the actual live PA, absent from agent_list')
  assert.equal(readback.accounts.find((choice: { account: { id: string } }) => choice.account.id === account.id)
    ?.readerEligible, true, 'self discovery reads current eligibility without searching unrelated shared agents')
  assert.equal(readback.watches.find((watch: { id: string }) => watch.id === row.id)?.targetThreadId, row.reportThreadId,
    'every reader is given the thread it reports to')
  assert.equal(config['emailReplyBehavior'], 'automatic', 'a preference is stored, never an approval')
  assert.equal(Object.hasOwn(config, 'approved'), false)
  assert.equal(config['prompt'], input.instructions)
  const legacy = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'event',
    name: 'Existing notification', targetChannelId: row.targetChannelId, targetThreadId: row.targetThreadId,
    config: { events: ['comms.email.received'], filter: { connectionId: account.id, source: 'mailbox' },
      prompt: 'Keep this earlier notification unchanged.', createdByUserId: user.id,
      launchOrigin: config['launchOrigin'] as never } } })
  const explicit = await runEmailTriggerSetupTool(context, { ...input, agentId: agent.id }, true)
  const again = JSON.parse(explicit.outputPreview)
  assert.equal(again.trigger.id, row.id, 'same source and destination reuse the existing real trigger')
  // The route and the tool pass their realtime: the watch's conversation is announced to the home's lists.
  const announced: Array<{ event: string; data: unknown }> = []
  const realtime = { publishWs: async (_scopes: unknown, input: { event: string; data: unknown }) => {
    announced.push(input)
    return input
  } }
  const named = await configureEmailTrigger({ prisma, encryptionKeyRing: 'synthetic-email-setup-key-not-a-secret',
    realtime }, { organizationId: organization.id, teamId: team.id, userId: user.id, isManager: false }, actor,
    agent.id,
    { name: input.name, instructions: input.instructions, account: { kind: 'mailbox', id: account.id },
      senderAccount: { kind: 'mailbox', id: correspondent.id }, replyBehavior: 'automatic',
      targetChannelId: home.channelId, targetThreadId: row.reportThreadId! })
  assert.equal(named.kind === 'trigger' && named.trigger.id, row.id,
    'naming the thread the watch reports to, as the form shows it, is no other place')
  assert.deepEqual(announced, [{ event: 'conversation.updated',
    data: { agentId: agent.id, channelId: home.channelId, threadId: row.reportThreadId } }])
  // "Post in this conversation instead" from the chat it was set up from, while it reports into its own: refused,
  // nothing moved (the person moves it with Move updates). Asked where it already reports, it is the same watch.
  const placed = { name: input.name, instructions: input.instructions, account: { kind: 'mailbox' as const, id: account.id },
    senderAccount: { kind: 'mailbox' as const, id: correspondent.id }, replyBehavior: 'automatic' as const,
    targetChannelId: home.channelId, conversation: 'here' as const }
  const memberDeps = { prisma, encryptionKeyRing: 'synthetic-email-setup-key-not-a-secret' }
  const member = { organizationId: organization.id, teamId: team.id, userId: user.id, isManager: false }
  await assert.rejects(configureEmailTrigger(memberDeps, member, actor, agent.id, { ...placed, targetThreadId: child.id }),
    /already exists and posts somewhere else\. To change where it posts, move its updates\./)
  const unmoved = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })
  assert.deepEqual([unmoved.targetThreadId, unmoved.reportThreadId], [row.targetThreadId, row.reportThreadId])
  const hereAgain = await configureEmailTrigger(memberDeps, member, actor, agent.id,
    { ...placed, targetThreadId: row.reportThreadId! })
  assert.equal(hereAgain.kind === 'trigger' && hereAgain.trigger.id, row.id, 'an identical "here" is the same watch')
  // A watch with no conversation of its own reports into the chat it was set up from. A conversation of its own,
  // chosen, is refused with nothing changed, never saved and left there; the tool's own default is no choice,
  // so re-saving through it keeps the watch where it is.
  const inChat = await prisma.agentTrigger.update({ where: { id: row.id }, data: { reportThreadId: null } })
  assert.equal(inChat.targetThreadId, child.id)
  await assert.rejects(configureEmailTrigger(memberDeps, member, actor, agent.id,
    { ...placed, targetThreadId: child.id, conversation: 'own' }),
  /already exists and posts somewhere else\. To change where it posts, move its updates\./)
  assert.deepEqual(await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } }), inChat, 'nothing changed')
  const byDefault = JSON.parse((await runEmailTriggerSetupTool(context, input, true)).outputPreview)
  assert.equal(byDefault.trigger.id, row.id, 'the tool\'s default re-saves the watch')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })).reportThreadId, null,
    'and it stays in the chat it was set up from')
  // A watch set up with "here" in this chat stores its report thread as its target: it reports at its target,
  // not into a conversation of its own, so a chosen "own" is refused with nothing changed.
  const reviewInChat = { name: 'Review in chat', instructions: '', account: { kind: 'mailbox' as const, id: account.id },
    replyBehavior: 'review' as const, targetChannelId: home.channelId, targetThreadId: child.id }
  const here = await configureEmailTrigger(memberDeps, member, actor, agent.id,
    { ...reviewInChat, conversation: 'here' })
  assert.ok(here.kind === 'trigger')
  const hereRow = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: here.trigger.id } })
  assert.notEqual(hereRow.id, row.id, 'another source is another watch')
  assert.deepEqual([hereRow.targetThreadId, hereRow.reportThreadId], [child.id, child.id])
  await assert.rejects(configureEmailTrigger(memberDeps, member, actor, agent.id,
    { ...reviewInChat, conversation: 'own' }),
  /already exists and posts somewhere else\. To change where it posts, move its updates\./)
  assert.deepEqual(await prisma.agentTrigger.findUniqueOrThrow({ where: { id: hereRow.id } }), hereRow,
    'nothing changed')
  await prisma.agentTrigger.delete({ where: { id: hereRow.id } })
  // A watch created with a conversation of its own: an identical repeat of "own" is the same watch.
  await prisma.agentTrigger.update({ where: { id: row.id }, data: { reportThreadId: row.reportThreadId } })
  const ownAgain = await configureEmailTrigger(memberDeps, member, actor, agent.id,
    { ...placed, targetThreadId: child.id, conversation: 'own' })
  assert.equal(ownAgain.kind === 'trigger' && ownAgain.trigger.id, row.id, 'an identical "own" is the same watch')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: row.id } })).reportThreadId,
    row.reportThreadId)
  await prisma.agentTrigger.update({ where: { id: row.id }, data: { enabled: false, status: 'paused' } })
  const paused = JSON.parse((await runEmailTriggerSetupTool(context, input, true)).outputPreview)
  assert.equal(paused.trigger.enabled, false, 'same-watch setup never silently rearms a paused watch')
  assert.equal(paused.trigger.status, 'paused')
  assert.deepEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: legacy.id } })).config, legacy.config)
  const afterPrivate = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: account.id } })
  assert.deepEqual(afterPrivate.mailAutomationSettings, before.mailAutomationSettings)
  const viewerMember = { organizationId: organization.id, teamId: team.id, userId: user.id, isManager: false }
  const ownDeps = { prisma, encryptionKeyRing: 'synthetic-email-setup-key-not-a-secret' }
  const privateInput = { name: input.name, instructions: input.instructions,
    account: { kind: 'mailbox' as const, id: account.id },
    senderAccount: { kind: 'mailbox' as const, id: correspondent.id }, replyBehavior: 'automatic' as const,
    targetChannelId: home.channelId, targetThreadId: child.id }
  const samePaReader = { version: 1, teams: { [team.id]: { defaultAction: agent.id,
    folderActions: {}, routingTriggerIds: { [agent.id]: legacy.id } } } }
  await prisma.mailboxConnection.update({ where: { id: account.id }, data: { mailAutomationSettings: samePaReader } })
  await assert.rejects(configureEmailTrigger(ownDeps, viewerMember, actor, agent.id, privateInput),
    /Inbox has a generic reader/, 'same PA generic reader cannot make an independent watch look active')
  const inboxNone = { ...samePaReader, teams: { [team.id]: { ...samePaReader.teams[team.id],
    folderActions: { INBOX: 'none' } } } }
  await prisma.mailboxConnection.update({ where: { id: account.id }, data: { mailAutomationSettings: inboxNone } })
  assert.equal((await configureEmailTrigger(ownDeps, viewerMember, actor, agent.id, privateInput)).kind, 'trigger')
  assert.deepEqual((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: account.id } }))
    .mailAutomationSettings, inboxNone, 'effective Inbox None admits the watch without changing other routing')
  for (const refused of [{ ...context, run: { ...context.run, interactive: false } },
    { ...context, channel: { ...context.channel, systemChannelType: null } },
    { ...context, actorContext: { ...actor, actionContext: {
      ...actor.actionContext, effectiveUserId: randomUUID() } } }]) {
    await assert.rejects(runEmailTriggerSetupTool(refused as BuiltinToolRuntimeContext, input, true), /live private/)
    await assert.rejects(runEmailTriggerSetupTool(refused as BuiltinToolRuntimeContext, input, false), /live private/)
  }
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: agent.id } }), 2)
  const designer = { ...context, agentId: randomUUID(), agentKind: 'shared',
    channel: { ...context.channel, systemChannelType: 'system_agent' },
    runContext: { agent: { systemSlug: AGENT_DESIGNER_SLUG }, channel: { dmKey: globalAgentHomeKey({
      organizationId: organization.id, userId: user.id, slug: AGENT_DESIGNER_SLUG }) } },
  } as unknown as BuiltinToolRuntimeContext
  await assert.rejects(runEmailTriggerSetupTool(designer, {}, false), /must name the target agentId/)
  await assert.rejects(runEmailTriggerSetupTool(designer, input, true), /must name the target agentId/)
  assert.equal(JSON.parse((await runEmailTriggerSetupTool(designer, { agentId: agent.id }, false)).outputPreview)
    .agentId, agent.id, 'Designer retains explicit owner-authorized agent selection rather than defaulting to itself')
  await assert.rejects(runEmailTriggerSetupTool(context, { agentId: null }, false), /Expected string/)
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: agent.id } }), 2)
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: organization.id, userId: user.id } }, data: { role: 'admin' } })
  const shared = await prisma.mailboxConnection.create({ data: { organizationId: organization.id,
    teamId: team.id, ownerUserId: null, createdByUserId: user.id, label: 'Shared email', address: 'shared@example.test',
    username: 'shared@example.test', imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active' } })
  const reader = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, name: 'Shared reader', visibility: 'team', toolPolicy: { mailbox_read: true } } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: shared.id, agentId: reader.id,
    organizationId: organization.id, grantedByUserId: user.id } })
  const viewer = { organizationId: organization.id, teamId: team.id, userId: user.id, isManager: true }
  const deps = { prisma, encryptionKeyRing: 'synthetic-email-setup-key-not-a-secret' }
  const noGrant = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, name: 'New decisions agent', visibility: 'team', toolPolicy: { mailbox_read: true } } })
  const discoverable = await readEmailTriggerSetupOptions(prisma, viewer, noGrant.id, actor)
  assert.equal(discoverable?.accounts.find(choice => choice.account.id === shared.id)?.readerEligible, false,
    'a caller-visible mailbox remains discoverable before granting the new agent read access')
  await assert.rejects(configureEmailTrigger(deps, viewer, actor, noGrant.id, {
    account: { kind: 'mailbox', id: shared.id }, name: 'Read decisions', instructions: '', replyBehavior: 'review',
  }), /needs mailbox read access/)
  assert.equal(await prisma.mailboxConnectionAgentAccess.count({ where: { agentId: noGrant.id } }), 0)
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: noGrant.id } }), 0)
  const policy = { version: 1, teams: { [team.id]: { defaultAction: 'none',
    folderActions: { INBOX: 'none', Sent: 'none' }, routingTriggerIds: {} } } }
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: policy } })
  await assert.rejects(mailAutomationSettings(deps, viewer, actor, { id: shared.id, kind: 'mailbox' },
    { defaultAction: reader.id, folderActions: {} },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Sent', name: 'Sent', excluded: true }],
    async () => ({}), { agentId: reader.id, name: 'Reader', prompt: 'Review',
      source: { version: 1, account: { kind: 'mailbox', id: shared.id } } }), /Inbox has an explicit action/)
  const refusedInbox = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: shared.id } })
  assert.deepEqual(refusedInbox.mailAutomationSettings, policy)
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: reader.id } }), 0)
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: {
    version: 1, teams: { [team.id]: { defaultAction: 'none', folderActions: { INBOX: 'inherit', Sent: 'none' } } },
  } } })
  const target = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
    projectId: project.id, label: 'Project decisions', slug: 'project-decisions', visibility: 'public' } })
  await prisma.channelMember.create({ data: { channelId: target.id, userId: user.id } })
  await prisma.agentBinding.create({ data: { agentId: reader.id, channelId: target.id } })
  const reviewed = await mailAutomationSettings(deps, viewer, actor, { id: shared.id, kind: 'mailbox' },
    { defaultAction: reader.id, folderActions: {} },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Sent', name: 'Sent', excluded: true }],
    async () => ({}), { agentId: reader.id, name: 'Support arrivals', prompt: 'Review only; ask before sending.',
      targetChannelId: target.id,
      source: { version: 1, account: { kind: 'mailbox', id: shared.id } } })
  assert.ok(reviewed && typeof reviewed === 'object')
  assert.equal(reviewed.defaultAction, reader.id)
  assert.deepEqual(reviewed.folderActions, { INBOX: 'inherit', Sent: 'none' })
  const actualReader = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: reader.id } })
  assert.equal(actualReader.name, 'Support arrivals')
  assert.equal(actualReader.targetChannelId, target.id, 'explicit shared Review preserves its bound project destination')
  const destinationInput = { agentId: reader.id, name: 'Support arrivals', prompt: 'Review',
    source: { version: 1 as const, account: { kind: 'mailbox' as const, id: shared.id } } }
  const saveDestination = (targetChannelId?: string) => mailAutomationSettings(deps, viewer, actor,
    { id: shared.id, kind: 'mailbox' }, { defaultAction: reader.id, folderActions: {} },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Sent', name: 'Sent', excluded: true }],
    async () => ({}), { ...destinationInput, targetChannelId })
  await saveDestination()
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).targetChannelId,
    target.id, 'omitted destination preserves the existing project; it never silently returns to a private home')
  // Re-saving the form with the same room and no thread names no new place: the
  // thread it posts in stays, never reset to the room's default.
  const namedThread = await prisma.thread.create({ data: { channelId: target.id, title: 'Support triage' } })
  await prisma.agentTrigger.update({ where: { id: actualReader.id }, data: { targetThreadId: namedThread.id } })
  await saveDestination(target.id)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).targetThreadId,
    namedThread.id, 'the same room with no thread is no change of destination')
  // Saving takes the agent's row before the rule's, as deleting the agent does.
  await whileItWaits(prisma, actualReader.id, holdAgent(reader.id), () => saveDestination(target.id))
  const ruleConfig = (await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).config as
    Record<string, unknown>
  assert.deepEqual(ruleConfig['mailboxRouting'], { accountId: shared.id, source: 'mailbox', teamId: team.id })
  assert.equal(ruleConfig['createdByUserId'], user.id)
  await prisma.channelMember.deleteMany({ where: { channelId: target.id, userId: user.id } })
  await assert.rejects(saveDestination(), { code: 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED' },
    'omitting the destination cannot reactivate a reader after its captured person leaves')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).targetChannelId,
    target.id)
  await prisma.channelMember.create({ data: { channelId: target.id, userId: user.id } })
  const unbound = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
    projectId: project.id, label: 'Not bound', slug: 'not-bound', visibility: 'public' } })
  await assert.rejects(saveDestination(unbound.id), /already bound/)
  await prisma.agentBinding.create({ data: { agentId: reader.id, channelId: unbound.id } })
  await prisma.channel.update({ where: { id: unbound.id }, data: { visibility: 'private' } })
  await assert.rejects(saveDestination(unbound.id), /readable channel/)
  await prisma.channel.update({ where: { id: unbound.id }, data: { visibility: 'public' } })
  await assert.rejects(saveDestination(unbound.id), { code: 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED' },
    'readable and agent-bound is not a standing human roster grant; setup never joins the person')
  assert.equal(await prisma.channelMember.count({ where: { channelId: unbound.id, userId: user.id } }), 0)
  await prisma.channelMember.create({ data: { channelId: unbound.id, userId: user.id } })
  const foreign = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  await prisma.channel.update({ where: { id: unbound.id }, data: { teamId: foreign.id } })
  await saveDestination(unbound.id)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).targetChannelId,
    unbound.id, 'the owning project, rather than a legacy structural carrier, determines the selected team')
  await prisma.channel.update({ where: { id: unbound.id }, data: { teamId: team.id } })
  const foreignProject = await prisma.project.create({ data: { organizationId: organization.id,
    teamId: foreign.id, name: 'Foreign owning project' } })
  await prisma.channel.update({ where: { id: unbound.id }, data: { projectId: foreignProject.id } })
  await assert.rejects(saveDestination(unbound.id), /readable channel/,
    'a same structural carrier cannot make a foreign owning-project channel part of this team')
  const sameProject = await prisma.project.create({ data: { organizationId: organization.id,
    teamId: team.id, name: 'Actual selected-team project' } })
  await prisma.channel.update({ where: { id: unbound.id }, data: { projectId: sameProject.id, teamId: foreign.id } })
  await saveDestination(unbound.id)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })).targetChannelId,
    unbound.id, 'an explicit permitted destination edits the same canonical reader trigger')
  assert.equal(await prisma.agentTrigger.count({ where: { agentId: reader.id } }), 1)
  const beforeEdit = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })
  const moved = await whileItWaits(prisma, actualReader.id, holdAgent(reader.id), () =>
    updateAgentTrigger(prisma, { organizationId: organization.id, triggerId: actualReader.id },
      { targetChannelId: target.id }, { actorContext: actor, editor: { userId: user.id } }))
  assert.equal(moved?.id, actualReader.id, 'Edit moves the existing canonical trigger, never creates a duplicate')
  assert.equal(moved?.targetChannelId, target.id)
  assert.notEqual(moved?.targetThreadId,
    beforeEdit.targetThreadId,
    'a changed channel resolves its matching thread instead of retaining the old channel thread')
  assert.deepEqual(moved?.config['filter'], (actualReader.config as Record<string, unknown>)['filter'])
  assert.deepEqual(moved?.config['emailSource'], (actualReader.config as Record<string, unknown>)['emailSource'])
  const receiptId = randomUUID()
  await prisma.$transaction(tx => dispatchMailboxArrival(tx, { organizationId: organization.id,
    accountId: shared.id, source: 'mailbox', userId: user.id, teamId: team.id,
    receiptId, uidFrom: 41, uidUntil: 42, uidValidity: 9, folder: 'INBOX' }))
  const arrival = await prisma.queueJob.findFirstOrThrow({ where: {
    idempotencyKey: `private-mail-arrival:${shared.id}:${receiptId}:${team.id}:${user.id}` } })
  const event = TriggerEventDispatchJobPayloadSchema.parse(arrival.payload)
  await dispatchEventTriggers(prisma, event)
  await dispatchEventTriggers(prisma, event)
  const launched = await prisma.run.findFirstOrThrow({ where: { agentId: reader.id, triggerId: actualReader.id } })
  assert.equal(launched.threadId, moved?.targetThreadId)
  assert.equal(await prisma.run.count({ where: { agentId: reader.id, triggerId: actualReader.id } }), 1,
    'real queued shared Review arrival starts once in its project channel, never a new private home')
  const savedAdmission = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })
  assert.ok(savedAdmission.targetChannelId && savedAdmission.targetThreadId)
  const launchAdmission = { agent: reader, agentId: reader.id,
    config: savedAdmission.config, triggerType: 'event' as const,
    targetChannelId: savedAdmission.targetChannelId, targetThreadId: savedAdmission.targetThreadId }
  await prisma.channelMember.deleteMany({ where: { channelId: target.id, userId: user.id } })
  await assert.rejects(assertTriggerRunAdmission(prisma, launchAdmission),
    /no longer a member of the target channel/, 'public browsing does not replace captured standing membership')
  await prisma.channelMember.create({ data: { channelId: target.id, userId: user.id } })
  const admission = { id: launched.id, agentId: reader.id, threadId: launched.threadId!,
    organizationId: organization.id, triggerId: actualReader.id, triggerDeliveryId: launched.triggerDeliveryId }
  assert.equal(await revalidateMailArrivalRun(prisma, admission), 'admitted')
  await prisma.agentBinding.deleteMany({ where: { agentId: reader.id, channelId: target.id } })
  assert.equal(await revalidateMailArrivalRun(prisma, admission), 'cancelled', 'queued retries recheck the exact target binding')
  await prisma.agentBinding.create({ data: { agentId: reader.id, channelId: target.id } })
  const currentMailbox = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: shared.id } })
  const routing = currentMailbox.mailAutomationSettings
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: {
    version: 1, teams: { [team.id]: { defaultAction: 'none', folderActions: { INBOX: 'none' }, routingTriggerIds: {} } } },
  } })
  assert.equal(await revalidateMailArrivalRun(prisma, admission), 'cancelled', 'No action does not borrow an old reader receipt')
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: routing! } })
  await prisma.queueJob.deleteMany({ where: { OR: [{ id: arrival.id }, { payload: { path: ['runId'], equals: launched.id } }] } })
  await prisma.run.update({ where: { id: launched.id }, data: { status: 'completed' } })
  const editWhere = { organizationId: organization.id, triggerId: actualReader.id }
  await prisma.channel.update({ where: { id: unbound.id }, data: { projectId: foreignProject.id } })
  await assert.rejects(updateAgentTrigger(prisma, editWhere, { targetChannelId: unbound.id },
    { actorContext: actor, editor: { userId: user.id } }), /readable channel/)
  await prisma.channel.update({ where: { id: unbound.id }, data: { teamId: team.id, projectId: sameProject.id, visibility: 'private' } })
  await prisma.channelMember.deleteMany({ where: { channelId: unbound.id, userId: user.id } })
  await assert.rejects(updateAgentTrigger(prisma, editWhere, { targetChannelId: unbound.id },
    { actorContext: actor, editor: { userId: user.id } }), /readable channel/)
  await prisma.channel.update({ where: { id: unbound.id }, data: { visibility: 'public' } })
  const editor = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: 'Current editor' } })
  editorId = editor.id
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: editor.id, role: 'admin' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: editor.id } })
  await prisma.channelMember.create({ data: { channelId: unbound.id, userId: editor.id } })
  const editorActor = AuthorizedActionContextSchema.parse({ ...actor, actor: { ...actor.actor, actorId: editor.id },
    actionContext: { ...actor.actionContext, effectiveUserId: editor.id } })
  await assert.rejects(updateAgentTrigger(prisma, editWhere, { targetChannelId: unbound.id },
    { actorContext: editorActor, editor: { userId: editor.id } }),
  { code: 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED' },
  'the current editor’s membership cannot substitute for the saved launch person')
  const unchanged = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: actualReader.id } })
  assert.equal(unchanged.targetChannelId, target.id)
  assert.deepEqual((actualReader.config as Record<string, unknown>)['emailSource'], {
    version: 1, account: { kind: 'mailbox', id: shared.id },
  })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: organization.id,
    teamId: team.id, provider: 'email', externalAccountId: shared.id, mailboxConnectionId: shared.id,
    label: 'Shared support', address: shared.address, status: 'active', monitorUserId: user.id } })
  await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: user.id,
    role: 'manager', grantedByUserId: user.id } })
  const genericPolicy = { version: 1, teams: { [team.id]: { defaultAction: reader.id,
    folderActions: { Sent: 'none' }, routingTriggerIds: { [reader.id]: actualReader.id } } } }
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: genericPolicy } })
  await assert.rejects(configureEmailTrigger(deps, viewer, actor, reader.id, {
    account: { kind: 'mailbox', id: shared.id }, name: 'Customer replies', instructions: '', replyBehavior: 'draft',
  }), /Inbox has a generic reader/)
  assert.equal(await prisma.commsEndpointAgentAccess.count({ where: { endpointId: endpoint.id } }), 0)
  const refusedClients = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: shared.id } })
  assert.deepEqual(refusedClients.mailAutomationSettings, genericPolicy,
    'Clients setup does not clear routing to make its reply role appear effective')
  const separatePolicy = { ...genericPolicy, teams: { [team.id]: { ...genericPolicy.teams[team.id],
    folderActions: { INBOX: 'none', Sent: 'none' } } } }
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { mailAutomationSettings: separatePolicy } })
  const clients = await configureEmailTrigger(deps, viewer, actor, reader.id, {
    account: { kind: 'mailbox', id: shared.id }, name: 'Customer replies', instructions: '', replyBehavior: 'draft',
  })
  assert.equal(clients.kind, 'clients')
  if (clients.kind === 'clients') assert.equal(clients.source.receivesInbox, true)
  const acceptedClients = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: shared.id } })
  assert.deepEqual(acceptedClients.mailAutomationSettings, separatePolicy,
    'No action for the generic reader preserves independent, explicitly configured Clients intake')
  const candidate = await prisma.agent.create({ data: { organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, name: 'Another responder', visibility: 'team' } })
  await assert.rejects(configureEmailTrigger(deps, viewer, actor, candidate.id, {
    account: { kind: 'mailbox', id: shared.id }, name: 'Another response', instructions: '', replyBehavior: 'draft',
  }), /already answers this channel/)
  await assert.rejects(configureEmailTrigger(deps, viewer, actor, candidate.id, {
    account: { kind: 'mailbox', id: shared.id }, name: 'No standing auto', instructions: '', replyBehavior: 'automatic',
  }), /Clients email prepares drafts for human Send/)
  assert.equal((await prisma.commsEndpointAgentAccess.findFirstOrThrow({ where: { endpointId: endpoint.id,
    mode: { in: ['draft', 'auto'] } } })).agentId, reader.id, 'common setup never replaces the existing primary')
})
