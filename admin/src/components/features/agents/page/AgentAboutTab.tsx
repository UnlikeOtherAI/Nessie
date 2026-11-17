import { useMemo, useState, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { useAgentMailbox } from '../../../../facades/agent-mailbox/hooks'
import { useAgentIdentities } from '../../../../facades/agents/identity-directory'
import { useAgentAttention } from '../../../../facades/agents/queries'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { useChannels } from '../../../../facades/channels/hooks'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { useProjects } from '../../../../facades/projects/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { Skeleton } from '../../../primitives/Skeleton'
import { Disclosure } from '../../../shared/Disclosure'
import { PageBody, Section } from '../../../shared/PageBody'
import { AgentStoreSection } from '../../agent-store/AgentStoreSection'
import { RecruitSetupList } from '../../recruits/RecruitSetupList'
import { PrivateAgentHomeLink } from '../PrivateAgentHomeLink'
import { CapabilitySection, capabilityIsModelField } from '../setup/CapabilitySection'
import type { AgentPageView } from './agent-page-tabs'
import {
  AgentInstructionsField,
  AgentMannerFields,
  AgentModelFields,
  AgentNameRoleFields,
} from './AgentConfigFields'
import { AgentCoreRestore } from './AgentCoreRestore'
import { AgentSaveLine } from './AgentSaveLine'
import { AgentTelephoneVoiceSettings } from './AgentTelephoneVoiceSettings'
import { BuiltInAgentNote } from './BuiltInAgentNote'
import type { AgentConfigForm } from './useAgentConfigForm'

type AgentAboutTabProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  /** Absent for a built-in agent, whose document read is closed. */
  documents?: UseQueryResult<AgentDocumentsResponse>
  form: AgentConfigForm
  onSelectView: (view: AgentPageView) => void
}

const linkClass = 'text-[color:var(--lnk)] hover:underline'
/** The Model section, which an attention item about the model scrolls to. */
const MODEL_SECTION_ID = 'agent-model-section'

const LinkButton = ({ children, onClick }: { children: string; onClick: () => void }) => (
  <button className={linkClass} onClick={onClick} type="button">{children}</button>
)

const chipClass = [
  'rounded-full border border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-1',
  'text-xs text-[color:var(--tx2)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--tx)]',
].join(' ')

