import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAgentMailbox } from '../../../../facades/agent-mailbox/hooks'
import { useAgentStatus, useAgents } from '../../../../facades/agents/hooks'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { useChannels } from '../../../../facades/channels/hooks'
import {
  isToolEnabled,
  usePersonalAssistantToolCatalog,
} from '../../../../facades/designer/tool-catalog'
import { useProjects } from '../../../../facades/projects/hooks'
import { useAgentTriggers } from '../../../../facades/triggers/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { agentStatusSentence } from '../../../../lib/status-sentences'
import { Notice } from '../../../primitives/Notice'
import { PageBody, Section } from '../../../shared/PageBody'
import { AgentStoreSection } from '../../agent-store/AgentStoreSection'
import { ModelTierLabel } from '../../model-tiers/ModelTierLabel'
import { agentModelIdentity, tierOfOption } from '../../model-tiers/tier-options'
import { AgentAvailability } from '../AgentAvailability'
import { agentOwnershipLabel } from '../AgentOwnershipState'
import { useAgentEditViewer } from '../agent-edit-authority'
import { PrivateAgentHomeLink } from '../PrivateAgentHomeLink'
import type { AgentPageTab } from './agent-page-tabs'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import type { AgentConfigForm } from './useAgentConfigForm'

type AgentAboutTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  form: AgentConfigForm
  onSelectTab: (tab: AgentPageTab) => void
}

const tabLinkClass = 'text-[color:var(--lnk)] hover:underline'

const TabButton = ({ children, onClick }: { children: string; onClick: () => void }) => (
  <button className={tabLinkClass} onClick={onClick} type="button">{children}</button>
)

const chipClass = [
  'rounded-full border border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-1',
  'text-xs text-[color:var(--tx2)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--tx)]',
].join(' ')

/** Where the agent works: its rooms, and the projects they belong to. */
const WhereItLives = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const channels = useChannels()
  const projects = useProjects()
  const rooms = useMemo(
    () => (channels.data ?? []).filter((channel) =>
      agent.channelIds.includes(channel.id) && channel.type !== 'dm'),
    [agent.channelIds, channels.data],
  )
  const projectRows = useMemo(() => {
    const ids = new Set(rooms.map((room) => room.projectId))
    return (projects.data ?? []).filter((project) => ids.has(project.id))
  }, [projects.data, rooms])

  if (agent.visibility === 'private') {
    return (
      <p className="text-sm text-[color:var(--tx2)]">
        {t('about.privateConversation')}{' '}
        <PrivateAgentHomeLink agent={agent} className={tabLinkClass} />
      </p>
    )
  }
  if (rooms.length === 0) {
    return (
      <p className="text-sm text-[color:var(--tx2)]">
        {t('about.noChannels')}
      </p>
    )
  }
  return (
    <div className="grid gap-2 text-sm text-[color:var(--tx2)]">
      <div className="flex flex-wrap gap-2">
        {rooms.map((room) => (
          <Link className={chipClass} key={room.id} to={`/channels/${room.id}`}>#{room.label}</Link>
        ))}
      </div>
      {projectRows.length > 0 ? (
        <p>
          {t(projectRows.length === 1 ? 'about.inProject' : 'about.inProjects')}{' '}
          {projectRows.map((project, index) => (
            <span key={project.id}>
              {index > 0 ? ', ' : ''}
              <Link className={tabLinkClass} to={`/projects/${project.id}`}>{project.name}</Link>
            </span>
          ))}
          .
        </p>
      ) : null}
    </div>
  )
}

