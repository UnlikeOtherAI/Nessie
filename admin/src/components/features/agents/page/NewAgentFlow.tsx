import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../../lib/api-client'
import { useTabParam } from '../../../../navigation/useTabParam'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { AgentAvatarDraftPanel } from '../AgentAvatarDraftPanel'
import { AgentCreationModeTabs, CREATION_MODE_VALUES, type CreationMode } from '../designer/AgentCreationModeTabs'
import { DesignerAssistantDock } from '../designer/DesignerAssistantDock'
import { DesignerChat } from '../designer/DesignerChat'
import { NewAgentTools } from './AgentAccessTab'
import {
  AgentInstructionsField,
  AgentMannerFields,
  AgentModelFields,
  AgentNameRoleFields,
  AgentTodosSetting,
  AgentVisibilityField,
} from './AgentConfigFields'
import { newAgentAssistantContext } from './agent-page-tabs'
import { useAgentConfigForm } from './useAgentConfigForm'
import { useAgentDesignAssistant } from './useAgentDesignAssistant'
import { useAgentSetupModeSetting, useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { SimpleAgentSetup } from '../setup/SimpleAgentSetup'
import { useQuickSetup, type DesignerToolCallSeen } from '../setup/useQuickSetup'

type NewAgentFlowProps = {
  /** Leaves the flow for wherever the person came from. */
  onBack: () => void
  /** The agent exists: its own page takes over. */
  onCreated: (agent: AgentRecord) => void
}

/**
 * New agent, at `/admin/agents/new`: the agent page before there is an agent.
 *
 * Simple asks what the agent is for, how capable it must be, whether it needs
 * the web and who may use it. Advanced is the same draft as the page's own
 * fields, in the order a new agent needs them: who it is, what runs it, what
 * it is told, and what it may use. Assistant is prompt-first — the Design
 * Assistant asks what the agent is for and fills the draft in. All three are
 * one form and one conversation held here, so moving between them never loses
 * a word; Create agent saves it, and the new agent's page opens on the very
 * tabs these fields live on afterwards.
 *
 * The tab a person lands on is the setup they last used, and choosing Simple
 * or Advanced records it (docs/plans/2026-10-05-agent-setup-modes.md).
 */
export const NewAgentFlow = ({ onBack, onCreated }: NewAgentFlowProps) => {
  const { t } = useTranslation('agentPage')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const setupMode = useAgentSetupModeSetting()
  const [mode, selectTab] = useTabParam(
    'mode', CREATION_MODE_VALUES, setupMode.mode === 'advanced' ? 'configure' : 'simple',
  )
  const { setMode: rememberSetupMode } = setupMode
  const selectMode = (next: CreationMode) => {
    if (next !== 'create') rememberSetupMode(next === 'configure' ? 'advanced' : 'simple')
    selectTab(next)
  }
  const form = useAgentConfigForm({})
  // No tab to switch to: in Create the conversation stays on screen while the
  // draft fills in behind it, which is what Configure then reviews.
  const pageContext = newAgentAssistantContext(t)
  // What the Design Assistant has called, so Simple marks as Suggested the
  // level the assistant named — not whichever happens to be selected.
  const designerCalls = useRef<DesignerToolCallSeen[]>([])
  const onToolCallSeen = useCallback((name: string, args: Record<string, unknown>) => {
    designerCalls.current.push({ args, name })
  }, [])
  const assistant = useAgentDesignAssistant({ form, onToolCallSeen, pageContext })
  const quickSetup = useQuickSetup(assistant.chat, form, designerCalls)
  const [dockOpen, setDockOpen] = useState(true)

  const create = () => {
    void form.save().then((agent) => {
      if (agent) onCreated(agent)
    })
  }

  const actions: PageHeaderAction[] = [
    { id: 'cancel', label: t('create.cancel'), onSelect: onBack, priority: 60 },
    {
      disabled: form.blocker !== null || form.isSaving,
      id: 'create-agent',
      label: form.isSaving ? t('create.creating') : t('create.createAgent'),
      onSelect: create,
      primary: true,
      priority: 100,
      ...(form.blocker && mode !== 'create' ? { title: form.blocker } : {}),
    },
  ]

  const chat = (guided: boolean, onClose?: () => void) => (
    <DesignerChat
      continuingInChat={assistant.continuingInChat}
      error={assistant.chat.error}
      guidedCreation={guided}
      messages={assistant.chat.messages}
      input={assistant.chat.input}
      {...(onClose ? { onClose } : {})}
      {...(guided ? { onConfigure: () => selectMode('configure') } : {})}
      onContinueInChat={assistant.onContinueInChat}
      onInputChange={assistant.chat.setInput}
      onSend={(message) => void assistant.chat.send(message)}
      onStop={assistant.chat.stop}
      status={assistant.chat.status}
      streaming={assistant.chat.streaming}
      thinking={assistant.chat.thinking}
    />
  )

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
      {/* The manual form explains missing fields; the prompt-first mode asks
          for the work instead. Save errors remain visible in either mode. */}
      {(mode !== 'create' && form.blocker) || form.saveError ? (
        <p
          className={[
            'flex-shrink-0 border-b border-[color:var(--sep)] bg-[color:var(--overlay-weak)]',
            'px-[var(--page-gutter)] py-2 text-xs',
            form.saveError ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx2)]',
          ].join(' ')}
          role={form.saveError ? 'alert' : 'status'}
        >
          {form.saveError ?? form.blocker}
        </p>
      ) : null}
      <div
        aria-labelledby="agent-creation-mode-tab-create"
        className="min-h-0 flex-1"
        hidden={mode !== 'create'}
        id="agent-creation-mode-tabpanel-create"
        role="tabpanel"
      >
        {chat(true)}
      </div>
      {/* The two form panels share the field ids the assistant's reveal looks
          up, so only the one on screen is mounted; the form itself lives above. */}
      {mode === 'simple' ? (
        <div
          aria-labelledby="agent-creation-mode-tab-simple"
          className="flex min-h-0 flex-1 flex-col"
          id="agent-creation-mode-tabpanel-simple"
          role="tabpanel"
        >
          <SimpleAgentSetup
            form={form}
            onOpenAdvanced={() => selectMode('configure')}
            quickSetup={quickSetup}
          />
        </div>
      ) : null}
      {mode === 'configure' ? (
      <div
        aria-labelledby="agent-creation-mode-tab-configure"
        className="flex min-h-0 flex-1 flex-col lg:flex-row"
        id="agent-creation-mode-tabpanel-configure"
        role="tabpanel"
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PageBody>
            <AgentAvatarDraftPanel
              avatarAttachmentId={form.avatarAttachmentId}
              name={form.state.name}
              onAvatarAttachmentChange={form.setAvatarAttachmentId}
              role={form.state.role.trim() || 'assistant'}
            />
            <Section title={t('settings.nameAndRole')}>
              <AgentNameRoleFields form={form} readOnly={false} />
            </Section>
            <Section title={t('settings.visibility')}>
              <AgentVisibilityField form={form} readOnly={false} />
            </Section>
            <Section title={t('settings.modelAndLimits')}>
              <AgentModelFields form={form} readOnly={false} />
            </Section>
            <AgentInstructionsField form={form} readOnly={false} />
            <AgentMannerFields form={form} readOnly={false} />
            <Section
              description={t('create.toolsDescription')}
              title={t('access.toolsAndApps')}
            >
              <NewAgentTools form={form} />
            </Section>
            <Section title={t('settings.todos')}>
              <AgentTodosSetting canManageTodos={isOrganizationAdmin} form={form} readOnly={false} />
            </Section>
          </PageBody>
        </div>
        <DesignerAssistantDock onOpen={() => setDockOpen(true)} open={dockOpen}>
          {chat(false, () => setDockOpen(false))}
        </DesignerAssistantDock>
      </div>
      ) : null}
    </div>
  )
}