/** Things about this agent somebody has to act on, each with where to act. */
const AttentionItems = ({
  agent,
  builtIn,
  form,
  onSelectView,
}: Pick<AgentAboutTabProps, 'agent' | 'builtIn' | 'form' | 'onSelectView'>) => {
  const { t } = useTranslation('agentPage')
  // One read for all three; a built-in agent's operational reads are closed.
  // Stopped schedules are an organisation owner or admin's, decided by the server.
  const attention = useAgentAttention(builtIn ? undefined : agent.id).data
  const failures = attention?.failedRuns ?? 0
  const stoppedCount = attention?.stoppedSchedules ?? 0
  const modelGone = !form.modelsLoading && Boolean(form.state.model || form.state.provider) && !form.selectedModel
  const items: Array<{ id: string; node: ReactNode }> = []
  if (modelGone) {
    items.push({
      id: 'model',
      node: (
        <>
          {t('about.modelUnavailable')}{' '}
          <LinkButton onClick={() => document.getElementById(MODEL_SECTION_ID)
            ?.scrollIntoView({ block: 'start' })}>
            {t('about.chooseModel')}
          </LinkButton>
        </>
      ),
    })
  }
  if (attention?.mailboxSuspended) {
    const reason = attention.mailboxSuspended.reason
    items.push({
      id: 'mailbox',
      node: (
        <>
          {t('about.emailSuspended')}{reason ? `: ${reason}.` : '.'}{' '}
          <LinkButton onClick={() => onSelectView('access')}>{t('about.openEmailSettings')}</LinkButton>
        </>
      ),
    })
  }
  if (stoppedCount > 0) {
    items.push({
      id: 'schedules',
      node: (
        <>
          {t(stoppedCount === 1 ? 'about.oneScheduleStopped' : 'about.schedulesStopped',
            { count: stoppedCount })}{' '}
          <LinkButton onClick={() => onSelectView('schedule')}>{t('about.openSchedule')}</LinkButton>
        </>
      ),
    })
  }
  if (failures > 0) {
    items.push({
      id: 'failures',
      node: (
        <>
          {t(failures === 1 ? 'about.oneRunFailed' : 'about.runsFailed', { count: failures })}{' '}
          <LinkButton onClick={() => onSelectView('activity')}>{t('about.seeFailures')}</LinkButton>
        </>
      ),
    })
  }
  if (items.length === 0) return null
  return (
    <Section title={t('about.needsAttention')}>
      <ul className="grid gap-2" data-testid="agent-attention">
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
 * What the agent is told. Its instructions are a field of the page's form,
 * saved when typing rests or the field is left; how it talks folds under More
 * options. The read behind it can fail or be narrower than the agent, and each
 * of those is said here without taking the rest of the page with it.
 */
const InstructionsSection = ({
  agent,
  builtIn,
  documents,
  form,
  readOnly,
}: Pick<AgentAboutTabProps, 'agent' | 'builtIn' | 'form'> & {
  documents: UseQueryResult<AgentDocumentsResponse> | undefined
  readOnly: boolean
}) => {
  const { t } = useTranslation('agentPage')
  const { t: setupT } = useTranslation('agentSetup')
  const core = documents?.data?.core
  if (core?.state === 'restore_required') return <AgentCoreRestore agentId={agent.id} core={core} />

  const body = (() => {
    if (!builtIn && documents && (documents.isPending || documents.isPlaceholderData)) {
      return <Skeleton variant="detail" />
    }
    // Documents can be narrower than the agent: a reader who cannot open the
    // agent's own space sees that, never its instructions by another road.
    if (!builtIn && documents?.data?.space && !documents.data.space.canRead) {
      return <Notice tone="neutral">{t('instructions.noDocumentAccess')}</Notice>
    }
    if (!builtIn && (documents?.isError || !documents?.data?.coreDocuments)) {
      return (
        <Notice role="alert" tone="danger">
          {t('instructions.loadError')}{' '}
          <LinkButton onClick={() => void documents?.refetch()}>{t('instructions.retry')}</LinkButton>
        </Notice>
      )
    }
    return (
      <>
        {core?.state === 'oversized' ? <Notice tone="warning">{t('instructions.overTokenLimit')}</Notice> : null}
        <AgentInstructionsField form={form} readOnly={readOnly} />
        <Disclosure label={setupT('advancedForm.more')}>
          <AgentMannerFields form={form} readOnly={readOnly} />
        </Disclosure>
      </>
    )
  })()

  return (
    // Somebody who cannot change the instructions needs no advice on writing them.
    <Section className={readOnly ? 'agent-form-terse' : undefined} title={setupT('advancedForm.behaviour')}>
      {body}
    </Section>
  )
}

/** Where a missing model is decided, said to the person who can decide it. */
const ModelDoorways = () => {
  const { t } = useTranslation('agentPage')
  const organization = useCurrentOrganization()
  const canManageModels = organization.data?.administration.status === 'allowed'
  return (
    <p className="text-xs leading-5 text-[color:var(--tx3)]">
      {t('settings.planHelpPrefix')}{' '}
      <Link className={linkClass} to="/settings/accounts?tab=ai">{t('settings.connectedAccounts')}</Link>.{' '}
      {canManageModels ? (
        <>{t('settings.modelsAdminPrefix')} <Link className={linkClass} to="/admin/models">{t('settings.aiModels')}</Link>.</>
      ) : (
        t('settings.modelMissing')
      )}
    </p>
  )
}

/**
 * What runs the agent. Whoever may change it chooses a level, with the exact
 * model, effort and voices folded under More options; a built-in agent, or one
 * a person may only fund, shows the model as it stands with the same fold.
 */
const ModelSection = ({
  agent,
  builtIn,
  form,
  readOnly,
}: Pick<AgentAboutTabProps, 'agent' | 'builtIn' | 'form'> & { readOnly: boolean }) => {
  const { t } = useTranslation('agentPage')
  const { t: setupT } = useTranslation('agentSetup')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [optionsOpen, setOptionsOpen] = useState(false)
  // The Personal Assistant's telephone voice is an organisation owner or admin's to choose.
  const voiceReadOnly = readOnly && !(builtIn && agent.agentKind === 'personal_assistant' && isOrganizationAdmin)
  return (
    <Section className="agent-form-terse" title={<span id={MODEL_SECTION_ID}>{t('config.model')}</span>}>
      {readOnly ? (
        <AgentModelFields agentId={agent.id} form={form} includeOptions={false}
          localNoticeEnabled={optionsOpen} readOnly={readOnly} />
      ) : (
        <CapabilitySection agentId={agent.id} form={form} localNoticeEnabled={optionsOpen}
          onOpenAdvanced={() => setOptionsOpen(true)} />
      )}
      <Disclosure
        data-testid="agent-model-more"
        label={setupT('advancedForm.more')}
        onOpenChange={setOptionsOpen}
        open={optionsOpen}
      >
        <div className="grid gap-5">
          <AgentModelFields
            agentId={agent.id}
            form={form}
            includeModel={!readOnly && !capabilityIsModelField(form)}
            modelFieldId="agent-custom-model"
            localNoticeEnabled={optionsOpen}
            readOnly={readOnly}
          />
          <div className="grid gap-3">
            <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('settings.telephoneTitle')}</h3>
            {/* Its two reads wait for the fold to open; the heading stays findable. */}
            {optionsOpen ? <AgentTelephoneVoiceSettings agentId={agent.id} readOnly={voiceReadOnly} /> : null}
          </div>
        </div>
      </Disclosure>
      {form.state.provider === 'executor/chatgpt' || form.state.provider === 'local/ollama'
        ? null : <ModelDoorways />}
    </Section>
  )
}

/** Where the agent works: its rooms, the projects they belong to, and its email address. */
const WhereItWorks = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const channels = useChannels()
  const projects = useProjects()
  const mailbox = useAgentMailbox(agent.id)
  const rooms = useMemo(
    () => (channels.data ?? []).filter((channel) =>
      agent.channelIds.includes(channel.id) && channel.type !== 'dm'),
    [agent.channelIds, channels.data],
  )
  const projectRows = useMemo(() => {
    const ids = new Set(rooms.map((room) => room.projectId))
    return (projects.data ?? []).filter((project) => ids.has(project.id))
  }, [projects.data, rooms])

  return (
    <Section title={t('about.whereItWorks')}>
      <div className="grid gap-2 text-sm text-[color:var(--tx2)]">
        {agent.visibility === 'private' ? (
          <p>
            {t('about.privateConversation')}{' '}
            <PrivateAgentHomeLink agent={agent} className={linkClass} />
          </p>
        ) : rooms.length === 0 ? (
          <p>{t('about.noChannels')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {rooms.map((room) => (
              <Link className={chipClass} key={room.id} to={`/channels/${room.id}`}>#{room.label}</Link>
            ))}
          </div>
        )}
        {projectRows.length > 0 ? (
          <p>
            {t(projectRows.length === 1 ? 'about.inProject' : 'about.inProjects')}{' '}
            {projectRows.map((project, index) => (
              <span key={project.id}>
                {index > 0 ? ', ' : ''}
                <Link className={linkClass} to={`/projects/${project.id}`}>{project.name}</Link>
              </span>
            ))}
            .
          </p>
        ) : null}
        {mailbox.data ? (
          <p className="min-w-0 break-all" data-testid="agent-about-mailbox">
            {t('about.emailAt')}{' '}
            <Link className={linkClass} to={`/admin/agents/${agent.id}/mailbox`}>{mailbox.data.address}</Link>
          </p>
        ) : null}
      </div>
    </Section>
  )
}

/** A helper names the agent that made it, which is where its work is decided. */
const HelperOf = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const { data: agents = [] } = useAgentIdentities(Boolean(agent.parentAgentId))
  const parent = agents.find((candidate) => candidate.id === agent.parentAgentId)
  return (
    <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-helper-of">
      {t('about.helperOf')}{' '}
      {parent
        ? <Link className={linkClass} to={`/admin/agents/${parent.id}`}>{parent.name}</Link>
        : t('about.hiddenParent')}{' '}
      {t('about.helperPurpose')}
    </p>
  )
}

