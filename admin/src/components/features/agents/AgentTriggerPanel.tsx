import { Suspense, startTransition, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import {
  useAgentDoneTriggers,
  useAgentTriggerActivity,
  useAgentTriggers,
  useFireTrigger,
  usePauseTrigger,
  useReauthorizeTrigger,
  useResumeTrigger,
} from '../../../facades/triggers/hooks'
import type { AgentRecord, AgentTriggerRecord } from '../../../lib/api-client'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { SectionLabel } from '../../primitives/SectionLabel'
import { EmptyState } from '../../shared/EmptyState'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { findTriggerActivity, groupTriggers } from '../triggers/trigger-groups'
import { useChannels } from '../../../facades/channels/hooks'
import { useTriggerRegistry } from '../triggers/useTriggersPageState'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'
import { useDashboardTriggers } from '../../../facades/dashboards/conversation'
import { useClientsEmailTriggerSources } from '../../../facades/triggers/email-trigger-setup'
import { ClientsEmailTriggerSourceRow } from '../triggers/ClientsEmailTriggerSourceRow'
import { QueryState } from '../../shared/QueryState'
import { useAgentDmDoorway } from '../../../providers/useDirectConversationNavigation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useManagedRunSources } from '../../../facades/triggers/managed-run-sources'
import { OwnedWeeklyTaskPermissions } from '../triggers/WeeklyProjectionPermission'
import { ManagedRunSourceSection } from './ManagedRunSourceLink'
import {
  AgentDoneSchedules,
  DoneSchedulesPager,
  type DoneScheduleList,
  type DoneScheduleRow,
} from './AgentDoneSchedules'
import { AgentTriggerRow, type AgentTriggerRowActions } from './AgentTriggerRow'
import { privateAgentHomeChannelId } from './PrivateAgentHomeLink'
import { useConversationSources } from '../../../facades/agents/conversations/conversation-sources'
import { rowsOfRead, triggerPanelReads, triggerReaderOf, type TriggerPlace } from './trigger-reader'
import { ConversationSourceList, MoveUpdatesAction } from './ConversationSourceList'
import type { ConversationMoveDoorway } from '../channels/move-conversation-updates'

// The editor opens on a press, so its code loads then and not with the list
// (docs/standards/admin/first-load.md). Its two ways in start the load early:
// the add link, and a row's Edit, reached through the list it sits in.
const TriggerEditorDialog = lazyDoorway(() =>
  import('../triggers/TriggerEditorDialog').then((module) => module.TriggerEditorDialog))
const editorIntent = { onFocus: TriggerEditorDialog.preload, onPointerEnter: TriggerEditorDialog.preload }

type AgentTriggerPanelProps = {
  dashboardId?: string
  agent: AgentRecord
  /**
   * The conversation this panel sits in, if any: an edited trigger posts there
   * unless the person picks another of the agent's channels.
   */
  channelId?: string
  threadId?: string
  /**
   * The reader is the person of this agent DM, in one of its conversations
   * but General. They read the triggers they set up here, without editing
   * them, and everything else that reports here by its kind
   * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors).
   */
  ownConversation?: boolean
  /**
   * The conversation surface's one "Move updates to a new conversation",
   * offered again beside what reports here, where the decision is made.
   */
  conversationMove?: ConversationMoveDoorway | null
  /**
   * What this surface calls the list, when the tab it sits in does not already
   * say. The agent page's Triggers tab and a conversation's Triggers tab both
   * render this one panel; the prop exists so a surface with different words
   * does not fork it.
   */
  title?: string
  /**
   * The done schedules' paged read, when the surface holding this panel owns a
   * page footer and puts the pager there (`AgentScheduleTab`). Absent, the
   * panel reads the list itself and closes it with the pager.
   */
  doneList?: DoneScheduleList
}

/** The server's no to a reader with no DM of theirs with the agent: then the owner's notice stands. */
const readRefused = (error: unknown): boolean =>
  error instanceof ApiClientError && (error.status === 403 || error.status === 404)

/**
 * The paged read of an agent's done one-off schedules, on the terms the panel
 * lists triggers at all. A surface with a page footer calls it and hands the
 * result to both the panel and the footer's pager.
 */
export const useAgentDoneSchedules = (
  agent: AgentRecord,
  options: TriggerPlace & { enabled?: boolean } = {},
): DoneScheduleList => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  return useAgentDoneTriggers(agent.id, {
    enabled: (options.enabled ?? true) && triggerReaderOf(agent, isOrganizationAdmin, options) !== null,
    ...(options.threadId ? { threadId: options.threadId } : {}),
  })
}

