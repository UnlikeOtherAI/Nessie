import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentAccessCatalog, useAgentToolsEditor } from '../../../components/features/agents/AgentAvailableTools'
import { useAgentOwnership } from '../../../components/features/agents/AgentOwnershipState'
import { commsAgentModeKeys, isCommsAgentResponder } from '../../../components/features/comms/agent-mode-policy'
import { isDeepCrmNotConfigured } from '../../../components/features/deep-crm/deep-crm-readiness-copy'
import { useAccessCheckCapability } from '../../../facades/accounts/hooks'
import { useAgentClientsChannels } from '../../../facades/comms/agents'
import { combineToolCatalogQueries, deepCrmToolState, useDeepCrmToolSections, usePersonalAssistantToolCatalog,
  withDeepCrmSections } from '../../../facades/designer/tool-catalog'
import { DEEP_CRM_APP_PATH, useDeepCrmAgentTools, useDeepCrmReadiness, useSessionTeamName }
  from '../../../facades/integrations/deep-crm-hooks'
import type { AgentRecord } from '../../../lib/api-client'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { COMPUTERS_PATH } from '../../../navigation/computers'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { AccountCheck } from './AccountAccess'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import type { AgentView } from './AgentDetail'
import { AgentBrowser } from './AgentBrowser'
import { AgentEmail } from './AgentEmail'
import { AgentTools } from './AgentTools'

export function AgentAccess(props: AgentView) {
  const { agent, builtIn, t, canEdit, frame } = props
  const { t: common } = useTranslation('common')
  const ownership = useAgentOwnership(agent)
  const { t: agents, label, action, updateAgent, setPendingAction, pendingAction, confirm } = ownership
  const [section, choose] = useState<'check' | 'browser' | 'email' | 'clients'>()
  const check = useAccessCheckCapability()
  const canCheck = check.isSuccess && check.data.allowed
  const capability = !builtIn || ['dashboard-designer', 'cfo', 'app-release-agent'].includes(agent.systemSlug ?? '')
  const clients = !builtIn && (agent.visibility === 'team' || agent.agentKind === 'personal_assistant')
  const items = [...frame.items]
  const panel = useAccountSection({ ...frame, items })
  const close = () => choose(undefined)
  if (!builtIn) {
    items.push({ id: 'visibility', kind: 'row', label: t('access.whoMayUse'),
      detail: t(agent.visibility === 'private' ? 'access.privateAgent' : 'access.sharedAgent') + ' ' + t('access.visibilityFixed') },
    { id: 'owner', kind: 'row', label: t('access.whoMayChange'), detail: label })
    if (updateAgent.isError) items.push({ id: 'owner-error', kind: 'notice', tone: 'danger', label: common('forms.actionFailed') })
    if (action) {
      const text = agents(action === 'transfer' ? 'ownership.transferTeam' : 'ownership.takeOwnership')
      const disabled = updateAgent.isPending
      items.push({ id: 'ownership', kind: 'button', disabled, label: text, run: () => setPendingAction(action) })
      if (pendingAction === action) {
        const cancel = () => { if (!disabled) setPendingAction(null) }
        return <AdminContent {...frame} items={items} sheet={{ close: cancel,
          title: agents(action === 'transfer' ? 'ownership.transferTitle' : 'ownership.claimTitle', { name: agent.name }),
          items: [{ id: 'warning', kind: 'notice', tone: 'warning',
            label: agents(action === 'transfer' ? 'ownership.transferBody' : 'ownership.claimBody') },
          { id: 'confirm', kind: 'button', label: text, disabled, primary: true, run: confirm },
          { id: 'cancel', kind: 'button', label: common('cancel'), disabled, run: cancel }] }} />
      }
    }
  } else if (!capability) items.push({ id: 'provided', kind: 'notice', label: t('builtIn.description') })
  if (canCheck) items.push({ id: 'check', kind: 'row', label: t('access.checkAccess'), run: () => choose('check') })
  if (capability) items.push({ id: 'cloud', kind: 'row', label: t('access.cloudBrowser'),
    detail: agent.browserEnabled ? undefined : t('access.noBrowser'), run: () => choose('browser') })
  items.push({ id: 'email', kind: 'row', label: t('access.email'), run: () => choose('email') })
  if (clients) items.push({ id: 'clients', kind: 'row', label: t('access.clientsChannels.title'),
    detail: t('access.clientsChannels.intro'), run: () => choose('clients') })
  if (section === 'check' && canCheck) return <AccountCheck {...panel(t('access.checkAccess'), close)} target={{ agentId: agent.id }} />
  if (section === 'browser' && capability) return <AgentBrowser {...props} frame={panel(t('access.cloudBrowser'), close)} />
  if (section === 'email') return <AgentEmail agentId={agent.id} frame={panel(t('access.email'), close)} />
  if (section === 'clients' && clients) return <Clients {...props} frame={panel(t('access.clientsChannels.title'), close)} />
  items.push({ id: 'tools', kind: 'row', label: t('access.toolsAndApps'),
    detail: t(canEdit ? 'access.editDescription' : 'access.readDescription') })
  const next = { ...props, frame: { ...frame, items } }
  if (capability) return <Doorways {...next} />
  return <Tools agent={agent} frame={next.frame} footer={[]} editable={false} />
}

