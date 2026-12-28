import { useMemo, useState, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { useAgentMailbox } from '../../../../facades/agent-mailbox/hooks'
import { useAgents } from '../../../../facades/agents/hooks'
import { useAgentRunFailures } from '../../../../facades/agents/queries'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { useChannels } from '../../../../facades/channels/hooks'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { useProjects } from '../../../../facades/projects/hooks'
import { useAgentTriggers } from '../../../../facades/triggers/hooks'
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
  AgentModelReadState,
  AgentNameRoleFields,
} from './AgentConfigFields'
import { AgentCoreDrafts } from './AgentCoreDrafts'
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
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const mailbox = useAgentMailbox(builtIn ? undefined : agent.id)
  const triggers = useAgentTriggers(agent.id, isOrganizationAdmin && !builtIn)
  // A built-in agent's run read is closed, like its other operational reads.
  const failures = useAgentRunFailures(builtIn ? undefined : agent.id).data?.failures.length ?? 0
  const stopped = (triggers.data ?? []).filter((trigger) =>
    trigger.status === 'error' || trigger.status === 'needs_reauthorization')
  const modelGone = !form.modelsLoading && !form.unconfirmedModel
    && Boolean(form.state.model || form.state.provider) && !form.selectedModel
  const items: Array<{ id: string; node: ReactNode }> = []
  if (modelGone || agent.modelFailing) {
    items.push({
      id: 'model',
      node: (
        <>
          {t(modelGone ? 'about.modelUnavailable' : 'about.modelFailing')}{' '}
          <LinkButton onClick={() => document.getElementById(MODEL_SECTION_ID)
            ?.scrollIntoView({ block: 'start' })}>
            {t('about.chooseModel')}
          </LinkButton>
        </>
      ),
    })
  }
  if (mailbox.data?.status === 'suspended') {
    items.push({
      id: 'mailbox',
      node: (
        <>
          {t('about.emailSuspended')}{mailbox.data.statusReason ? `: ${mailbox.data.statusReason}.` : '.'}{' '}
          <LinkButton onClick={() => onSelectView('access')}>{t('about.openEmailSettings')}</LinkButton>
        </>
      ),
    })
  }
  if (stopped.length > 0) {
    items.push({
      id: 'schedules',
      node: (
        <>
          {t(stopped.length === 1 ? 'about.oneScheduleStopped' : 'about.schedulesStopped',
            { count: stopped.length })}{' '}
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

  const pending = core?.state === 'draft_pending' ? core : undefined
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
        {pending && documents?.data?.space?.canRead ? (
          <AgentCoreDrafts agentId={agent.id} canEdit={pending.canEdit && !readOnly}
            files={pending.files} spaceId={documents.data.space.id} />
        ) : null}
        {core?.state === 'long' || pending?.long ? <Notice tone="neutral">{t('instructions.longAdvice')}</Notice> : null}
        <AgentInstructionsField form={form}
          readOnly={readOnly || pending?.files.some(file => file.role === 'identity') === true} />
        <Disclosure label={setupT('advancedForm.more')}>
          <AgentMannerFields form={form}
            readOnly={readOnly || pending?.files.some(file => file.role === 'working_rules') === true} />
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

function RemoveComputerModel({ remove }: { remove: () => Promise<void> }) {
  const { t: connectionsT } = useTranslation('settingsConnections')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(false)
  const disconnect = async () => {
    setBusy(true)
    setError(false)
    try { await remove() } catch { setError(true) } finally { setBusy(false) }
  }
  return <div className="grid gap-2 text-sm">
    <p>{connectionsT('localInference.teamShare.warning')}</p>
    {confirming ? <p>{connectionsT('localInference.teamShare.stops')}</p> : null}
    <div className="flex gap-4">
      <button type="button" className="text-[color:var(--danger-text)] underline" disabled={busy}
        onClick={() => confirming ? void disconnect() : setConfirming(true)}>
        {confirming ? connectionsT('localInference.teamShare.confirm') : connectionsT('localInference.teamShare.remove')}
      </button>
      {confirming ? <button type="button" className="underline" disabled={busy}
        onClick={() => { setConfirming(false); setError(false) }}>
        {connectionsT('localInference.teamShare.cancel')}</button> : null}
    </div>
    {error ? <p role="alert">{connectionsT('localInference.teamShare.error')}</p> : null}
  </div>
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
  // Keep the controls and their pending edits mounted after the first reveal.
  const [optionsOpen, setOptionsOpen] = useState<boolean | undefined>(undefined)
  // The Personal Assistant's telephone voice is an organisation owner or admin's to choose.
  const voiceReadOnly = readOnly && !(builtIn && agent.agentKind === 'personal_assistant' && isOrganizationAdmin)
  return (
    <Section className="agent-form-terse" title={<span id={MODEL_SECTION_ID}>{t('config.model')}</span>}>
      <AgentModelReadState form={form} />
      {!readOnly && form.removeComputerModel
        ? <RemoveComputerModel key={agent.localInferenceBindingId} remove={form.removeComputerModel} /> : null}
      {readOnly ? (
        <AgentModelFields agentId={agent.id} form={form} includeOptions={false} readOnly={readOnly} />
      ) : (
        <CapabilitySection agentId={agent.id} form={form} onOpenAdvanced={() => setOptionsOpen(true)} />
      )}
      <Disclosure
        data-testid="agent-model-more"
        label={setupT('advancedForm.more')}
        onOpenChange={setOptionsOpen}
        open={optionsOpen ?? false}
      >
        <div className="grid gap-5">
          <AgentModelFields
            agentId={agent.id}
            form={form}
            includeModel={!readOnly && !capabilityIsModelField(form)}
            modelFieldId="agent-custom-model"
            readOnly={readOnly}
          />
          <div className="grid gap-3">
            <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('settings.telephoneTitle')}</h3>
            {optionsOpen !== undefined ? (
              <AgentTelephoneVoiceSettings agentId={agent.id} readOnly={voiceReadOnly} />
            ) : null}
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
  const { data: agents = [] } = useAgents({ scope: 'all', enabled: Boolean(agent.parentAgentId) })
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