export function useAgentTriggerActions(agent: AgentRecord) {
  const { t } = useTranslation('agents')
  const displayName = agentDisplayName(agent, t)
  const pause = usePauseTrigger()
  const resume = useResumeTrigger()
  const reauthorize = useReauthorizeTrigger()
  const fire = useFireTrigger()
  const conversationDoorway = useAgentDmDoorway()
  const navigate = useOpenRoute()
  const [editor, setEditor] = useState<{ trigger?: AgentTriggerRecord; email?: boolean } | null>(null)
  // Opened as a transition: an editor whose code is already there is then drawn
  // at once, where an urgent update would show its empty placeholder first and
  // React holds a placeholder for 300 ms.
  const openEditor = (next: { trigger?: AgentTriggerRecord; email?: boolean }) =>
    startTransition(() => setEditor(next))
  const [actionError, setActionError] = useState<string | null>(null)

  const onError = (key: string) => (error: unknown) => setActionError(formErrorMessage(error, t(key)))
  const actions: AgentTriggerRowActions = {
    onEdit: (trigger) => openEditor({ trigger }),
    onFire: (trigger) => {
      setActionError(null)
      fire.mutate({
        payload: { agentId: agent.id, triggerType: trigger.type },
        prompt: t('triggers.runPrompt', { name: displayName }),
        triggerId: trigger.id,
      }, { onError: onError('triggers.fireFailed') })
    },
    onPause: (triggerId) => {
      setActionError(null)
      pause.mutate(triggerId, { onError: onError('triggers.pauseFailed') })
    },
    onReauthorize: (triggerId) => {
      setActionError(null)
      reauthorize.mutate({ triggerId }, { onError: onError('triggers.reauthorizeFailed') })
    },
    onResume: (triggerId) => {
      setActionError(null)
      resume.mutate(triggerId, { onError: onError('triggers.resumeFailed') })
    },
  }
  const home = privateAgentHomeChannelId(agent)
  const askAgent = () => {
    setActionError(null)
    if (home) {
      void navigate(`/channels/${home}`)
      return
    }
    conversationDoorway.open(agent.id, onError('triggers.askFailed'))
  }

  return { actions, editor, setEditor, openEditor, actionError, askAgent, conversationDoorway, busy: pause.isPending
    || resume.isPending || reauthorize.isPending || fire.isPending }
}

const quietLinkClass =
  'inline-flex min-h-11 items-center text-[color:var(--lnk)] underline-offset-2 hover:underline'

/**
 * Everything that wakes one agent â€” schedules, intervals, board columns,
 * document watches, webhooks, events â€” with the controls a person runs them
 * by. The agent page's Triggers tab and a conversation's Triggers tab are this
 * one panel; the full trigger page stays one link away for its deliveries and
 * machine access.
 *
 * Live triggers are all here, in full. One-off schedules that have already run
 * sit under the live schedules, one line each and a page at a time: every
 * reminder an agent was asked for leaves one, so they only accumulate.
 *
 * A new schedule is asked for first: every agent can schedule its own work
 * from a conversation (`schedule_task`: once, repeating or at an interval),
 * so that is the doorway the panel leads with, and nothing here is a primary
 * button. The doorway promises a schedule and nothing more, because that is
 * the one kind an agent sets up for itself when asked; the Personal Assistant
 * also sets up Email received (`email_trigger_setup`), so its sentence names
 * both. The form stays one quiet link away for what asking cannot do â€” a
 * webhook, an event, a board column â€” and opens here, over the panel, locked
 * to this agent and on a draft of its own, so the Automations page's unsent
 * create is never replaced by one begun here. Editing opens the same editor.
 *
 * The trigger routes are an organisation owner's, so anybody else is told who
 * manages them rather than shown an empty list, unless the server lets them
 * read their own: on the Personal Assistant, each its author's, and in their
 * DM with the agent, read-only, each row opening its trigger's page.
 */