type Props = { agent: AgentRecord; frame: AccountFrame; footer: AdminItem[]; editable: boolean }

function Doorways(props: AgentView) {
  const { agent, t, frame, builtIn, canEdit } = props
  const open = useOpenRoute()
  const footer: AdminItem[] = [
    { id: 'computer-link', kind: 'row', label: t('access.openComputers'), detail: t('access.computerGrant'),
      run: () => void open(COMPUTERS_PATH) },
    { id: 'apps-link', kind: 'row', label: t('access.openApps'), detail: t('access.appGrant'), run: () => void open('/admin/apps') },
    { id: 'accounts-link', kind: 'row', label: t('access.openAccounts'), detail: t('access.accountGrant'),
      run: () => void open('/admin/personal/accounts') },
    { id: 'research-link', kind: 'row', label: t('access.openResearch'), detail: t('access.researchGrant'),
      run: () => void open('/admin/apps/deep-water?tab=agents') },
  ]
  const tools = { agent, frame, footer, editable: !builtIn && canEdit }
  return builtIn ? <Tools {...tools} /> : <Crm {...tools} />
}

function Crm(props: Props) {
  const { t: crmText } = useTranslation('deepCrm')
  const { me } = useAuthSession()
  const open = useOpenRoute()
  const tools = useDeepCrmAgentTools(props.agent.id)
  const { readiness } = useDeepCrmReadiness()
  const team = useSessionTeamName() ?? crmText('team.thisTeam')
  const footer = [...props.footer]
  const rows = tools.data?.teams.filter(row => row.teamId === me?.context.teamId)
  if (rows?.length) {
    for (const row of rows) footer.push({ id: 'crm-' + row.teamId, kind: 'row',
      label: row.counts.enabled ? crmText('access.toolsOn', { team, enabled: row.counts.enabled, total: row.counts.tools })
        : crmText('access.noToolsYet', { team }),
      detail: [crmText(readiness?.viewer.signedIn === false ? 'access.notSignedIn' : 'access.actsAsYou'), crmText('access.unattended')].join('\n') })
  } else if (rows && readiness) {
    const off = readiness.state === 'not_selected'
    const admin = readiness.viewer.canConfigure
    if (off || readiness.state === 'not_synced' || readiness.state === 'needs_reauthorization') {
      footer.push({ id: 'crm', kind: 'row', label: crmText(off ? 'access.notOn' : 'access.notSynced', { team }),
        detail: crmText(admin ? off ? 'access.chooseInSettings' : 'access.openApp' : off ? 'access.askAdmin' : 'access.askAdminToSync'),
        run: admin ? () => void open(DEEP_CRM_APP_PATH) : undefined })
    } else if (isDeepCrmNotConfigured(readiness)) footer.push({ id: 'crm', kind: 'notice', label: crmText('access.notConfigured') })
  }
  return <Tools {...props} footer={footer} />
}

function Tools(props: Props) {
  if (props.agent.agentKind === 'personal_assistant') return <Personal {...props} />
  return props.editable ? <Editor {...props} /> : <Reader {...props} />
}

