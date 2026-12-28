import '../setup/agent-create.css'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../../lib/api-client'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { Disclosure } from '../../../shared/Disclosure'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { PageBody } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SettingsGroup, SettingsRow } from '../../../shared/SettingsRows'
import { AgentAvatarDraftPanel } from '../AgentAvatarDraftPanel'
import { AgentCreationModeTabs, CREATION_MODE_VALUES, type CreationMode } from '../designer/AgentCreationModeTabs'
import { DesignerChat } from '../designer/DesignerChat'
import { NewAgentTools } from './AgentAccessTab'
import {
  AgentInstructionsField,
  AgentMannerFields,
  AgentModelFields,
  AgentModelReadState,
  AgentNameRoleFields,
} from './AgentConfigFields'
import { newAgentAssistantContext } from './agent-page-tabs'
import { useAgentConfigForm } from './useAgentConfigForm'
import { useAgentDesignAssistant } from './useAgentDesignAssistant'
import { useAgentSetupModeSetting, useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { AgentDraftSummary } from '../setup/AgentDraftSummary'
import { CapabilitySection, capabilityIsModelField } from '../setup/CapabilitySection'
import { webAccessState, webAccessTools, withWebAccess } from '../setup/web-access'

type NewAgentFlowProps = {
  /** Leaves the flow for wherever the person came from. */
  onBack: () => void
  /** The agent exists: open its conversation. */
  onCreated: (agent: AgentRecord) => void
}

/**
 * New agent, at `/admin/agents/new`: the agent before there is one.
 *
 * Two modes over one draft. **Create** is a conversation — say what the agent
 * is for and the Agent Designer names it and fills the rest, shown beside the
 * chat as it takes shape. **Advanced** is that same draft as fields, grouped
 * by what they decide — who it is, what it does, what runs it, what it may
 * reach — with what most people never change folded away. Nothing exists
 * until Create agent is pressed, and nothing is lost moving between the two.
 *
 * The mode a person lands on is the one they last used
 * (docs/plans/2026-10-05-agent-setup-modes.md).
 */
export function useNewAgentFlow(onCreated: NewAgentFlowProps['onCreated']) {
  const { t } = useTranslation('agentPage')
  const { t: setupT } = useTranslation('agentSetup')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const setupMode = useAgentSetupModeSetting()
  const [mode, selectTab] = useTabParam(
    'mode', CREATION_MODE_VALUES, setupMode.mode === 'advanced' ? 'configure' : 'create',
  )
  const { setMode: rememberSetupMode } = setupMode
  const selectMode = (next: CreationMode) => {
    rememberSetupMode(next === 'configure' ? 'advanced' : 'simple')
    selectTab(next)
  }
  const form = useAgentConfigForm({})
  const assistant = useAgentDesignAssistant({ form, pageContext: newAgentAssistantContext(t) })
  const webTools = useMemo(() => webAccessTools(form.toolCatalog.groups), [form.toolCatalog.groups])
  const { dispatch } = form.actions
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false)

  // The first thing said is the description: the Agent Designer drafts the
  // whole agent from it in one turn — name included — choosing among the
  // levels where there are any. Which turn it is is the conversation's own
  // length, never a reading of the message.
  const describe = (message: string) => {
    const first = assistant.chat.messages.length === 0
    const levels = form.capabilityChoices.map((level) => level.option)
    void assistant.chat.send(message, first
      ? { quickSetup: true, ...(levels.length > 0 ? { availableModels: levels } : {}) }
      : undefined)
  }

  // Form and conversation drafts survive navigation; only explicit Start over
  // or successful creation clears them. Account setup can therefore return safely.
  const startOver = () => {
    assistant.clearConversation()
    form.discardDraft()
  }
  const started = assistant.chat.messages.length > 0
    || Boolean(form.state.name.trim() || form.state.systemPrompt.trim())

  const pending = useRef(false)
  const create = () => {
    if (pending.current || form.blocker !== null || form.isCreating) return
    pending.current = true
    void form.create().then((agent) => {
      if (!agent) { pending.current = false; return }
      // The next New agent starts with no conversation, as it starts with no form.
      assistant.clearConversation()
      onCreated(agent)
    })
  }

  return { t, setupT, isOrganizationAdmin, mode, selectMode, form, assistant, webTools, dispatch,
    modelOptionsOpen, setModelOptionsOpen, describe, startOver, started, create }
}