export const AgentTriggerPanel = ({
  agent, channelId, threadId, dashboardId, title, doneList, ownConversation = false, conversationMove = null,
}: AgentTriggerPanelProps) => {
  const { t } = useTranslation('agents')
  const { t: emailText } = useTranslation('triggers')
  const { t: dashboardText } = useTranslation('dashboards')
  const displayName = agentDisplayName(agent, t)
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const sections = useSectionFeatures()
  const canSetUpEmail = sections.enabled('admin') && sections.enabled('comms')
  const place: TriggerPlace = { channelId, dashboardId, ownConversation, threadId }
  const reader = triggerReaderOf(agent, isOrganizationAdmin, place)
  const listsAgentTriggers = reader !== null
  const reads = triggerPanelReads(agent, reader, place)
  // What else reports into this conversation; answered for the DM's person alone.
  const conversationSources = useConversationSources(threadId, reads.conversationSources)
  const agentTriggerQuery = useAgentTriggers(agent.id, listsAgentTriggers)
  const refused = reader === 'dmPerson' && agentTriggerQuery.isError && readRefused(agentTriggerQuery.error)
  const agentTriggers = listsAgentTriggers && !refused ? agentTriggerQuery.data ?? [] : []
  const sources = useClientsEmailTriggerSources(agent.id, reads.emailSources)
  const dashboardTriggers = useDashboardTriggers(dashboardId)
  const ownDoneList = useAgentDoneSchedules(agent, { ...place, enabled: !doneList })
  const done = doneList ?? ownDoneList
  const doneRefused = reader === 'dmPerson' && done.query.isError && readRefused(done.query.error)
  const { data: activity = [] } = useAgentTriggerActivity(agent.id, listsAgentTriggers && !refused)
  const { actions, editor, setEditor, openEditor, actionError, askAgent, conversationDoorway } =
    useAgentTriggerActions(agent)

  const managedSources = useManagedRunSources(agent.id, reads.managedSources)
  const showManagedSources = reads.managedSources && managedSources.isSuccess && !managedSources.isFetching
    && managedSources.data.length > 0
  const managedSourceSection = showManagedSources
    ? <ManagedRunSourceSection sources={managedSources.data} /> : null

  // In the person's own conversation what reports there is listed whatever their triggers' read answers.
  if (!dashboardId && !reads.conversationSources && (reader === null || refused)) {
    const ownerNotice = !managedSourceSection && <p className="text-sm text-[color:var(--tx2)]">
      {t('triggers.ownerCanSee', { name: displayName })}
    </p>
    return (
      <section className="grid gap-2" data-testid="agent-trigger-panel">
        <SectionLabel>{title ?? t('triggers.title')}</SectionLabel>
        {managedSourceSection}
        {channelId || threadId ? ownerNotice :
          <OwnedWeeklyTaskPermissions agentId={agent.id} empty={ownerNotice} />}
      </section>
    )
  }
  if (dashboardId && (dashboardTriggers.isLoading || dashboardTriggers.isError)) {
    return <QueryState query={dashboardTriggers} errorLabel={dashboardText('designer.scheduleError')}
      loadingLabel={dashboardText('designer.scheduleLoading')}>{() => null}</QueryState>
  }

  // Nothing is said to be here, or not, until every read of it has answered.
  const unsettled = [...(listsAgentTriggers && !refused ? [agentTriggerQuery] : []),
    ...(reads.emailSources ? [sources] : []), ...(reads.conversationSources ? [conversationSources] : [])]
    .find((query) => query.isLoading || query.isError)
  if (!dashboardId && unsettled) {
    return <QueryState query={unsettled}
      errorLabel={emailText('emailReceived.loadError')} loadingLabel={emailText('emailReceived.loading')}>{() => null}</QueryState>
  }
  // The first read of the done list decides whether anything is here at all,
  // so the panel waits for it; a later page loads inside its own table.
  if (!dashboardId && done.query.isLoading && done.page === 0) {
    return <QueryState query={done.query} errorLabel={t('triggers.done.loadError')}
      loadingLabel={emailText('emailReceived.loading')}>{() => null}</QueryState>
  }
  // A dashboard's schedules arrive as one short list; an agent's live triggers
  // and its done one-offs are two reads, the second a page at a time.
  const listed = dashboardId ? dashboardTriggers.data ?? []
    : threadId ? agentTriggers.filter(trigger => trigger.targetThreadId === threadId) : agentTriggers
  const emailSources = rowsOfRead(reads.emailSources, sources)
  const represented = new Set(emailSources.map(source => source.triggerId))
  const live = listed.filter(trigger => !trigger.done && !represented.has(trigger.id))
  // A source the list above already shows is not named twice.
  const shownIds = new Set([...listed.map(trigger => trigger.id), ...represented])
  const otherSources = rowsOfRead(reads.conversationSources, conversationSources)
    .filter(source => source.threadId === threadId && !shownIds.has(source.id))
  const doneRows: DoneScheduleRow[] = dashboardId
    ? listed.filter(trigger => trigger.done).map(trigger => ({ lastOutcome: null, trigger }))
    : doneRefused ? [] : done.items
  // Paging past the first page means done schedules exist, whatever this page holds.
  const hasDone = doneRows.length > 0 || (!dashboardId && !doneRefused && (done.page > 0 || done.query.isError))
  const readOnly = Boolean(dashboardId) || !isOrganizationAdmin
  // The DM's person may open the page of every trigger listed to them, and change none.
  const opensPage = reader === 'dmPerson'
  const moveAction = conversationMove?.offered ? <MoveUpdatesAction doorway={conversationMove} /> : null
  const marksPrivate = !dashboardId && agent.agentKind !== 'personal_assistant' && agent.visibility !== 'private'
  const groups = groupTriggers(live)
  if (hasDone && !groups.some(group => group.key === 'time')) {
    groups.unshift({ key: 'time', triggers: [] })
  }
  if (emailSources.length && !groups.some(group => group.key === 'event')) {
    groups.splice(groups[0]?.key === 'time' ? 1 : 0, 0, { key: 'event', triggers: [] })
  }
  // A built-in agent holds no trigger of its own (`createAgentTrigger` refuses
  // one), so nothing offers to ask it for a schedule or to add one by hand.
  const canAskAgent = !dashboardId && !agent.systemSlug
  // By hand is an admin's, or a person's own Email received on their Personal Assistant.
  const canAddByHand = canAskAgent && sections.enabled('admin')
    && (isOrganizationAdmin || (agent.agentKind === 'personal_assistant' && canSetUpEmail))
  return (
    <section aria-label={title ?? t('triggers.title')} className="grid gap-6" data-testid="agent-trigger-panel">
      <div className="grid gap-1 border-b border-[color:var(--sep)] pb-3">
        {title ? <SectionLabel>{title}</SectionLabel> : null}
        {/* The Personal Assistant's triggers are each their author's own, and act as them. */}
        <p className="text-sm text-[color:var(--tx2)]">
          {dashboardId ? dashboardText('designer.schedules') : t(agent.agentKind === 'personal_assistant' ? 'triggers.personalDescription' : 'triggers.descriptionFor', {
            name: displayName,
          })}
        </p>
        {!dashboardId ? (
          // The size is set here and inherited: the app's unlayered
          // `button { font: inherit }` reset outranks a size utility on a button,
          // which drew the two buttons larger than the link beside them.
          <div className="flex flex-wrap items-center gap-x-5 text-sm">
            {/* In its own conversation the agent is already one tab away. */}
            {canAskAgent && channelId ? (
              <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-trigger-ask-here">
                {agent.agentKind === 'personal_assistant' && canSetUpEmail
                  ? t('triggers.askHerePersonal', { name: displayName, type: emailText('emailReceived.label') })
                  : t('triggers.askHere', { name: displayName })}
              </p>
            ) : canAskAgent ? (
              <button className={quietLinkClass} data-testid="agent-trigger-ask" disabled={conversationDoorway.isPending}
                onClick={askAgent} type="button">
                {t('triggers.askAgent', { name: displayName })}
              </button>
            ) : null}
            {/* The form, for what asking cannot do: an agent schedules its own
                work, but a webhook, an event or a board column is set up by a
                person, and only here does the editor open on this conversation.
                Somebody who does not manage the organisation sets up their own
                Email received trigger with it, on their Personal Assistant. */}
            {canAddByHand ? (
              <button
                className={`${quietLinkClass} disabled:cursor-not-allowed disabled:opacity-50`}
                data-testid="agent-trigger-create"
                disabled={agent.agentKind === 'personal_assistant' && Boolean(channelId) && !threadId}
                onClick={() => openEditor(!isOrganizationAdmin ? { email: true } : {})}
                type="button"
                {...editorIntent}
              >
                {!isOrganizationAdmin
                  ? t('triggers.addOfType', { type: emailText('emailReceived.label') })
                  : t('triggers.addByHand')}
              </button>
            ) : null}
            {/* The same list in Automations, narrowed to this agent, beside every
                other kind. Automations is an owner's or admin's page, so nobody
                else is sent to its refusal. */}
            {isOrganizationAdmin ? (
              <Link className={quietLinkClass} data-testid="agent-trigger-automations"
                to={`/admin/automations?agent=${encodeURIComponent(agent.id)}`}>
                {t('triggers.seeAutomations')}
              </Link>
            ) : null}
            {/* Beside the list it is decided from; above, when nothing else is listed. */}
            {otherSources.length === 0 ? moveAction : null}
          </div>
        ) : null}
      </div>
      {actionError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{actionError}</p> : null}

      {managedSourceSection}

      {groups.length === 0 && !showManagedSources && otherSources.length === 0 ? (
        // A conversation lists only the triggers that answer in it.
        <EmptyState>{t(threadId ? 'triggers.emptyHere' : 'triggers.empty', { name: displayName })}</EmptyState>
      ) : (
        groups.map((group) => (
          <div className="grid gap-1" data-testid={`trigger-group-${group.key}`} key={group.key}>
            <SectionLabel>{t(`triggers.groups.${group.key}.title`)}</SectionLabel>
            <p className="text-xs text-[color:var(--tx3)]">{t(`triggers.groups.${group.key}.description`)}</p>
            {group.triggers.length > 0 || (group.key === 'event' && emailSources.length > 0) ? (
              <ul className="grid divide-y divide-[color:var(--sep)]" {...(readOnly ? {} : editorIntent)}>
                {group.key === 'event' ? emailSources.map(source => <ClientsEmailTriggerSourceRow
                  key={source.endpointId} source={source} />) : null}
                {group.triggers.map((trigger) => (
                  <AgentTriggerRow
                    actions={actions}
                    activity={findTriggerActivity(activity, trigger.id)}
                    agentName={displayName}
                    key={trigger.id}
                    marksPrivate={marksPrivate}
                    opensPage={opensPage}
                    trigger={trigger}
                    readOnly={readOnly}
                  />
                ))}
              </ul>
            ) : null}
            {group.key === 'time' && hasDone ? (
              <div className="mt-3 grid gap-0">
                {!dashboardId && done.query.isError ? (
                  <QueryState query={done.query} errorLabel={t('triggers.done.loadError')}
                    loadingLabel={emailText('emailReceived.loading')}>{() => null}</QueryState>
                ) : (
                  <AgentDoneSchedules loading={!dashboardId && done.query.isLoading}
                    marksPrivate={marksPrivate} openable={!readOnly || opensPage} rows={doneRows} />
                )}
                {!dashboardId && !doneList ? <DoneSchedulesPager list={done} /> : null}
              </div>
            ) : null}
          </div>
        ))
      )}

      <ConversationSourceList action={moveAction} sources={otherSources} />

      {editor ? <AgentScheduleEditor agent={agent} channelId={channelId} threadId={threadId}
        trigger={editor.trigger} email={editor.email}
        onClose={() => setEditor(null)} /> : null}
    </section>
  )
}

