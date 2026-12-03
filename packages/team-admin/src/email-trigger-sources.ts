import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { clientsResponderOwnsMailArrival, mailAutomationTeamSettings, resolveMailAutomationAction,
  resolveMailAutomationRecipients,
  type AuthorizedActionContext, type ClientsEmailTriggerSource,
  type EmailTriggerAccountRef, type EmailTriggerSetupOptions } from '@nessie/schemas'
import { authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import { mailboxPersonalAssistantWhere } from './mailbox-agent-access.js'
import type { MailAutomationDependencies, MailAutomationViewer } from './mail-automation-settings.js'
import { readMailAutomationFolders } from './mail-automation-folders.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'
import { prepareEmailTriggerAuthority, type EmailTriggerAuthority } from './email-trigger-authority.js'
import { isPersonalAssistantAgent } from './personal-assistant-triggers.js'

export const emailTriggerIncomingActions = (stored: unknown, teamId: string, discoveredInboxId?: string) => {
  const current = mailAutomationTeamSettings(stored, teamId)
  const inboxFolderId = current?.inboxFolderId ?? discoveredInboxId ?? 'INBOX'
  const placement = { inboxFolderId }
  const inboxEffectiveAction = resolveMailAutomationAction(stored, teamId, [inboxFolderId], placement)
  const inboxReaderAgentIds = resolveMailAutomationRecipients(stored, teamId, [inboxFolderId], placement)
  return { defaultAction: current?.defaultAction ?? 'none' as const,
    inboxFolderAction: current?.folderActions[inboxFolderId] ?? 'inherit' as const, inboxEffectiveAction,
    inboxFolderId, inboxReaderAgentIds,
    inboxReaderHasTrigger: inboxReaderAgentIds.some(id => !!current?.routingTriggerIds[id]) }
}

/** Minimal account facts behind setup and presentation; no credential or provider content is selected. */
export const readEmailTriggerAccounts = async (prisma: PrismaClient, viewer: MailAutomationViewer) => {
  const [mailboxes, providers] = await Promise.all([
    prisma.mailboxConnection.findMany({ where: { organizationId: viewer.organizationId, status: 'active', clientsOnly: false, OR: [
      { ownerUserId: viewer.userId, teamId: null },
      ...(viewer.isManager ? [{ ownerUserId: null, teamId: viewer.teamId }] : []),
    ] }, select: { id: true, address: true, label: true, ownerUserId: true, mailAutomationSettings: true } }),
    prisma.commsConnection.findMany({ where: { organizationId: viewer.organizationId,
      ownerUserId: viewer.userId, teamId: viewer.teamId, status: 'active', provider: { in: ['google', 'microsoft'] } },
    select: { id: true, externalUserId: true, provider: true, mailAutomationSettings: true } }),
  ])
  return [
    ...mailboxes.map(row => ({ account: { kind: 'mailbox' as const, id: row.id },
      label: row.label ? `${row.label} · ${row.address}` : row.address,
      personal: row.ownerUserId !== null, provider: 'mailbox', settings: row.mailAutomationSettings })),
    ...providers.map(row => ({ account: { kind: 'provider' as const, id: row.id },
      label: row.externalUserId, personal: true, provider: row.provider, settings: row.mailAutomationSettings })),
  ]
}

export const emailTriggerAgent = (prisma: PrismaClient, viewer: MailAutomationViewer, agentId: string) =>
  prisma.agent.findFirst({ where: { AND: [{ id: agentId, organizationId: viewer.organizationId, deletedAt: null },
    { OR: [buildVisibleAgentWhere({ ...viewer }), mailboxPersonalAssistantWhere(viewer.userId)] }] },
  select: { id: true, agentKind: true, visibility: true, systemManaged: true, systemSlug: true } })

/** The documented PA author reader, with the live requester and selected team still current. */
export const readOwnPersonalAssistantTriggerHolder = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string,
) => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return null
  if (!await isPersonalAssistantAgent(prisma, { agentId, organizationId: actor.tenant.organizationId })) return null
  const viewer = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    userId: actor.actor.actorId, isManager: false }
  const authority = await prepareEmailTriggerAuthority(prisma, viewer, actor)
  const current = await authority.viewer(prisma)
  if (!current) return null
  const agent = await emailTriggerAgent(prisma, current, agentId)
  return agent?.agentKind === 'personal_assistant' && agent.systemManaged
    ? { authorUserId: current.userId, teamId: current.teamId } : null
}