function Personal({ agent, frame, footer }: Props) {
  const { t: agents } = useTranslation('agents')
  const tools = usePersonalAssistantToolCatalog(agent.todosEnabled)
  const crm = useDeepCrmToolSections(agent.id)
  const label = [agents(agent.todosEnabled ? 'tools.personalAssistantAllTools' : 'tools.personalAssistantAllToolsExceptTodos'),
    crm.groups.length > 0 && agents('deepCrm.personalAssistantTools')].filter(Boolean).join(' ')
  return <AgentTools frame={{ ...frame, items: [...frame.items, { id: 'pa', kind: 'notice', label }] }} footer={footer}
    groups={withDeepCrmSections(tools.groups, crm.groups)} onToggle={() => undefined}
    query={combineToolCatalogQueries(tools, crm)} readOnly toolState={deepCrmToolState(crm.options)} />
}

function Reader({ agent, frame, footer }: Props) {
  const tools = useAgentAccessCatalog(agent, false)
  const crm = useDeepCrmToolSections(agent.systemManaged || tools.advertising ? null : agent.id)
  return <AgentTools frame={frame} footer={footer} groups={withDeepCrmSections(tools.groups, crm.groups)}
    onToggle={() => undefined} query={agent.systemManaged ? tools : combineToolCatalogQueries(tools, crm)}
    readOnly toolState={{ ...agent.toolPolicy, ...deepCrmToolState(crm.options) }} />
}

function Editor({ agent, frame, footer }: Props) {
  const { t, isOrganizationAdmin, proposedCount, setProposed, applyProposed, access, pickerGroups,
    press, toolCatalog, deepCrm, proposed } = useAgentToolsEditor(agent)
  const items = [...frame.items]
  if (!isOrganizationAdmin) items.push({ id: 'protected', kind: 'notice', label: t('tools.protectedAccessOwnerOnly') })
  if (proposedCount) items.push({ id: 'proposed', kind: 'notice', label: t('tools.assistantProposed', { count: proposedCount }) },
    { id: 'discard-tools', kind: 'button', label: t('tools.discardProposed'), run: () => setProposed({}) },
    { id: 'apply-tools', kind: 'button', label: t('tools.applyProposed'), run: applyProposed })
  if (access.error) items.push({ id: 'tool-error', kind: 'notice', tone: 'danger', label: access.error })
  const label = access.saving ? t('tools.saving') : access.notice
  if (label) items.push({ id: 'tool-save', kind: 'notice', label })
  return <AgentTools frame={{ ...frame, items }} footer={footer} groups={pickerGroups} onToggle={press}
    query={combineToolCatalogQueries(toolCatalog, deepCrm)} toolState={{ ...access.drawnState, ...proposed }} />
}

function Clients({ agent, frame, t }: AgentView) {
  const { t: comms } = useTranslation('comms')
  const query = useAgentClientsChannels(agent.id)
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items = state(query, t('access.clientsChannels.error')) ?? []
  if (query.isSuccess && !query.isPlaceholderData) {
    const rows = query.data.channels
    for (const row of rows) {
      const chat = row.websiteChat
      const problem = row.status === 'disconnected' ? t('access.clientsChannels.disconnected')
        : row.status === 'read_only' ? t('access.clientsChannels.readOnly')
          : !row.authorized ? t('access.clientsChannels.needsRenewal') : null
      const detail = [comms('providers.' + row.provider), comms(commsAgentModeKeys(row.provider, row.mode).label),
        isCommsAgentResponder(row.mode) && t(row.hasInstructions ? 'access.clientsChannels.instructionsSet'
          : 'access.clientsChannels.noInstructions'), problem]
      if (chat) detail.push(chat.answerFolders.length
        ? t('access.clientsChannels.folders', { folders: chat.answerFolders.map(folder => folder.name).join(', ') })
        : t('access.clientsChannels.noFolders'), chat.autoRepliesPaused ? t('access.clientsChannels.paused')
        : t('access.clientsChannels.repliesToday', { limit: chat.autoRepliesPerDay, today: chat.autoRepliesToday }))
      items.push({ id: row.endpointId, kind: 'row', label: row.label, detail: detail.filter(Boolean).join('\n'),
        run: () => void open('/comms/accounts/' + encodeURIComponent(row.endpointId)) })
    }
    if (rows.some(row => row.provider === 'web')) items.push({ id: 'rule', kind: 'notice', label: t('access.clientsChannels.visitorRule') })
    items.push({ id: 'channels', kind: 'row', label: t('access.clientsChannels.openChannels'),
      detail: !rows.length ? t('access.clientsChannels.empty') : undefined, run: () => void open('/comms/accounts') })
  }
  return <AdminContent {...frame} items={items} />
}
