import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { mailAutomationTeamSettings, type ClientsEmailTriggerSource,
  type EmailTriggerAccountRef, type EmailTriggerSetupOptions } from '@nessie/schemas'
import { authorizeCommsEndpointReader } from './comms-endpoint-monitor.js'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import { mailboxPersonalAssistantWhere } from './mailbox-agent-access.js'
import type { MailAutomationViewer } from './mail-automation-settings.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'

/** Minimal account facts behind setup and presentation; no credential or provider content is selected. */
export const readEmailTriggerAccounts = async (prisma: PrismaClient, viewer: MailAutomationViewer) => {
  const [mailboxes, providers] = await Promise.all([
    prisma.mailboxConnection.findMany({ where: { organizationId: viewer.organizationId, status: 'active', OR: [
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

/** Current configured Clients wakes, with their actual owning doorway rather than manufactured triggers. */
export const readClientsEmailTriggerSources = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, agentId: string,
  authorize: typeof authorizeCommsEndpointReader = authorizeCommsEndpointReader,
): Promise<ClientsEmailTriggerSource[]> => {
  if (!await emailTriggerAgent(prisma, viewer, agentId)) return []
  const rows = await prisma.commsEndpointAgentAccess.findMany({ where: { agentId,
    organizationId: viewer.organizationId, mode: { in: ['draft', 'auto'] }, endpoint: {
      organizationId: viewer.organizationId, teamId: viewer.teamId, provider: 'email',
      status: { in: ['active', 'read_only'] }, mailboxConnection: {
        is: { organizationId: viewer.organizationId, ownerUserId: null, teamId: viewer.teamId, status: 'active' } },
    } }, select: { mode: true, endpoint: { select: {
      id: true, label: true, mailboxConnectionId: true, status: true,
    } } }, orderBy: { endpointId: 'asc' } })
  const result: ClientsEmailTriggerSource[] = []
  for (const row of rows) {
    if (!row.endpoint.mailboxConnectionId) continue
    const reach = await authorize(prisma, row.endpoint.id, viewer.userId)
    if (reach === 'unavailable') throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
      'Current email access could not be checked. Try again when identity authority is available.', 503)
    if (reach !== 'allowed') continue
    result.push({ source: 'clients_email', endpointId: row.endpoint.id, agentId,
      accountId: row.endpoint.mailboxConnectionId, label: row.endpoint.label,
      mode: row.mode as 'draft' | 'auto', status: row.endpoint.status as 'active' | 'read_only',
      settingsUrl: `/comms/accounts/${row.endpoint.id}` })
  }
  return result
}

/** The builder and its chat mirror offer the same current, registered choices. */
export const readEmailTriggerSetupOptions = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, agentId: string,
): Promise<EmailTriggerSetupOptions | null> => {
  const agent = await emailTriggerAgent(prisma, viewer, agentId)
  if (!agent || agent.systemSlug || (!viewer.isManager && agent.agentKind !== 'personal_assistant')) return null
  const records = await readEmailTriggerAccounts(prisma, viewer)
  const accounts: EmailTriggerSetupOptions['accounts'] = []
  for (const row of records) {
    const current = mailAutomationTeamSettings(row.settings, viewer.teamId)
    const currentReader = current && current.defaultAction !== 'none' && current.defaultAction !== 'inherit'
      ? await emailTriggerAgent(prisma, viewer, current.defaultAction) : null
    const readerName = currentReader ? await prisma.agent.findUnique({
      where: { id: currentReader.id }, select: { name: true } }) : null
    const endpoint = row.personal ? null : await prisma.commsEndpoint.findFirst({ where: {
      mailboxConnectionId: row.account.id, organizationId: viewer.organizationId, teamId: viewer.teamId,
      provider: 'email', status: { not: 'disconnected' },
    }, select: { id: true } })
    const clientsReach = endpoint && agent.agentKind === 'shared' && agent.visibility === 'team' && !agent.systemManaged
      ? await authorizeCommsEndpointReader(prisma, endpoint.id, viewer.userId) : 'denied'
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
        organizationId: viewer.organizationId, teamId: viewer.teamId, ownerUserId: viewer.userId, agentId }),
      explicitFolderCount: Object.keys(current?.folderActions ?? {}).length,
      ...(readerName && currentReader ? { currentReader: { agentId: currentReader.id, name: readerName.name } } : {}),
      ...(clientsAllowed ? { clientsEndpointId: endpoint.id } : {}),
      ...(primary ? { clientsResponder: { agentId: primary.agentId, name: primary.agent.name,
        mode: primary.mode as 'draft' | 'auto' } } : {}),
    })
  }
  return { accounts, correspondents: records.map(({ account, label }) => ({ account, label })) }
}
