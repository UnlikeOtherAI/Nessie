import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { DesignerAssistantPanelProvider } from '../../../components/features/agents/designer/DesignerAssistantPanelContext'
import { useAgentEditViewer } from '../../../components/features/agents/agent-edit-authority'
import { agentOwnershipLabel } from '../../../components/features/agents/AgentOwnershipState'
import { useAgentHeaderActions } from '../../../components/features/agents/page/AgentPageHeader'
import { useAgentPage, useAgentPageAccess, type AgentPageReadyProps } from '../../../components/features/agents/page/AgentPage'
import { agentPageAssistantContext, agentPageTabOf, agentPageViewLabel, isAdvancedSurface }
  from '../../../components/features/agents/page/agent-page-tabs'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'
import { useAgentDetail, useAgentStatus } from '../../../facades/agents/hooks'
import { useCancelRun } from '../../../facades/runs/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../navigation/LocalBackContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { AgentAssistant } from './AgentAssistant'
import { AgentAdvanced } from './AgentAdvanced'
import { AgentAbout } from './AgentAbout'
import { AgentPortrait } from './AgentPortrait'
import { AgentActivity } from './AgentActivity'
import { AgentAccess } from './AgentAccess'
import { AgentKnowledge } from './AgentKnowledge'
import { AgentMemories } from './AgentMemories'
import { AgentSkills } from './AgentSkills'
import { AgentTodos } from './AgentTodos'
import { AgentHelpers } from './AgentHelpers'
import { AgentSchedule } from './AgentSchedule'

export type AgentView = AgentPageReadyProps & ReturnType<typeof useAgentPage> & { frame: AccountFrame }

export default function AgentDetail({ publish }: AdminPublisher) {
  const { t: agents } = useTranslation('agents')
  const id = useLocation().pathname.split('/')[3]
  const { me } = useAuthSession()
  const query = useAgentDetail(id)
  const { state } = useAdminList()
  const agent = query.data
  const title = agents('detail.title')
  const missing = query.error instanceof ApiClientError && query.error.status === 404
  const pending = !missing && state(query, agents('detail.loadFailed'))
  if (pending) return <AdminContent publish={publish} title={title} items={pending} />
  if (!agent || missing || query.isPlaceholderData || agent.id !== id
    || (agent.teamId && agent.teamId !== me?.context.teamId)) {
    return <AdminContent publish={publish} title={title} items={[{ id: 'missing', kind: 'empty', label: agents('detail.notFound') }]} />
  }
  return <Access key={id} agent={agent} publish={publish} />
}

function Access({ agent, publish }: AdminPublisher & { agent: AgentRecord }) {
  const open = useOpenRoute()
  const { builtIn, canEdit, documents, funding, modelOnly, instructionsReadable } = useAgentPageAccess(agent)
  if (modelOnly && funding.isPending) return <AdminContent title={agent.name} publish={publish}
    items={[{ id: 'funding', kind: 'loading' }]} />
  return <DesignerAssistantPanelProvider>
    <Ready key={String(instructionsReadable)} publish={publish} agent={agent} builtIn={builtIn} canEdit={canEdit}
      funding={funding.data} instructionsReadable={instructionsReadable}
      coreDocuments={instructionsReadable ? documents.data?.coreDocuments : undefined}
      documents={builtIn ? undefined : documents} onBack={() => void open('/admin/agents')}
      onDeleted={() => void open('/admin/agents', { replace: true })} />
  </DesignerAssistantPanelProvider>
}

