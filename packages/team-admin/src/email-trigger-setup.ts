import { Prisma } from '@prisma/client'
import { isJsonRecord, loadLedgerIdentitySettings } from '@nessie/runtime'
import { EmailTriggerSetupSchema, EmailTriggerSourceSchema,
  type AuthorizedActionContext, type EmailTriggerSetup, type EmailTriggerSetupResult } from '@nessie/schemas'
import { setCommsEndpointAgentAccess } from './comms-endpoint-agents.js'
import { authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'
import { createAgentTrigger } from './trigger-create.js'
import { captureScheduledLaunchOrigin } from './trigger-launch-origin.js'
import { ensurePersonalAssistantHomeInTransaction } from './personal-assistant-home.js'
import { mapTriggerRecord } from './trigger-core.js'
import {
  defaultTriggerConversation, refuseHereWithoutThread, triggerReportThreadId, type TriggerConversationChoice,
} from './agent-source-conversation.js'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import { mailAutomationSettings, type MailAutomationDependencies, type MailAutomationViewer } from './mail-automation-settings.js'
import { emailTriggerAgent, emailTriggerIncomingActions, readClientsEmailTriggerSources, readEmailTriggerSetupOptions } from './email-trigger-sources.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import { prepareEmailTriggerAuthority } from './email-trigger-authority.js'
import { announceConversationPlaces, triggerConversationPlace } from './agent-conversation-announce.js'

const unavailable = () => new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE',
  'This agent or registered email account is not available in your selected team.', 404)
const defaultPrompt = 'Review this newly received email using existing standing instructions and approval requirements.'

/**
 * One configuration writer for the trigger builder and its private requester tools.
 *
 * `raw.conversation` is a placement the person chose (the form, or the model
 * naming it); `options.conversationDefault` is the caller's own default, used
 * only when this creates the watch, and never counts as a choice against a
 * watch that already exists.
 */