/** Things about this agent somebody has to act on, each with where to act. */
const AttentionItems = ({
  agent,
  builtIn,
  form,
  onSelectTab,
}: Pick<AgentAboutTabProps, 'agent' | 'builtIn' | 'form' | 'onSelectTab'>) => {
  const { t } = useTranslation('agentPage')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const mailbox = useAgentMailbox(builtIn ? undefined : agent.id)
  const triggers = useAgentTriggers(agent.id, isOrganizationAdmin && !builtIn)
  const stopped = (triggers.data ?? []).filter((trigger) =>
    trigger.status === 'error' || trigger.status === 'needs_reauthorization')
  const modelGone = !form.modelsLoading && Boolean(form.state.model || form.state.provider) && !form.selectedModel
  const items: Array<{ id: string; node: ReactNode }> = []
  if (modelGone) {
    items.push({
      id: 'model',
      node: (
        <>
        {t('about.modelUnavailable')}{' '}
          <TabButton onClick={() => onSelectTab('settings')}>{t('about.chooseModel')}</TabButton>
        </>
      ),
    })
  }
  if (mailbox.data?.status === 'suspended') {
    items.push({
      id: 'mailbox',
      node: <>{t('about.emailSuspended')}{mailbox.data.statusReason ? `: ${mailbox.data.statusReason}` : '.'}</>,
    })
  }
  if (stopped.length > 0) {
    items.push({
      id: 'schedules',
      node: (
        <>
          {t(stopped.length === 1 ? 'about.oneScheduleStopped' : 'about.schedulesStopped',
            { count: stopped.length })}{' '}
          <TabButton onClick={() => onSelectTab('schedule')}>{t('about.openSchedule')}</TabButton>
        </>
      ),
    })
  }
  if (items.length === 0) return null
  return (
    <Section title={t('about.needsAttention')}>
      <ul className="grid gap-2">
        {items.map((item) => (
          <li key={item.id}>
            <Notice size="sm" tone="warning">{item.node}</Notice>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/**
 * About: what this agent is, where it works, what it may use, and what needs
 * attention. The page's landing tab for everyone, so it reads well to a
 * person who may not change anything here — every doorway it offers is to a
 * tab or page they can open.
 */
export const AgentAboutTab = ({ agent, builtIn, canEdit, form, onSelectTab }: AgentAboutTabProps) => {
  const { t } = useTranslation('agentPage')
  const { t: te } = useTranslation('agents')
  const mailbox = useAgentMailbox(builtIn ? undefined : agent.id)
  const viewer = useAgentEditViewer()
  // A built-in agent's live status read is closed (it 404s); the record alone
  // says what state it was last in.
  const { data: status } = useAgentStatus(builtIn ? undefined : agent.id)
  const { data: agents = [] } = useAgents({ scope: 'all', enabled: Boolean(agent.parentAgentId) })
  const parent = agent.parentAgentId ? agents.find((candidate) => candidate.id === agent.parentAgentId) : undefined
  // The Personal Assistant's count is its own list's (Access), not the
  // shared-agent catalogue read through a policy that decides nothing for it.
  const personalAssistantTools = usePersonalAssistantToolCatalog(agent.todosEnabled)
  const enabledTools = agent.agentKind === 'personal_assistant'
    ? personalAssistantTools.options.filter((option) => option.defaultEnabled).length
    : form.toolCatalog.options.filter((option) =>
      isToolEnabled(option, agent.toolPolicy ?? {})).length
  const state = agentStatusSentence(agent.status)
  // The form's selection is what runs: a person's private choice for a built-in, else the agent's own.
  const identity = form.selectedModel ?? agentModelIdentity(agent)
  const tier = tierOfOption(identity)
  const modelName = form.selectedModel?.displayName ?? (agent.model || null)
  const modelLabel = tier ? (
    <ModelTierLabel
      tier={tier}
      {...(form.selectedModel ? { runsOn: form.selectedModel.providerDisplayName } : {})}
    />
  ) : modelName ? (
    <ModelTierLabel displayName={modelName} provider={identity.provider} tier={null} />
  ) : null
  const ownership = builtIn ? t('builtIn.provided') : agentOwnershipLabel(agent, viewer)

  return (
    <PageBody>
      {builtIn ? <BuiltInAgentNote /> : null}
      <AttentionItems agent={agent} builtIn={builtIn} form={form} onSelectTab={onSelectTab} />

      <Section title={t('about.whatItIs')}>
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-[color:var(--tx3)]">{t('config.role')}</dt>
          <dd className="text-[color:var(--tx)]">{agent.role}</dd>
          <dt className="text-[color:var(--tx3)]">{t('about.whoManages')}</dt>
          <dd className="text-[color:var(--tx)]">
            {ownership}
            {!canEdit && !builtIn ? (
              <span className="text-[color:var(--tx3)]">{` · ${t('about.askManager')}`}</span>
            ) : null}
          </dd>
          <dt className="text-[color:var(--tx3)]">{t('config.model')}</dt>
          <dd className="text-[color:var(--tx)]">{modelLabel ?? t('about.noModel')}</dd>
          {mailbox.data ? <>
            <dt className="text-[color:var(--tx3)]">{t('access.emailAddress')}</dt>
            <dd className="min-w-0 break-all"><Link className={tabLinkClass}
              to={`/admin/agents/${agent.id}/mailbox`}>{mailbox.data.address}</Link>
              <span className="sr-only"> � {te('email.openMailbox')}</span>
            </dd>
          </> : null}
          {agent.parentAgentId ? (
            <>
              <dt className="text-[color:var(--tx3)]">{t('about.startedBy')}</dt>
              <dd className="text-[color:var(--tx)]">
                {parent
                  ? <Link className={tabLinkClass} to={`/admin/agents/${parent.id}`}>{parent.name}</Link>
                  : t('about.hiddenParent')}
                <span className="text-[color:var(--tx3)]">{` · ${t('about.helperDescription')}`}</span>
              </dd>
            </>
          ) : null}
        </dl>
        <AgentAvailability
          agentId={agent.id}
          canRepair={canEdit}
          localBindingId={agent.localInferenceBindingId}
          provider={agent.provider}
          systemManaged={agent.systemManaged}
        />
      </Section>

      {builtIn ? null : (
        <Section title={t('about.whereItWorks')}>
          <WhereItLives agent={agent} />
        </Section>
      )}

      <Section title={t('about.whatItMayUse')}>
        <p className="mb-3 text-sm text-[color:var(--tx2)]">{t('about.skillAccessHelp')}{' '}
          <TabButton onClick={() => onSelectTab('skills')}>{t('tabs.skills')}</TabButton></p>
        <div className="flex flex-wrap gap-2">
          <button className={chipClass} onClick={() => onSelectTab('access')} type="button">
            {t(enabledTools === 1 ? 'about.oneToolOn' : 'about.toolsOn', { count: enabledTools })}
          </button>
          {/* A built-in agent's Access tab has no browser section to open. */}
          {agent.browserEnabled && !builtIn ? (
            <button className={chipClass} onClick={() => onSelectTab('access')} type="button">
              {t('access.cloudBrowser')}
            </button>
          ) : null}
        </div>
      </Section>

      {builtIn ? null : <AgentStoreSection agentId={agent.id} />}

      <Section title={t('about.recentActivity')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {status?.currentToolName ? t('about.workingUsing', { tool: status.currentToolName }) : state.sentence}{' '}
          {t('about.lastActive', { date: new Date(agent.lastActivityAt).toLocaleString() })}
        </p>
        {builtIn ? null : (
          <p className="text-sm">
            <TabButton onClick={() => onSelectTab('activity')}>{t('about.seeConversations')}</TabButton>
          </p>
        )}
      </Section>
    </PageBody>
  )
}
