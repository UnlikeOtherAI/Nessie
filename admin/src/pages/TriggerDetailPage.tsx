import { readRepositorySource, repositoryCallbackLabel, repositoryVerified } from '@nessie/schemas'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { useBack } from '../navigation/useBack'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { PageBody, PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { TriggerDeliveryTable } from '../components/features/triggers/TriggerDeliveryTable'
import { useTriggerDeliveries } from '../facades/triggers/hooks'

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import { TriggerDetail } from '../components/features/triggers/TriggerDetail'
import { TriggerEditorDialog } from '../components/features/triggers/TriggerEditorDialog'
import { useTriggerRegistry } from '../components/features/triggers/useTriggersPageState'
import { canRunTriggerNow, getTriggerHealthMessage, getTriggerTone, getTriggerTypeLabel, isArrivalWatch,
  isSentryTrigger, isSettledArrivalWatch, managedTriggerNameKey,
} from '../components/features/triggers/trigger-presentation'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction, PageHeaderButtonAction } from '../components/shared/ResponsivePageHeader'
import { Notice } from '../components/primitives/Notice'
import { Pill } from '../components/primitives/Pill'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { formErrorMessage } from '../facades/forms/form-errors'
import { claimError } from '../lib/claimed-errors'
import { deliveryStatusSentence, triggerStateSentence } from '../lib/status-sentences'
import { useDeleteTrigger, useFireTrigger, usePauseTrigger, useReauthorizeTrigger,
  useResumeTrigger, useTrigger } from '../facades/triggers/hooks'

/**
 * One trigger: what it is, what it has delivered, and everything a person can
 * do to it.
 *
 * Reached by opening a row in the Triggers table. The controls live in the
 * screen's one header rather than in a second action row inside the body —
 * "Run now" is the primary, and Delete sits in the overflow so it cannot be
 * hit on the way to it.
 *
 * An owner reads it from the Triggers list. Anyone else reads the one trigger
 * by id, which the server answers only to a ticket trigger's author — so the
 * person who set it up reaches its Machine access section, the one thing on
 * the page they can act on — and the page is read-only for them: no header
 * controls and no editor.
 */