/** Current Clients roles and the persisted trigger once the role has received a wake. */
export const readClientsEmailTriggerSources = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, agentId: string, actor: AuthorizedActionContext,
  authority?: EmailTriggerAuthority,
  authorize: typeof authorizeCommsEndpointReader = authorizeCommsEndpointReader,
): Promise<ClientsEmailTriggerSource[]> => {
  const live = authority ?? await prepareEmailTriggerAuthority(prisma, viewer, actor)
  const currentViewer = await live.viewer(prisma)
  if (!currentViewer) return []
  viewer = currentViewer
  if (!await emailTriggerAgent(prisma, viewer, agentId)) return []
  const rows = await prisma.commsEndpointAgentAccess.findMany({ where: { agentId,
    organizationId: viewer.organizationId, mode: { in: ['draft', 'auto'] }, endpoint: {
      organizationId: viewer.organizationId, teamId: viewer.teamId, provider: 'email',
      status: { in: ['active', 'read_only'] }, OR: [
        { mailboxConnection: { is: { organizationId: viewer.organizationId, ownerUserId: null,
          teamId: viewer.teamId, status: 'active' } } },
        { audience: 'team', gmailConnection: { is: { organizationId: viewer.organizationId,
          teamId: viewer.teamId, provider: 'google', status: 'active' } } },
      ],
    } }, select: { id: true, mode: true, endpoint: { select: {
      id: true, label: true, mailboxConnectionId: true, gmailConnectionId: true, status: true,
      mailboxConnection: { select: { mailAutomationSettings: true } },
      gmailConnection: { select: { mailAutomationSettings: true } },
    } } }, orderBy: { endpointId: 'asc' } })
  const triggers = rows.length ? await prisma.agentTrigger.findMany({ where: { agentId,
    managedSourceKey: { in: rows.map(row => `clients.reply:${row.id}`) } },
    select: { id: true, managedSourceKey: true } }) : []
  const triggerByKey = new Map(triggers.map(trigger => [trigger.managedSourceKey, trigger.id]))
  const result: ClientsEmailTriggerSource[] = []
  for (const row of rows) {
    const accountId = row.endpoint.mailboxConnectionId ?? row.endpoint.gmailConnectionId
    if (!accountId) continue
    const reach = await authorize(prisma, row.endpoint.id, viewer.userId, live.decision)
    if (reach === 'unavailable') throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
      'Current email access could not be checked. Try again when identity authority is available.', 503)
    if (reach !== 'allowed') continue
    const triggerId = triggerByKey.get(`clients.reply:${row.id}`)
    result.push({ source: 'clients_email', endpointId: row.endpoint.id, agentId,
      ...(triggerId ? { triggerId } : {}),
      accountId, label: row.endpoint.label,
      mode: 'draft', status: row.endpoint.status as 'active' | 'read_only',
      settingsUrl: `/comms/accounts/${row.endpoint.id}`,
      receivesInbox: row.endpoint.status === 'active' && clientsResponderOwnsMailArrival(
        row.endpoint.mailboxConnection?.mailAutomationSettings ?? row.endpoint.gmailConnection?.mailAutomationSettings,
        viewer.teamId, 'INBOX', agentId) })
  }
  return result
}

