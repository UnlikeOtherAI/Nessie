import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import { EmailTriggerSetupResultSchema, EmailTriggerSetupSchema, EmailTriggerSourceSchema,
  type EmailTriggerSetupOptions } from '@nessie/schemas'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../src/lib/api-client'
import { TriggerEditorDialog } from '../../src/components/features/triggers/TriggerEditorDialog'
import { TriggerDetailFixture } from './TriggerDetailFixture'
import { AgentTriggerPanel } from '../../src/components/features/agents/AgentTriggerPanel'
import { PA_DM, PA_ID, personalAssistant } from './personal-assistant-fixture'
import { emailReplyConsentGet, emailReplyConsentPost,
  replyConsentProjectId, replyConsentTrigger } from './email-reply-consent'

export const EMAIL_ACCOUNT = '60000000-0000-4000-8000-000000000081'
export const EMAIL_PERSONAL = '60000000-0000-4000-8000-000000000082'
export const EMAIL_SENDER = '60000000-0000-4000-8000-000000000083'
export const EMAIL_ENDPOINT = '60000000-0000-4000-8000-000000000084'
export const EMAIL_CHILD = '60000000-0000-4000-8000-000000000085'
const EMAIL_TRIGGER = '60000000-0000-4000-8000-000000000086'
const OTHER_READER = '60000000-0000-4000-8000-000000000004'
let savedWatch: AgentTriggerRecord | undefined
// The Inbox handover's one write, and the owner's Save approving its watch.
let handedOver = false
let savedConsent: { state: 'pending' | 'active' | 'revoked'; expiresAt: string | null } | null = null
const SAVED_CONSENT = '60000000-0000-4000-8000-000000000089'
declare global { interface Window { __emailTriggerReadback?: AgentTriggerRecord } }
let sharedTargets: ChannelRecord[] = []
const root = { defaultAction: 'none' as const, inboxFolderAction: 'inherit' as const,
  inboxEffectiveAction: 'none' as const, inboxReaderHasTrigger: false }

const legacy = (): AgentTriggerRecord => ({ id: EMAIL_TRIGGER, agentId: PA_ID, type: 'event',
  visibility: 'private', targetChannelId: PA_DM, targetThreadId: EMAIL_CHILD, enabled: true, status: 'active',
  name: 'Business notifications',
  createdAt: '2026-10-14T09:00:00Z', updatedAt: '2026-10-14T09:00:00Z',
  config: { events: ['comms.email.received'], filter: { source: 'mailbox', connectionId: EMAIL_PERSONAL },
    prompt: 'Keep the existing business notification instructions.' } }) as AgentTriggerRecord

const options = (personal: boolean, conflict: boolean, noAccess: boolean): EmailTriggerSetupOptions => ({
  accounts: [{ account: { kind: 'mailbox', id: personal ? EMAIL_PERSONAL : EMAIL_ACCOUNT },
    label: noAccess ? 'Decisions · hello@example.test'
      : personal ? 'Business · business@example.test' : 'Support · support@example.test',
    personal, readerEligible: !noAccess, automaticReplyEligible: personal, explicitFolderCount: 1,
    ...(!personal && !noAccess ? { clientsEndpointId: EMAIL_ENDPOINT } : {}),
    ...(conflict ? { currentReader: { agentId: OTHER_READER, name: 'Lena' } } : {}),
    incomingMailActions: conflict ? { ...root, inboxFolderAction: OTHER_READER,
      inboxEffectiveAction: OTHER_READER, inboxReaderHasTrigger: true } : root }],
  correspondents: [{ account: { kind: 'mailbox', id: EMAIL_SENDER }, label: 'Registered colleague · colleague@example.test' }],
})

const source = (agentId: string, blocked = false) => ({ source: 'clients_email' as const,
  endpointId: blocked ? '60000000-0000-4000-8000-000000000087' : EMAIL_ENDPOINT,
  accountId: blocked ? '60000000-0000-4000-8000-000000000088' : EMAIL_ACCOUNT,
  label: blocked ? 'Customer mailbox with generic reader' : 'Support customer email', agentId,
  mode: blocked ? 'auto' as const : 'draft' as const, status: 'active' as const,
  receivesInbox: !blocked, settingsUrl: '/comms/accounts/' + (blocked
    ? '60000000-0000-4000-8000-000000000087' : EMAIL_ENDPOINT) })