export const configureEmailTrigger = async (
  deps: MailAutomationDependencies, viewer: MailAutomationViewer, actor: AuthorizedActionContext,
  agentId: string, raw: EmailTriggerSetup,
  options: { conversationDefault?: TriggerConversationChoice } = {},
): Promise<EmailTriggerSetupResult> => {
  const input = EmailTriggerSetupSchema.parse(raw)
  // The caller's own choice, before a PA home or a routed room's General is filled in.
  refuseHereWithoutThread(input)
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId
    || actor.tenant.teamId !== viewer.teamId) throw unavailable()
  const readAuthority = await prepareEmailTriggerAuthority(deps.prisma, viewer, actor)
  const freshViewer = await readAuthority.viewer(deps.prisma)
  if (!freshViewer) throw unavailable()
  viewer = freshViewer
  const agent = await emailTriggerAgent(deps.prisma, viewer, agentId)
  const choices = await readEmailTriggerSetupOptions(deps.prisma, viewer, agentId, actor, readAuthority, deps)
  const account = choices?.accounts.find(row => row.account.kind === input.account.kind
    && row.account.id === input.account.id)
  if (!agent || !choices || !account) throw unavailable()
  const personalAssistant = agent.agentKind === 'personal_assistant'
  if (!personalAssistant && input.replyBehavior === 'automatic') {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE',
      'Clients email prepares drafts for human Send. Configure Ask colleagues in on its account '
      + 'to authorize an exact customer reply through a colleague’s Share answer.')
  }
  if (personalAssistant && input.replyBehavior !== 'review' && !input.senderAccount) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_CORRESPONDENT_REQUIRED', 'Choose the registered account whose emails may receive replies.')
  }
  if (personalAssistant && input.replyBehavior === 'automatic' && !account.automaticReplyEligible) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE', 'Automatic replies are not available for this email provider.')
  }
  if (input.senderAccount && (!personalAssistant || !choices.correspondents.some(row =>
    row.account.kind === input.senderAccount?.kind && row.account.id === input.senderAccount.id))) throw unavailable()
  if (!personalAssistant && input.replyBehavior !== 'review') {
    if (!account.clientsEndpointId || input.senderAccount) throw unavailable()
    if (input.instructions) throw new EmailTriggerSetupError('EMAIL_TRIGGER_CLIENTS_INSTRUCTIONS',
      'Clients replies use this agent’s saved instructions. Change them on its Instructions tab.')
    const authority = await prepareEmailTriggerAuthority(deps.prisma, viewer, actor)
    await setCommsEndpointAgentAccess(deps.prisma, { organizationId: viewer.organizationId,
      endpointId: account.clientsEndpointId, agentId, mode: 'draft',
      actorUserId: viewer.userId, readerAuthority: authority.decision,
      beforeEndpointLock: async tx => {
        await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${input.account.id}::uuid FOR UPDATE`
      }, authorize: async (tx, endpoint) => {
        const client = tx as unknown as typeof deps.prisma
        const currentViewer = await authority.viewer(client)
        if (!currentViewer?.isManager || endpoint.teamId !== viewer.teamId) return false
        if (await authorizeCommsEndpointReader(client, endpoint.id, viewer.userId, authority.decision) !== 'allowed') return false
        const mailbox = await tx.mailboxConnection.findFirst({ where: { id: input.account.id,
          organizationId: viewer.organizationId, teamId: viewer.teamId, ownerUserId: null, status: 'active' },
        select: { mailAutomationSettings: true } })
        if (!mailbox) return false
        const incoming = emailTriggerIncomingActions(mailbox.mailAutomationSettings, viewer.teamId)
        if (incoming.inboxEffectiveAction !== 'none' && (incoming.inboxEffectiveAction !== agentId
          || incoming.inboxReaderHasTrigger)) throw new EmailTriggerSetupError('EMAIL_TRIGGER_INBOX_OVERRIDE',
          'Inbox has a generic reader. Change Incoming mail actions before enabling this Clients reply behavior.')
        return true
      } })
    const source = (await readClientsEmailTriggerSources(deps.prisma, viewer, agentId, actor))
      .find(row => row.endpointId === account.clientsEndpointId)
    if (!source) throw unavailable()
    const refreshed = await readEmailTriggerSetupOptions(deps.prisma, viewer, agentId, actor, undefined, deps)
    const refreshedAccount = refreshed?.accounts.find(row => row.account.id === input.account.id)
    const incomingMailActions = refreshedAccount?.incomingMailActions
    if (!incomingMailActions) throw unavailable()
    return { kind: 'clients', source, incomingMailActions }
  }
  if (!account.readerEligible) throw new EmailTriggerSetupError('EMAIL_TRIGGER_READER_ACCESS_REQUIRED',
    'This agent needs mailbox read access and enabled mail tools. Review Access on the registered account.', 403)
  if (personalAssistant && !account.personal) throw unavailable()
  const source = EmailTriggerSourceSchema.parse({ version: 1, account: input.account,
    ...(input.senderAccount ? { senderAccount: input.senderAccount } : {}) })
  if (!personalAssistant) {
    const saved = await mailAutomationSettings(deps, viewer, actor,
      { id: input.account.id, kind: input.account.kind === 'provider' ? 'comms' : 'mailbox' },
      { defaultAction: agentId, folderActions: {} }, undefined, undefined,
      { agentId, name: input.name, prompt: input.instructions || defaultPrompt, source,
        targetChannelId: input.targetChannelId, targetThreadId: input.targetThreadId,
        ...(input.conversation ? { conversation: input.conversation } : {}) })
    if (!saved || typeof saved === 'string') throw unavailable()
    const trigger = await deps.prisma.agentTrigger.findFirst({ where: { agentId, AND: [
      { config: { path: ['emailSource', 'account', 'id'], equals: input.account.id } },
      { config: { path: ['createdByUserId'], equals: viewer.userId } },
      { config: { path: ['mailboxRouting', 'teamId'], equals: viewer.teamId } },
    ] }, orderBy: { createdAt: 'desc' } })
    if (!trigger) throw unavailable()
    return { kind: 'trigger', trigger: mapTriggerRecord(trigger), incomingMailActions: emailTriggerIncomingActions({
      version: 1, teams: { [viewer.teamId]: { defaultAction: saved.defaultAction, folderActions: saved.folderActions,
        inboxFolderId: saved.inboxFolderId, inboxAgentIds: saved.inboxAgentIds,
        routingTriggerIds: { [agentId]: trigger.id } } },
    }, viewer.teamId) }
  }
  // The PA watch is independent of the root reader. It never rewrites legacy
  // notifications, folder choices or Clients roles. Dispatch owns precedence.
  const capture = captureScheduledLaunchOrigin({ actorContext: actor,
    ledgerSigningConfigured: loadLedgerIdentitySettings() !== null })
  if (capture.kind !== 'captured') throw unavailable()
  const writeAuthority = await prepareEmailTriggerAuthority(deps.prisma, viewer, actor)
  const watch = await deps.prisma.$transaction(async tx => {
    if (input.account.kind === 'mailbox') {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${input.account.id}::uuid FOR UPDATE`
    } else await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${input.account.id}::uuid FOR UPDATE`
    const lockedViewer = await writeAuthority.viewer(tx as unknown as typeof deps.prisma)
    if (!lockedViewer) throw unavailable()
    viewer = lockedViewer
    const locked = input.account.kind === 'mailbox'
      ? await tx.mailboxConnection.findFirst({ where: { id: input.account.id, organizationId: viewer.organizationId,
        ownerUserId: viewer.userId, teamId: null, status: 'active' }, select: { mailAutomationSettings: true } })
      : await tx.commsConnection.findFirst({ where: { id: input.account.id, organizationId: viewer.organizationId,
        ownerUserId: viewer.userId, teamId: viewer.teamId, status: 'active', provider: { in: ['google', 'microsoft'] } },
      select: { mailAutomationSettings: true } })
    if (!locked || !await mailAutomationAgentAuthorized(tx as unknown as typeof deps.prisma, {
      accountId: input.account.id, source: input.account.kind, organizationId: viewer.organizationId,
      teamId: viewer.teamId, ownerUserId: viewer.userId, agentId,
      uoaMembershipVerified: viewer.uoaMembershipVerified,
    })) throw unavailable()
    const incoming = emailTriggerIncomingActions(locked.mailAutomationSettings, viewer.teamId,
      account.incomingMailActions.inboxFolderId)
    if (incoming.inboxEffectiveAction !== 'none') {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_INBOX_OVERRIDE',
        'Inbox has a generic reader. Choose No action in Incoming mail actions before setting up this independent private watch.')
    }
    const target = input.targetChannelId || input.targetThreadId ? input
      : await ensurePersonalAssistantHomeInTransaction(tx, { agentId,
        organizationId: viewer.organizationId, teamId: viewer.teamId, userId: viewer.userId })
    const targetChannelId = 'channelId' in target ? target.channelId : target.targetChannelId
    const targetThreadId = 'threadId' in target ? target.threadId : target.targetThreadId
    const watches = await tx.agentTrigger.findMany({ where: { type: 'event', agent: {
      organizationId: viewer.organizationId, agentKind: 'personal_assistant' }, AND: [
      { config: { path: ['emailSource', 'account', 'id'], equals: input.account.id } },
      { config: { path: ['createdByUserId'], equals: viewer.userId } },
    ] } })
    const existing = watches.find(row => {
      const parsed = EmailTriggerSourceSchema.safeParse(isJsonRecord(row.config) ? row.config['emailSource'] : null)
      return parsed.success && parsed.data.account.kind === input.account.kind
        && parsed.data.senderAccount?.kind === input.senderAccount?.kind
        && parsed.data.senderAccount?.id === input.senderAccount?.id
    })
    const existingTeam = existing && isJsonRecord(existing.config) && isJsonRecord(existing.config['launchOrigin'])
      ? existing.config['launchOrigin']['teamId'] : null
    if (existing && (existing.agentId !== agentId || existingTeam !== viewer.teamId
      || (targetChannelId && existing.targetChannelId !== targetChannelId)
      // Only a thread the caller named can conflict, and neither of the watch's own is another place: the form
      // names the thread it reports to (the record's `targetThreadId`), a chat re-saving it names the thread it was
      // set up from. The home's default thread is not named, so it never conflicts with a conversation of its own.
      || (input.targetThreadId && input.targetThreadId !== triggerReportThreadId(existing)
        && input.targetThreadId !== existing.targetThreadId)
      // "Post in this conversation instead" is a place of its own: a watch reporting anywhere else conflicts,
      // the thread it was set up from included; the person moves it with Move updates.
      || (input.conversation === 'here' && triggerReportThreadId(existing) !== input.targetThreadId)
      // A conversation of its own, chosen: a watch that reports at its target (no report thread, or one equal to
      // the target, as a "here" is stored) is in the chat it was set up from or the main conversation, so saving
      // would leave it there. One whose report thread differs from its target (its own conversation, or one its
      // updates were moved to) re-saves. The caller's default (`conversationDefault`) is no choice and never conflicts.
      || (input.conversation === 'own'
        && (existing.reportThreadId === null || existing.reportThreadId === existing.targetThreadId)))) {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_DESTINATION_CONFLICT',
        'This email watch already exists and posts somewhere else. To change where it posts, move its updates.')
    }
    const config = { events: ['comms.email.received'], filter: { connectionId: input.account.id },
      prompt: input.instructions || (isJsonRecord(existing?.config) && typeof existing.config['prompt'] === 'string'
        ? existing.config['prompt'] : defaultPrompt) }
    const created = existing ? mapTriggerRecord(existing)
      : await createAgentTrigger(tx as unknown as typeof deps.prisma,
      agentId, { type: 'event', name: input.name, enabled: true, config, targetChannelId, targetThreadId,
        conversation: input.conversation ?? options.conversationDefault ?? defaultTriggerConversation(input) }, {
        actorContext: actor, authorUserId: viewer.userId, authorUoaIdentity: actor.actionContext.uoaIdentity,
        launchOrigin: capture.launchOrigin,
      })
    if (!created) throw unavailable()
    const stamped = await tx.agentTrigger.update({ where: { id: created.id }, data: { name: input.name,
      config: { ...(existing && isJsonRecord(existing.config) ? existing.config : created.config), ...config,
        emailSource: source as unknown as Prisma.InputJsonValue, emailReplyBehavior: input.replyBehavior,
        authorUserId: viewer.userId, createdByUserId: viewer.userId,
        launchOrigin: capture.launchOrigin as unknown as Prisma.InputJsonValue,
      } as Prisma.InputJsonValue } })
    return { kind: 'trigger' as const, trigger: mapTriggerRecord(stamped),
      incomingMailActions: incoming }
  })
  // A re-save keeps the watch where it reports, so its one place is announced once it commits.
  if (deps.realtime) {
    await announceConversationPlaces(deps.realtime, [await triggerConversationPlace(deps.prisma, watch.trigger.id)])
  }
  return watch
}