/** The builder and its chat mirror offer the same current, registered choices. */
export const readEmailTriggerSetupOptions = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, agentId: string, actor: AuthorizedActionContext,
  authority?: EmailTriggerAuthority,
  mailDeps?: MailAutomationDependencies,
): Promise<EmailTriggerSetupOptions | null> => {
  const live = authority ?? await prepareEmailTriggerAuthority(prisma, viewer, actor)
  const currentViewer = await live.viewer(prisma)
  if (!currentViewer) return null
  viewer = currentViewer
  const agent = await emailTriggerAgent(prisma, viewer, agentId)
  if (!agent || agent.systemSlug || (!viewer.isManager && agent.agentKind !== 'personal_assistant')) return null
  const records = await readEmailTriggerAccounts(prisma, viewer)
  const accounts: EmailTriggerSetupOptions['accounts'] = []
  for (const row of records) {
    const current = mailAutomationTeamSettings(row.settings, viewer.teamId)
    let graphInboxId: string | undefined
    if (mailDeps && row.provider === 'microsoft' && current && !current.inboxFolderId
      && Object.keys(current.folderActions).length > 0) {
      const folders = await readMailAutomationFolders(mailDeps, { kind: 'comms', id: row.account.id }).catch(() => [])
      graphInboxId = folders.find(folder => folder.inbox)?.id
      if (!graphInboxId) continue
    }
    const incoming = emailTriggerIncomingActions(row.settings, viewer.teamId, graphInboxId)
    const currentReaderId = incoming.inboxReaderAgentIds.includes(agentId) ? agentId : incoming.inboxReaderAgentIds[0]
    const currentReader = currentReaderId ? await emailTriggerAgent(prisma, viewer, currentReaderId) : null
    const readerName = currentReader ? await prisma.agent.findUnique({
      where: { id: currentReader.id }, select: { name: true } }) : null
    const endpoint = row.personal ? null : await prisma.commsEndpoint.findFirst({ where: {
      mailboxConnectionId: row.account.id, organizationId: viewer.organizationId, teamId: viewer.teamId,
      provider: 'email', status: { not: 'disconnected' },
    }, select: { id: true } })
    const clientsReach = endpoint && agent.agentKind === 'shared' && agent.visibility === 'team' && !agent.systemManaged
      ? await authorizeCommsEndpointReader(prisma, endpoint.id, viewer.userId, live.decision) : 'denied'
    if (clientsReach === 'unavailable') throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
      'Current email access could not be checked. Try again when identity authority is available.', 503)
    const clientsAllowed = endpoint && clientsReach === 'allowed'
    const primary = clientsAllowed ? await prisma.commsEndpointAgentAccess.findFirst({ where: {
      endpointId: endpoint.id, mode: { in: ['draft', 'auto'] }, agent: {
        organizationId: viewer.organizationId, teamId: viewer.teamId },
    }, select: { agentId: true, mode: true, agent: { select: { name: true } } } }) : null
    const ref: EmailTriggerAccountRef = row.account
    accounts.push({ account: ref, label: row.label, personal: row.personal,
      automaticReplyEligible: agent.agentKind === 'personal_assistant' && row.personal
        && (row.provider === 'mailbox' || row.provider === 'google'),
      readerEligible: await mailAutomationAgentAuthorized(prisma, { accountId: ref.id, source: ref.kind,
        organizationId: viewer.organizationId, teamId: viewer.teamId, ownerUserId: viewer.userId, agentId,
        uoaMembershipVerified: viewer.uoaMembershipVerified }),
      explicitFolderCount: Object.keys(current?.folderActions ?? {}).length,
      incomingMailActions: incoming,
      ...(readerName && currentReader ? { currentReader: { agentId: currentReader.id, name: readerName.name } } : {}),
      ...(clientsAllowed ? { clientsEndpointId: endpoint.id } : {}),
      ...(primary ? { clientsResponder: { agentId: primary.agentId, name: primary.agent.name,
        mode: 'draft' as const } } : {}),
    })
  }
  return { accounts, correspondents: records.map(({ account, label }) => ({ account, label })) }
}