export const emailTriggerGet = (url: URL, params: URLSearchParams, agentId: string): unknown => {
  const consent = emailReplyConsentGet(url)
  if (consent !== undefined) return consent
  if (params.get('scenario') === 'email-consent' && url.pathname === '/api/v1/tasks/projects') {
    return [{ id: replyConsentProjectId, name: 'Project decisions' }]
  }
  if (params.get('scenario') === 'email-consent' && url.pathname.endsWith('/email-trigger-options')) {
    const selected = options(true, false, false)
    const source = EmailTriggerSourceSchema.parse(replyConsentTrigger.config.emailSource)
    return { ...selected, accounts: [{ ...selected.accounts[0]!, account: source.account }],
      correspondents: [{ account: source.senderAccount, label: 'Deepwater · hello@deepwater.test' }] }
  }
  if (savedWatch && url.pathname === `/api/v1/workflows/triggers/${savedWatch.id}/email-replies`) return savedConsentView()
  if (url.pathname.endsWith('/mail-automation')) return mailAutomation(params)
  if (url.pathname.endsWith('/email-trigger-options')) return options(url.pathname.includes(PA_ID),
    params.has('inbox-conflict') && !handedOver, params.has('no-access'))
  if (url.pathname.endsWith('/trigger-sources')) return ['email-sources', 'email-dashboard'].includes(params.get('scenario') ?? '')
    ? [source(agentId), source(agentId, true)] : []
  if (params.get('scenario') === 'email-private-panel' && url.pathname.endsWith('/triggers')) {
    return [legacy(), { ...legacy(), id: EMAIL_SENDER, name: 'Home notification', targetThreadId: EMAIL_ACCOUNT }]
  }
  return undefined
}

/** The mailbox's folder choices, as the Inbox line's handover reads and writes them. */
const mailAutomation = (params: URLSearchParams) => ({ canManage: true, defaultAction: 'none',
  folderActions: params.has('inbox-conflict') && !handedOver ? { INBOX: OTHER_READER } : {},
  folders: [{ id: 'INBOX', name: 'Inbox', excluded: false }, { id: 'Junk', name: 'Junk', excluded: true }],
  agents: [{ id: OTHER_READER, name: 'Lena' }, { id: '60000000-0000-4000-8000-000000000001', name: 'CTO' }] })

const savedConsentView = () => ({ canApprove: true, requests: savedConsent && savedWatch ? [{
  id: SAVED_CONSENT, triggerId: savedWatch.id, state: savedConsent.state, expiresAt: savedConsent.expiresAt,
  accountName: 'Business', senderName: 'Registered colleague', projectName: null,
  scope: { version: 1, agentId: PA_ID, account: { kind: 'mailbox', id: EMAIL_PERSONAL },
    accountAddress: 'business@example.test', senderAccount: { kind: 'mailbox', id: EMAIL_SENDER },
    senderAddress: 'colleague@example.test', targetChannelId: PA_DM, targetThreadId: EMAIL_CHILD,
    instructions: String(savedWatch.config.prompt) } }] : [] })

/** The editor's Save on an automatic watch: the request, then the owner's approval of exactly it. */
const savedConsentPost = (path: string, body: unknown, posted: Array<{ body: unknown; path: string }>) => {
  if (!savedWatch || !path.startsWith(`/api/v1/workflows/triggers/${savedWatch.id}/email-replies/`)) return undefined
  posted.push({ path, body })
  if (path.endsWith('/request')) savedConsent = { state: 'pending', expiresAt: null }
  if (path.endsWith(`/${SAVED_CONSENT}/approve`)) savedConsent = { state: 'active', expiresAt: '2026-11-13T09:00:00.000Z' }
  if (path.endsWith(`/${SAVED_CONSENT}/revoke`)) savedConsent = { state: 'revoked', expiresAt: null }
  return savedConsentView()
}