export const NewAgentFlow = ({ onBack, onCreated }: NewAgentFlowProps) => {
  const { t: toolsT } = useTranslation('agents')
  const { t, setupT, isOrganizationAdmin, mode, selectMode, form, assistant, webTools, dispatch,
    modelOptionsOpen, setModelOptionsOpen, describe, startOver, started, create } = useNewAgentFlow(onCreated)
  // The one thing this page makes. What is still missing is said on the
  // button itself, not in a strip that appears and disappears above the form.
  const actions: PageHeaderAction[] = [
    {
      disabled: form.blocker !== null || form.isCreating,
      id: 'create-agent',
      label: form.isCreating ? t('create.creating') : t('create.createAgent'),
      onSelect: create,
      primary: true,
      priority: 100,
      ...(form.blocker ? { title: form.blocker } : {}),
    },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* A Flow that returns to an address the registry cannot know — wherever
          New agent was pressed — so it owns its Back on every layout. */}
      <ScreenHeader
        actions={actions}
        backLabel={t('create.back')}
        flowOwnsBack
        onBack={onBack}
        tabs={<AgentCreationModeTabs onChange={selectMode} value={mode} />}
        title={t('create.newAgent')}
      />
      {form.saveError ? (
        <Notice className="mx-[var(--page-gutter)] mt-3 flex-shrink-0" role="alert" size="sm" tone="danger">
          {form.saveError}
        </Notice>
      ) : null}
      {form.waitingForTools ? (
        <div className="mx-[var(--page-gutter)] mt-3 flex-shrink-0">
          <QueryState query={form.toolCatalog} errorLabel={toolsT('designer.tools.loadFailed')}
            loadingLabel={toolsT('designer.tools.loading')}>{() => null}</QueryState>
        </div>
      ) : null}
      {/* The conversation only hides: it is the page's one conversation, and
          what was said in it must still be there after a look at Advanced. */}
      <div
        aria-labelledby="agent-creation-mode-tab-create"
        className="agent-create-chat min-h-0 flex-1"
        hidden={mode !== 'create'}
        id="agent-creation-mode-tabpanel-create"
        role="tabpanel"
      >
        <div className="agent-create-chat-conversation">
          <DesignerChat
            error={assistant.chat.error}
            guidedCreation
            messages={assistant.chat.messages}
            input={assistant.chat.input}
            onConfigure={() => selectMode('configure')}
            onInputChange={assistant.chat.setInput}
            onSend={describe}
            onStop={assistant.chat.stop}
            status={assistant.chat.status}
            streaming={assistant.chat.streaming}
            thinking={assistant.chat.thinking}
          />
        </div>
        <AgentDraftSummary
          form={form}
          onEdit={() => selectMode('configure')}
          onStartOver={started ? startOver : undefined}
        />
      </div>
      {/* The fields carry the fixed ids the Agent Designer writes to, so they
          are mounted only while they are the mode on screen. */}
      {mode === 'configure' ? (
        <div
          aria-labelledby="agent-creation-mode-tab-configure"
          className="agent-form-terse flex min-h-0 flex-1 flex-col"
          id="agent-creation-mode-tabpanel-configure"
          role="tabpanel"
        >
          <PageBody>
            <div className="settings-content-stack">
              <SettingsGroup title={setupT('advancedForm.identity')}>
                <AgentAvatarDraftPanel
                  avatarAttachmentId={form.avatarAttachmentId}
                  inGroup
                  name={form.state.name}
                  onAvatarAttachmentChange={form.setAvatarAttachmentId}
                  role={form.state.role.trim() || 'assistant'}
                />
                <div className="settings-group-inset">
                  <AgentNameRoleFields form={form} readOnly={false} sideBySide />
                </div>
              </SettingsGroup>

              <SettingsGroup title={setupT('advancedForm.behaviour')}>
                <div className="settings-group-inset grid gap-4">
                  <AgentInstructionsField form={form} readOnly={false} />
                  <Disclosure label={setupT('advancedForm.more')}>
                    <AgentMannerFields form={form} readOnly={false} />
                  </Disclosure>
                </div>
              </SettingsGroup>

              <SettingsGroup title={setupT('advancedForm.model')}>
                <div className="settings-group-inset grid gap-4">
                  <AgentModelReadState form={form} />
                  <CapabilitySection form={form} onOpenAdvanced={() => setModelOptionsOpen(true)} />
                  <Disclosure
                    data-testid="agent-model-more"
                    label={setupT('advancedForm.more')}
                    onOpenChange={setModelOptionsOpen}
                    open={modelOptionsOpen}
                  >
                    <AgentModelFields form={form} includeModel={!capabilityIsModelField(form)}
                      modelFieldId="agent-custom-model" readOnly={false} />
                  </Disclosure>
                </div>
              </SettingsGroup>

              <SettingsGroup title={setupT('advancedForm.access')}>
                {webTools.length > 0 ? (
                  <SettingsRow layout="compact-action" title={setupT('web.label')}>
                    <Switch
                      checked={webAccessState(webTools, form.state.tools)}
                      label={setupT('web.label')}
                      onChange={(enabled) => dispatch({
                        toolState: withWebAccess(webTools, form.state.tools, enabled),
                        type: 'set_tool_selection',
                      })}
                    />
                  </SettingsRow>
                ) : null}
                <SettingsRow
                  description={setupT('advancedForm.sharedHelp')}
                  layout="compact-action"
                  title={setupT('advancedForm.shared')}
                >
                  <Switch
                    checked={form.state.visibility !== 'private'}
                    label={setupT('advancedForm.shared')}
                    onChange={(shared) => form.actions.setVisibility(shared ? 'team' : 'private')}
                  />
                </SettingsRow>
                <SettingsRow layout="compact-action" title={t('settings.todos')}>
                  <Switch
                    checked={form.state.todosEnabled}
                    disabled={!isOrganizationAdmin}
                    label={t('config.enableTodos')}
                    onChange={form.actions.setTodosEnabled}
                  />
                </SettingsRow>
                {!form.waitingForTools ? (
                  <div className="settings-group-inset">
                    <Disclosure data-testid="agent-tools-more" label={setupT('advancedForm.tools')}>
                      <NewAgentTools form={form} />
                    </Disclosure>
                  </div>
                ) : null}
              </SettingsGroup>
              {started ? (
                <div>
                  <Button compact onClick={startOver} variant="secondary">
                    {setupT('draft.startOver')}
                  </Button>
                </div>
              ) : null}
            </div>
          </PageBody>
        </div>
      ) : null}
    </div>
  )
}