export function useTriggerDetail(triggerId: string | undefined) {
  const { t } = useTranslation('triggers')
  const { t: agentText } = useTranslation('agents')
  const { t: shell } = useTranslation('shell')
  const navigate = useOpenRoute()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const history = useTriggerDeliveries(triggerId)
  const triggerQuery = useTrigger(triggerId)
  const trigger = triggerQuery.data?.id === triggerId ? triggerQuery.data : undefined
  const manualStart = trigger?.privateManualStart === true
  const { agents, channels, registry, workflowInstallations, workflowTemplates } =
    useTriggerRegistry()

  const pauseTrigger = usePauseTrigger()
  const resumeTrigger = useResumeTrigger()
  const reauthorizeTrigger = useReauthorizeTrigger()
  const fireTrigger = useFireTrigger()
  const deleteTrigger = useDeleteTrigger()
  const [editorOpen, setEditorOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [needsTakeOver, setNeedsTakeOver] = useState(false)

  const canOpenList = useSectionFeatures().enabled('admin')
  const backToChannels = useBack('/channels')
  const backToList = canOpenList ? () => void navigate('/admin/automations') : backToChannels
  const backLabel = canOpenList ? t('detail.backToAutomations') : shell('navigation.channels')

  if (!trigger) return { t, triggerQuery, trigger, isOrganizationAdmin, backLabel, backToList } as const

  const feedbackOnly = trigger.repositoryFeedbackOnly === true
  const readOnly = !isOrganizationAdmin || manualStart || feedbackOnly
    || Boolean(trigger.config?.managedMailSource) || Boolean(trigger.retiredAt)
  const canTakeOver = !readOnly && Boolean(trigger.agentId)
    && trigger.visibility === 'team' && trigger.status === 'needs_reauthorization'
  const managedName = managedTriggerNameKey(trigger)
  const typeLabel = trigger.type === 'manual' ? t('typeLabels.manual') : getTriggerTypeLabel(trigger)
  const title = feedbackOnly ? t('repository.name') : manualStart ? t('detail.privateManualStart')
    : managedName ? t(managedName) : trigger.name ?? (trigger.type === 'manual' ? typeLabel : trigger.type)
  const status = manualStart ? deliveryStatusSentence('delivered') : triggerStateSentence(trigger)

  // Only while the schedule is actually stopped: a stale reason left over from
  // a repaired failure would otherwise keep claiming it is broken.
  const healthMessage =
    trigger.status === 'needs_reauthorization' || trigger.status === 'error' || trigger.scheduledFailures?.lastError
      ? getTriggerHealthMessage(trigger)
      : null
  const startAction = () => {
    if (fireTrigger.isSuccess) fireTrigger.reset()
    setActionError(null)
    setNeedsTakeOver(false)
  }
  const reportFailure = (fallback: string) => (error: unknown) => {
    claimError(error)
    setActionError(formErrorMessage(error, fallback))
  }
  // Team authorisation can be transferred to an admin in the same team.
  const reauthorize = (takeOver = false) => {
    startAction()
    reauthorizeTrigger.mutate(
      { triggerId: trigger.id, ...(takeOver ? { takeOver: true } : {}) },
      {
        onError: (error) => {
          claimError(error)
          if (error instanceof ApiClientError) {
            if (error.code === 'TRIGGER_TEAM_CHANGED') {
              setActionError(t('detail.takeOverTeam'))
              return
            }
            if (!takeOver && error.code === 'TRIGGER_REAUTHORIZE_FORBIDDEN' && canTakeOver) {
              setNeedsTakeOver(true)
              setActionError(t(isSentryTrigger(trigger) ? 'detail.takeOverSentry' : 'detail.takeOverOwner'))
              return
            }
          }
          setActionError(formErrorMessage(error, t('detail.reauthorizeFailed')))
        },
      },
    )
  }

  const fire = () => {
    startAction()
    fireTrigger.mutate(
      {
        triggerId: trigger.id,
        prompt: `Run trigger ${trigger.name ?? trigger.type}.`,
        payload: { triggerId: trigger.id, triggerType: trigger.type },
      },
      { onError: reportFailure(t('detail.fireFailed')) },
    )
  }

  const remove = () => {
    startAction()
    deleteTrigger.mutate(trigger.id, {
      onSuccess: () => backToList(),
      onError: (error) => {
        claimError(error)
        setConfirmDeleteOpen(false)
        setActionError(error instanceof ApiClientError && error.code === 'TRIGGER_DELETE_BLOCKED'
          ? t('detail.deleteBlocked')
          : formErrorMessage(error, t('detail.deleteFailed')))
      },
    })
  }

  const pause = () => {
    startAction()
    pauseTrigger.mutate(trigger.id, { onError: reportFailure(agentText('triggers.pauseFailed')) })
  }

  const resume = () => {
    startAction()
    resumeTrigger.mutate(trigger.id, { onError: reportFailure(t('detail.resumeFailed')) })
  }

  const source = readRepositorySource(trigger.config)
  const actions: PageHeaderButtonAction[] = readOnly ? [] : [
    {
      icon: 'trash',
      id: 'delete-trigger',
      label: deleteTrigger.isPending ? t('detail.deleting') : t('detail.delete'),
      onSelect: () => setConfirmDeleteOpen(true),
      priority: 10,
    },
    // A watch is changed by asking the assistant; the editor has no form for it.
    ...(source || isArrivalWatch(trigger) ? [] : [{
      id: 'edit-trigger',
      label: t('detail.edit'),
      onSelect: () => setEditorOpen(true),
      priority: 40,
    }] satisfies PageHeaderAction[]),
    // A done one-off has nothing to pause or resume: Edit gives it a new time.
    // Nor has a watch that has arrived or ended.
    ...(trigger.done || isSettledArrivalWatch(trigger) || source && !repositoryVerified(source) ? []
      : trigger.status === 'paused' || trigger.status === 'error'
      ? [{
        id: 'resume-trigger',
        label: t('detail.resume'),
        onSelect: resume,
        priority: 60,
      } satisfies PageHeaderAction]
      : trigger.status === 'active'
        ? [{
        id: 'pause-trigger',
        label: t('detail.pause'),
        onSelect: pause,
        priority: 60,
        } satisfies PageHeaderAction]
        : []),
    ...(trigger.status === 'needs_reauthorization'
      ? [{
        id: 'reauthorize-trigger',
        label: reauthorizeTrigger.isPending
          ? t('detail.reauthorizing') : t('detail.reauthorize'),
        onSelect: () => reauthorize(),
        priority: 80,
      } satisfies PageHeaderAction]
      : []),
    ...(canRunTriggerNow(trigger) ? [{
      id: 'fire-trigger',
      label: fireTrigger.isPending ? t('detail.firing') : t('detail.runNow'),
      onSelect: fire,
      primary: true,
      priority: 100,
    } satisfies PageHeaderAction] : []),
  ]

  const busy = pauseTrigger.isPending || resumeTrigger.isPending || reauthorizeTrigger.isPending
    || fireTrigger.isPending || deleteTrigger.isPending
  return { t, trigger, triggerQuery, isOrganizationAdmin, backLabel, backToList, title, busy,
    actions: busy ? actions.map(action => ({ ...action, disabled: true })) : actions,
    feedbackOnly, manualStart,
    status, typeLabel, healthMessage, needsTakeOver, canTakeOver, reauthorize, fireTrigger,
    actionError, readOnly, registry, history, agents, channels, setEditorOpen, editorOpen, workflowInstallations,
    workflowTemplates, source, setConfirmDeleteOpen, confirmDeleteOpen, remove, deleteTrigger } as const
}

export const TriggerDetailPage = () => {
  const { triggerId } = useParams<{ triggerId?: string }>()
  // Pending requests and their results belong only to the trigger that started them.
  return <TriggerScreen key={triggerId} triggerId={triggerId} />
}

const TriggerScreen = ({ triggerId }: { triggerId: string | undefined }) => {
  const state = useTriggerDetail(triggerId)
  if (!state.trigger) {
    const { t, triggerQuery, isOrganizationAdmin, backLabel, backToList } = state
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader backLabel={backLabel} onBack={backToList} title={t('detail.trigger')} />
        <QueryState loadingVariant="detail"
          className="p-6"
          emptyLabel={t('detail.notFound')}
          errorLabel={isOrganizationAdmin
            ? t('detail.loadFailed')
            : t('detail.accessDenied')}
          isEmpty
          loadingLabel={t('detail.loading')}
          query={triggerQuery}
        >
          {() => null}
        </QueryState>
      </div>
    )
  }

  const { t, trigger, isOrganizationAdmin, backLabel, backToList, actions, title, feedbackOnly, manualStart,
    status, typeLabel, healthMessage, needsTakeOver, canTakeOver, reauthorize, fireTrigger,
    actionError, readOnly, registry, history, agents, channels, setEditorOpen, editorOpen, workflowInstallations,
    workflowTemplates, source, setConfirmDeleteOpen, confirmDeleteOpen, remove, deleteTrigger } = state
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel={backLabel}
        onBack={backToList}
        title={title}
      />

      <PageBody>
        <div className="grid gap-4">
          {feedbackOnly ? null : <div className="flex flex-wrap items-center gap-2">
            <Pill height="control" tone={manualStart ? status.tone : getTriggerTone(trigger)} uppercase={false}>
              {trigger.retiredAt ? t('detail.ticketTriggerRemoved') : status.label}
            </Pill>
            <p className="text-sm text-[color:var(--tx3)]">
              {manualStart ? t('detail.privateManualStartDescription') : typeLabel}
            </p>
          </div>}
          {!isOrganizationAdmin && !manualStart && !feedbackOnly ? (
            <p className="max-w-3xl text-sm text-[color:var(--tx3)]" data-testid="trigger-read-only">
              {t('detail.readOnly')}
            </p>
          ) : null}
          {trigger.scheduledFailures ? <p className="text-sm text-[color:var(--tx2)]">
            {t('circuit.count', { count: trigger.scheduledFailures.count })}
          </p> : null}
          {healthMessage ? (
            <div
              className="max-w-3xl rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5"
              role="status"
            >
              <div className="text-sm font-medium text-[color:var(--danger-text)]">
                {trigger.scheduledFailures?.paused ? t('circuit.paused') : status.label}
              </div>
              <p className="mt-1 text-sm text-[color:var(--tx2)]">{healthMessage}</p>
              {trigger.scheduledFailures?.paused ? <p className="mt-1 text-sm">{t('circuit.resumeHelp')}</p> : null}
              {needsTakeOver && canTakeOver ? (
                <button
                  className="admin-button admin-button-secondary mt-2"
                  disabled={state.busy}
                  onClick={() => reauthorize(true)}
                  type="button"
                >
                  {t('detail.takeOver')}
                </button>
              ) : null}
            </div>
          ) : null}

          {fireTrigger.isSuccess && !fireTrigger.isPending ? (
            <Notice className="max-w-3xl" radius="lg" role="status" size="sm" tone="success">
              {t('detail.fired')}
            </Notice>
          ) : null}
          {actionError ? (
            <Notice className="max-w-3xl" radius="lg" role="alert" size="sm" tone="danger">
              {actionError}
            </Notice>
          ) : null}
          {feedbackOnly ? null : <TriggerDetail canManage={!readOnly} registry={registry} trigger={trigger} />}
          <TriggerDeliveryTable history={history} />
        </div>
      </PageBody>
      <PageFooter><PaginationFooter {...history} /></PageFooter>

      {!readOnly ? (
        <>
          {editorOpen ? <TriggerEditorDialog
            agents={agents}
            channels={channels}
            onClose={() => setEditorOpen(false)}
            onSaved={() => {
              setEditorOpen(false)
            }}
            open
            trigger={trigger}
            workflowInstallations={workflowInstallations}
            workflowTemplates={workflowTemplates}
          /> : null}

          <ConfirmDialog
            body={source ? <span className="break-all">{t('repository.delete', {
              repository: source.host + '/' + source.repository, hook: repositoryCallbackLabel(source, trigger.id),
            })}</span> : trigger.type === 'ticket_changed' ? t('detail.deleteTicketWarning') : t('detail.deleteWarning')}
            confirmLabel={t('detail.delete')}
            destructive
            onCancel={() => setConfirmDeleteOpen(false)}
            onConfirm={remove}
            open={confirmDeleteOpen}
            pending={deleteTrigger.isPending}
            title={t('detail.deleteTitle')}
          />
        </>
      ) : null}
    </div>
  )
}