export const emailTriggerPost = (path: string, raw: unknown, params: URLSearchParams,
  posted: Array<{ body: unknown; path: string }>): unknown => {
  const consent = emailReplyConsentPost(path, raw as Record<string, unknown>)
  if (consent !== undefined) return consent
  const saved = savedConsentPost(path, raw, posted)
  if (saved !== undefined) return saved
  if (!path.endsWith('/email-trigger')) return undefined
  const input = EmailTriggerSetupSchema.parse(raw)
  posted.push({ path, body: input })
  if (params.has('join-required')) throw new ApiClientError('Join channel', 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED', 409)
  if (params.has('inbox-conflict') && !handedOver) {
    throw new ApiClientError('Inbox conflict', 'EMAIL_TRIGGER_INBOX_OVERRIDE', 409)
  }
  const agentId = path.split('/')[5]!
  const clients = agentId !== PA_ID && input.replyBehavior !== 'review'
  const result = EmailTriggerSetupResultSchema.parse(clients
    ? { kind: 'clients', source: source(agentId), incomingMailActions: root }
    : { kind: 'trigger', trigger: { ...legacy(), agentId, visibility: agentId === PA_ID ? 'private' : 'team',
      name: input.name,
      targetChannelId: input.targetChannelId ?? PA_DM, targetThreadId: input.targetThreadId ?? EMAIL_CHILD,
      config: { events: ['comms.email.received'], filter: { connectionId: input.account.id }, prompt: input.instructions,
        emailSource: { version: 1, account: input.account, senderAccount: input.senderAccount },
        emailReplyBehavior: input.replyBehavior } }, incomingMailActions: root })
  if (result.kind === 'trigger') savedWatch = result.trigger
  return result
}

export const EmailDoorwayFixture = () => {
  const location = useLocation()
  if (savedWatch?.agentId === PA_ID && location.pathname.endsWith(savedWatch.id)) {
    return <div data-testid="email-doorway"><TriggerDetailFixture trigger={savedWatch} registry={{
      agentsById: new Map([[PA_ID, personalAssistant]]), channelsById: new Map(),
      workflowInstallationsById: new Map(), workflowTemplatesById: new Map(),
    }} /></div>
  }
  return <p data-testid="email-doorway">{location.pathname + location.search}</p>
}

export const emailTriggerPut = (path: string, body: unknown) => {
  if (path.endsWith('/mail-automation')) {
    const routing = body as { defaultAction: string; folderActions: Record<string, string> }
    handedOver = !Object.hasOwn(routing.folderActions, 'INBOX')
    return { ...mailAutomation(new URLSearchParams(location.search)), ...routing }
  }
  if (path !== '/api/v1/workflows/triggers/' + EMAIL_TRIGGER || !savedWatch || savedWatch.agentId === PA_ID) return undefined
  if (new URLSearchParams(location.search).has('join-required')) {
    throw new ApiClientError('Join channel', 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED', 409)
  }
  const input = body as Partial<AgentTriggerRecord>
  const target = sharedTargets.find(channel => channel.id === input.targetChannelId)
  savedWatch = { ...savedWatch, ...input, config: { ...savedWatch.config, ...input.config },
    targetThreadId: target?.defaultThreadId ?? savedWatch.targetThreadId }
  window.__emailTriggerReadback = savedWatch
  return savedWatch
}

/** Actual builder, panel and detail, with transport-only fixtures. */
export const EmailReceivedScenario = ({ scenario, agents, channels, paChannel }: {
  scenario: string; agents: AgentRecord[]; channels: ChannelRecord[]; paChannel: ChannelRecord
}) => {
  const [open, setOpen] = useState(true)
  const [saved, setSaved] = useState<AgentTriggerRecord | null>(null)
  const privateWatch = scenario.includes('private') || scenario.includes('legacy') || scenario === 'email-consent'
  const agent = privateWatch ? personalAssistant : agents[0]!
  if (scenario === 'email-review-edit' && !savedWatch) {
    sharedTargets = channels
    savedWatch = { ...legacy(), agentId: agent.id, name: 'Shared decisions',
      targetChannelId: channels[0]!.id, targetThreadId: channels[0]!.defaultThreadId,
      config: { events: ['comms.email.received'], filter: { connectionId: EMAIL_ACCOUNT },
        prompt: 'Capture decisions for this project.', emailReplyBehavior: 'review',
        emailSource: { version: 1, account: { kind: 'mailbox', id: EMAIL_ACCOUNT } },
        mailboxRouting: { accountId: EMAIL_ACCOUNT, source: 'mailbox', teamId: channels[0]!.teamId } } }
  }
  if (saved) return <TriggerDetailFixture trigger={saved} registry={{ agentsById: new Map([[agent.id, agent]]),
    channelsById: new Map(channels.map(channel => [channel.id, channel])),
    workflowInstallationsById: new Map(), workflowTemplatesById: new Map() }} />
  if (scenario === 'email-dashboard') return <div className="p-6">
    <AgentTriggerPanel agent={agent} /><AgentTriggerPanel agent={agent} dashboardId={EMAIL_ENDPOINT} />
    <AgentTriggerPanel agent={personalAssistant} dashboardId={EMAIL_SENDER} /></div>
  if (scenario === 'email-sources') return <div className="p-6"><AgentTriggerPanel agent={agent} /></div>
  if (scenario === 'email-private-panel') return <div className="p-6">
    <AgentTriggerPanel agent={agent} channelId={PA_DM} threadId={EMAIL_CHILD} /></div>
  if (scenario === 'email-legacy' || scenario === 'email-consent') return <div className="p-6">
    <TriggerDetailFixture trigger={scenario === 'email-consent' ? replyConsentTrigger : legacy()} registry={{
    agentsById: new Map([[agent.id, agent]]), channelsById: new Map([[paChannel.id, paChannel]]),
    workflowInstallationsById: new Map(), workflowTemplatesById: new Map(),
  }} /></div>
  if (scenario === 'email-review-edit' && !open) return <button type="button"
    className="admin-button admin-button-secondary" onClick={() => setOpen(true)}>Edit trigger</button>
  return <TriggerEditorDialog agents={[agent]} channels={privateWatch ? [paChannel] : channels}
    defaultTarget={{ agentId: agent.id, targetKind: 'agent', prefill: { triggerType: 'event' },
      ...(privateWatch ? { targetChannelId: PA_DM, targetThreadId: EMAIL_CHILD } : {}) }}
    draftId={'email-fixture:' + scenario} lockTarget open={open} onClose={() => setOpen(false)} onSaved={trigger => setSaved(trigger)}
    {...(scenario === 'email-legacy-edit' ? { trigger: legacy() }
      : scenario === 'email-review-edit' ? { trigger: savedWatch } : {})}
    workflowInstallations={[]} workflowTemplates={[]} />
}