const AgentScheduleEditor = ({ agent, channelId, threadId, trigger, email, onClose }: {
  agent: AgentRecord
  channelId?: string
  threadId?: string
  trigger?: AgentTriggerRecord
  email?: boolean
  onClose: () => void
}) => {
  const registry = useTriggerRegistry()
  const { t: triggerText } = useTranslation('triggers')
  const { t: commonText } = useTranslation('common')
  const channels = useChannels()
  // Do not seed a draft from the registry's temporary empty channel list:
  // target reconciliation would erase this conversation before its read finishes.
  if (channels.isLoading || channels.isError) return <QueryState query={channels}
    errorLabel={triggerText('emailReceived.loadError')} loadingLabel={commonText('loading')}>{() => null}</QueryState>
  return <Suspense fallback={null}><TriggerEditorDialog
        agents={[agent, ...registry.agents.filter(candidate => candidate.id !== agent.id)]}
        channels={registry.channels}
        defaultTarget={{ agentId: agent.id, targetChannelId: channelId, targetThreadId: threadId, targetKind: 'agent',
          ...(email ? { prefill: { triggerType: 'event' as const, emailOnly: true } } : {}) }}
        draftId={email ? `agent:${agent.id}:email:${channelId}:${threadId}`
          : threadId ? `agent:${agent.id}:thread:${threadId}` : `agent:${agent.id}`}
        lockTarget
        onClose={onClose}
        onSaved={onClose}
        open
        {...(trigger ? { trigger } : {})}
        workflowInstallations={registry.workflowInstallations}
        workflowTemplates={registry.workflowTemplates}
      /></Suspense>
}