function Ready(props: AgentPageReadyProps & AdminPublisher) {
  const { publish, agent, builtIn, canEdit } = props
  const page = useAgentPage(props)
  const { t, view, selectView, assistant, canAsk, form } = page
  const { t: agents, i18n } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const { actions } = useAgentHeaderActions(props)
  const [panel, showPanel] = useTabParam('assistant', ['help', 'chat', 'page'] as const, 'page')
  const [picture, showPicture] = useState(false)
  const viewer = useAgentEditViewer()
  const { data: status } = useAgentStatus(builtIn ? undefined : agent.id)
  const cancel = useCancelRun()
  const runId = status?.currentRunId
  const title = agentDisplayName(agent, agents)
  const canShowPicture = agent.agentKind !== 'personal_assistant' || (!!viewer.userId && agent.ownerUserId === viewer.userId)
  const detail = [agentDisplayRole(agent, agents), agents('identity.status.' + agent.status),
    builtIn ? t('builtIn.provided') : agentOwnershipLabel(agent, viewer),
    !canEdit && !builtIn && t('about.askManager'), status?.currentToolName && t('status.using', { tool: status.currentToolName })]
    .filter(Boolean).join(' · ')
  const items: AdminItem[] = [{ id: 'identity', kind: 'row', label: title, avatar: true, detail,
    run: canEdit && canShowPicture ? () => showPicture(true) : undefined,
    portrait: canShowPicture && agent.avatarAttachmentId ? '/api/attachments/' + encodeURIComponent(agent.avatarAttachmentId)
      : undefined }]
  if (runId) {
    items.push({ id: 'stop-run', kind: 'button', disabled: cancel.isPending,
      label: common(cancel.isPending ? 'runStop.stopping' : 'runStop.stop'), run: () => cancel.mutate(runId) })
    if (cancel.isError) items.push({ id: 'stop-error', kind: 'notice', tone: 'danger', label: common('runStop.failed') })
  }
  for (const action of actions) {
    if (!('onSelect' in action)) continue
    items.push({ id: action.id, kind: 'button', label: action.label, run: action.onSelect,
      primary: action.primary, disabled: action.disabled })
    if (action.disabled && action.title) items.push({ id: action.id + '-why', kind: 'notice', label: action.title })
  }
  items.push({ id: 'help', kind: 'row', label: t('assistant.helpTitle'), run: () => showPanel('help') })
  if (canAsk) items.push({ id: 'ask', kind: 'row', label: agents('designer.assistant'), run: () => showPanel('chat') })
  items.push({ id: 'tabs', kind: 'tabs', label: t('tabs.ariaLabel'), selected: agentPageTabOf(view),
    choices: page.tabs.map(value => ({ id: value, label: agentPageViewLabel(value, t),
      run: () => selectView(value) })) })
  const back = () => selectView('advanced')
  useLocalBack({ active: isAdvancedSurface(view), id: 'agent-advanced-surface', priority: LOCAL_BACK_PRIORITY.agentAdvancedSurface,
    label: t('advanced.back'), onBack: back })
  if (isAdvancedSurface(view)) items.push({ id: 'advanced', kind: 'row', label: t('advanced.back'),
    detail: agentPageViewLabel(view, t), run: back })
  const proposal: AdminItem[] = []
  const { fields, apply, discard } = form.proposal
  if (canEdit && !builtIn && fields.length) {
    const changed = new Intl.ListFormat(i18n.language).format(fields.map(field => t('proposal.fields.' + field)))
    proposal.push({ id: 'proposal', kind: 'notice', label: t('proposal.body', { fields: changed }) },
      { id: 'apply-proposal', kind: 'button', label: t('proposal.apply'), run: apply },
      { id: 'discard-proposal', kind: 'button', label: t('proposal.discard'), run: discard })
    items.push(...proposal)
  }
  const save = form.saveStatus
  if (save.state === 'failed') {
    items.push({ id: 'save-error', kind: 'notice', tone: 'danger', label: save.error || common('autosave.failed') })
    if (save.onRetry) items.push({ id: 'retry-save', kind: 'button', label: common('autosave.retry'), run: save.onRetry })
  } else if (save.state === 'saving' || save.state === 'saved') {
    items.push({ id: 'autosave', kind: 'notice', label: common('autosave.' + save.state) })
  }
  const frame = { publish, title, items }
  const section = useAccountSection(frame)
  const close = () => showPanel('page')
  const context = { ...props, ...page, frame }
  if (picture && canEdit && canShowPicture) return <AgentPortrait {...context} close={() => showPicture(false)} />
  const overlay = panel === 'chat' && canAsk ? <AgentAssistant frame={section(agents('designer.assistant'), close)}
    assistant={assistant} describe={text => void assistant.chat.send(text)}
    pageContext={agentPageAssistantContext(view, t)}
    footer={proposal} /> : panel === 'help' ? <AdminContent {...section(t('assistant.helpTitle'), close)} items={[
      { id: 'body', kind: 'notice', label: t('assistant.helpBody') },
      { id: 'guide', kind: 'row', label: t('assistant.helpTitle'),
        run: () => void openExternalUrl('https://nessie.works/docs/agents#agent-page') },
    ]} /> : null
  // Keep the tab mounted while the assistant presents a proposal. Its tool handler
  // remains registered, but commands under the sheet stay out of the bridge.
  return <><Body {...context} frame={overlay ? { ...frame, publish: () => undefined } : frame} />{overlay}</>
}

function Body(context: AgentView) {
  const { view } = context
  switch (view) {
    case 'advanced': return <AgentAdvanced {...context} />
    case 'documents': return <AgentKnowledge {...context} />
    case 'activity': return <AgentActivity {...context} />
    case 'access': return <AgentAccess {...context} />
    case 'memories': return <AgentMemories {...context} />
    case 'skills': return <AgentSkills {...context} />
    case 'todos': return <AgentTodos {...context} />
    case 'sub-agents': return <AgentHelpers {...context} />
    case 'schedule': return <AgentSchedule {...context} />
    default: return <AgentAbout {...context} />
  }
}