/**
 * About: what this agent is and how it is set up, on one page — anything that
 * needs somebody's attention, its name, what it is told, what runs it, and
 * where it works. Whoever manages the agent edits here and every change saves
 * as it is made; anybody else reads the same sections with nothing to change.
 */
export const AgentAboutTab = ({ agent, builtIn, canEdit, documents, form, onSelectView }: AgentAboutTabProps) => {
  const { t } = useTranslation('agentPage')
  const readOnly = builtIn || !canEdit

  return (
    <PageBody>
      <AgentSaveLine form={form} />
      {builtIn ? <BuiltInAgentNote agent={agent} /> : null}
      <AttentionItems agent={agent} builtIn={builtIn} form={form} onSelectView={onSelectView} />
      {builtIn ? null : <RecruitSetupList agentId={agent.id} />}
      {agent.parentAgentId ? <HelperOf agent={agent} /> : null}

      {/* Its name and description head every tab; only somebody who may change them gets the fields. */}
      {readOnly ? null : (
        <Section className="agent-form-terse" title={t('settings.nameAndRole')}>
          <AgentNameRoleFields form={form} readOnly={false} sideBySide />
        </Section>
      )}

      <InstructionsSection agent={agent} builtIn={builtIn} documents={documents} form={form} readOnly={readOnly} />
      <ModelSection agent={agent} builtIn={builtIn} form={form} readOnly={readOnly} />
      {builtIn ? null : <WhereItWorks agent={agent} />}
      {builtIn ? null : <AgentStoreSection agentId={agent.id} />}
    </PageBody>
  )
}
