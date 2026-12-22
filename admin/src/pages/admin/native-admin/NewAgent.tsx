import { useState } from 'react'
import { useDraftAvatar } from '../../../components/features/agents/AgentAvatarDraftPanel'
import { useNewAgentFlow } from '../../../components/features/agents/page/NewAgentFlow'
import { useAgentDraftSummary } from '../../../components/features/agents/setup/AgentDraftSummary'
import { webAccessState, withWebAccess } from '../../../components/features/agents/setup/web-access'
import type { AgentRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useNewAgentPage } from '../../AgentDetailPage'
import { useAccountSection } from './AccountSection'
import { AdminContent } from './AdminContent'
import { AgentAssistant } from './AgentAssistant'
import { useAgentModel, useAgentText } from './AgentFields'
import { AgentLocalModel } from './AgentLocalModel'
import { AgentTools } from './AgentTools'
import { PictureEditor } from './ProfilePicture'

export default function NewAgent({ publish }: AdminPublisher) {
  const { pageT, createdAgent, conversation, conversationFailed, openCreatedConversation } = useNewAgentPage()
  if (!createdAgent) return <Draft publish={publish} onCreated={openCreatedConversation} />
  const { name } = createdAgent
  const action = pageT('header.openConversation')
  return <AdminContent publish={publish} title={name} items={conversationFailed ? [
    { id: 'unavailable', kind: 'notice', tone: 'warning', label: pageT('create.conversationFailed', { name, action }) },
    { id: 'retry-conversation', kind: 'button', label: action, primary: true, disabled: conversation.isPending,
      run: () => openCreatedConversation(createdAgent) },
  ] : [{ id: 'opening', kind: 'loading', label: pageT('create.openingConversation', { name }) }]} />
}

function Draft({ publish, onCreated }: AdminPublisher & { onCreated: (agent: AgentRecord) => void }) {
  const { t, setupT, isOrganizationAdmin, mode, selectMode, form, assistant, webTools, dispatch,
    describe, startOver, started, create } = useNewAgentFlow(onCreated)
  const { t: agents, error, uploading, handleSave } = useDraftAvatar(form.setAvatarAttachmentId)
  const { identity, behaviour } = useAgentText(form)
  const model = useAgentModel(form)
  const summary = useAgentDraftSummary(form)
  const [section, show] = useState<'avatar' | 'tools'>()
  const [revision, reset] = useState(0)
  const title = t('create.newAgent')
  const configure = () => selectMode('configure')
  const items: AdminItem[] = [{ id: 'mode', kind: 'tabs', label: setupT('newAgent.ariaLabel'), selected: mode,
    choices: [{ id: 'create', label: setupT('newAgent.create'), run: () => selectMode('create') },
      { id: 'configure', label: setupT('newAgent.advanced'), run: configure }] }]
  const frame = { title, publish, items }
  const panel = useAccountSection(frame)
  const footer: AdminItem[] = []
  if (form.saveError) footer.push({ id: 'save-error', kind: 'notice', tone: 'danger', label: form.saveError })
  if (form.blocker) footer.push({ id: 'reason', kind: 'notice', label: form.blocker })
  footer.push({ id: 'create-agent', kind: 'button', primary: true,
    label: t(form.isCreating ? 'create.creating' : 'create.createAgent'),
    disabled: form.blocker !== null || form.isCreating || uploading, run: create })
  if (started || form.avatarAttachmentId) footer.push({ id: 'start-over', kind: 'button',
    label: setupT('draft.startOver'), disabled: form.isCreating || uploading,
    run: () => { startOver(); reset(old => old + 1) } })
  const portrait = form.avatarAttachmentId ? '/api/attachments/' + encodeURIComponent(form.avatarAttachmentId) : undefined
  if (mode === 'create') {
    const draft: AdminItem[] = [{ id: 'summary', kind: 'row', label: setupT('draft.title') }]
    if (summary.started) draft.push({ id: 'draft', kind: 'row', label: summary.name || setupT('draft.untitled'),
      avatar: true, portrait, detail: [summary.role, ...summary.facts].filter(Boolean).join('\n') },
    { id: 'edit', kind: 'button', label: setupT('draft.edit'), run: configure })
    else draft.push({ id: 'empty', kind: 'notice', label: setupT('draft.empty') })
    return <AgentAssistant key={revision} frame={frame} assistant={assistant} describe={describe} configure={configure}
      footer={[...draft, ...footer]} />
  }
  const avatar = agents('avatar.title')
  const tools = setupT('advancedForm.tools')
  const close = () => show(undefined)
  items.push({ id: 'identity', kind: 'row', label: setupT('advancedForm.identity') },
    { id: 'avatar', kind: 'row', label: avatar, detail: agents('avatar.draftHint'), avatar: true, portrait,
      run: () => show('avatar') }, ...identity,
    { id: 'behaviour', kind: 'row', label: setupT('advancedForm.behaviour') }, ...behaviour,
    { id: 'models', kind: 'row', label: setupT('advancedForm.model') }, ...model.items)
  const access: AdminItem[] = [{ id: 'access', kind: 'row', label: setupT('advancedForm.access') }]
  const { state, actions } = form
  if (webTools.length) {
    const current = webAccessState(webTools, state.tools)
    const enabled = webTools.filter(tool => state.tools[tool.key] ?? tool.defaultEnabled).length
    access.push({ id: 'web', kind: 'switchRow', label: setupT('web.label'), checked: current === true,
      detail: current === 'mixed' ? agents('designer.tools.enabledCount', { enabled, total: webTools.length }) : undefined,
      run: () => dispatch({ type: 'set_tool_selection', toolState: withWebAccess(webTools, state.tools, current !== true) }) })
  }
  access.push({ id: 'shared', kind: 'switchRow', label: setupT('advancedForm.shared'), checked: state.visibility !== 'private',
    detail: setupT('advancedForm.sharedHelp'), run: () => actions.setVisibility(state.visibility === 'private' ? 'team' : 'private') },
  { id: 'todos', kind: 'switchRow', label: t('config.enableTodos'), checked: state.todosEnabled,
    run: isOrganizationAdmin ? () => actions.setTodosEnabled(!state.todosEnabled) : undefined },
  { id: 'tools', kind: 'row', label: tools, run: () => show('tools') })
  const bottom = [...access, ...footer]
  if (section === 'tools') {
    items.push(...bottom)
    return <AgentTools frame={panel(tools, close)} groups={form.toolCatalog.groups} query={form.toolCatalog}
      toolState={state.tools} onToggle={actions.toggleTool} />
  }
  if (section === 'avatar') {
    items.push(...bottom)
    return <PictureEditor {...panel(avatar, close)} agentId="new" busy={uploading} hasCustom={!!form.avatarAttachmentId}
      handleRemove={() => form.setAvatarAttachmentId(undefined)} handleSave={handleSave} error={error}
      items={[{ id: 'photo-row', kind: 'row', label: summary.name || setupT('draft.untitled'), portrait, avatar: true }]} />
  }
  if (model.local) return <AgentLocalModel frame={{ ...frame, sheet: model.sheet }} option={model.local}
    teamAgent={state.visibility === 'team'} onEntered={form.onModelSelect} footer={bottom} />
  return <AdminContent {...frame} sheet={model.sheet} items={[...items, ...bottom]} />
}
