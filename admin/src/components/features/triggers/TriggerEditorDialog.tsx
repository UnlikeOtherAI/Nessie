import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTriggerMachineAccess } from '../../../facades/standing-policies/hooks'
import {
  useCreateAgentTrigger,
  useCreateWorkflowInstallationTrigger,
  useUpdateTrigger,
  type SavedAgentTrigger,
} from '../../../facades/triggers/hooks'
import type {
  AgentRecord,
  AgentTriggerRecord,
  ChannelRecord,
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import { getBaseUrl } from '../../../lib/api-client'
import {
  buildSubmitPayload,
  fieldLabelClass,
  getDefaultCreateState,
  getEditState,
  getFormTriggerTypeLabel,
  pinTriggerTarget,
  triggerTargetChannels,
  type DefaultTarget,
  type TriggerFormState,
  type TriggerTargetPin,
} from './trigger-config'
import { DocumentTriggerFields } from './DocumentTriggerFields'
import { agentsForTriggerType } from './trigger-holders'
import { groupDocumentRefusals } from './document-trigger-form'
import { EventTriggerFields } from './EventTriggerFields'
import { chosenInternalEvent, groupInternalEventRefusals, internalEventChannelRule } from './internal-event-form'
import { internalEventSubject } from './internal-event-presentation'
import { IntervalTriggerFields } from './IntervalTriggerFields'
import { TicketTriggerFields } from './TicketTriggerFields'
import { groupTicketRefusals } from './ticket-trigger-form'
import { machineAccessEditWarning, ticketEditPausesMachineAccess } from './ticket-trigger-machine-access-edit'
import type { TriggerFieldErrors } from './trigger-refusals'
import { ScheduledTriggerFields } from './ScheduledTriggerFields'
import { TriggerMetaFields } from './TriggerMetaFields'
import { WebhookTriggerFields } from './WebhookTriggerFields'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { Dialog } from '../../shared/Dialog'

type TriggerEditorDialogProps = {
  agents: AgentRecord[]
  channels: ChannelRecord[]
  defaultTarget?: DefaultTarget
  /**
   * Whose unsent draft a create keeps. A doorway that prefills the editor (the
   * board's column menu, the Finder's "Tell an agent when this changes…")
   * names its own, so the Schedules and triggers page's half-written create never replaces
   * the column or document it was opened for.
   */
  draftId?: string
  /**
   * Opened from the very agent or workflow the trigger wakes — an agent's own
   * Triggers panel, a workflow's page — so a create keeps `defaultTarget`'s:
   * no chooser for it, a draft cannot point it elsewhere, and the description
   * names it instead. An edit does not restate it either.
   */
  lockTarget?: boolean
  onClose: () => void
  /** An edit's answer also says what it did to a ticket trigger's machine access. */
  onSaved: (trigger: SavedAgentTrigger) => void
  open: boolean
  trigger?: AgentTriggerRecord
  workflowInstallations: WorkflowInstallationRecord[]
  workflowTemplates: WorkflowTemplateRecord[]
}

export const TriggerEditorDialog = ({
  agents,
  channels,
  defaultTarget,
  draftId,
  lockTarget = false,
  onClose,
  onSaved,
  open,
  trigger,
  workflowInstallations,
  workflowTemplates,
}: TriggerEditorDialogProps) => {
  const { t } = useTranslation('triggers')
  const nameInputRef = useRef<HTMLInputElement>(null)
  const createAgentTrigger = useCreateAgentTrigger()
  const createWorkflowTrigger = useCreateWorkflowInstallationTrigger()
  const updateTrigger = useUpdateTrigger()
  const [formError, setFormError] = useState<string | null>(null)
  // A ticket or document trigger's server refusals, on the field each names.
  const [fieldErrors, setFieldErrors] = useState<TriggerFieldErrors>({})

  // The trigger as stored (or the create defaults) — the draft's baseline, so a
  // dialog opened and dismissed untouched leaves nothing behind.
  const baseline = useMemo<TriggerFormState>(
    () =>
      trigger
        ? getEditState(trigger, channels)
        : getDefaultCreateState(agents, channels, workflowInstallations, defaultTarget),
    [agents, channels, defaultTarget, trigger, workflowInstallations],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): a half-configured schedule survives
  // a dismissal, keyed by the trigger being edited. Local only — a debounced
  // PUT would re-arm a live schedule on every keystroke, so Save stays the act
  // that changes when something fires.
  const triggerDraft = useDraft<TriggerFormState>(
    open ? draftKey('trigger', trigger?.id ?? draftId ?? 'new') : null,
    { initial: baseline },
  )
  const setForm = triggerDraft.setDraft

  const mode = trigger ? 'edit' : 'create'

  // Who a create wakes when the person has nothing to choose: the doorway's
  // own agent or workflow, or the only kind of target on offer. Applied over
  // the draft on every render rather than written into it.
  const targetPin = useMemo<TriggerTargetPin | undefined>(() => {
    if (trigger) return undefined
    if (lockTarget && defaultTarget) return defaultTarget
    if (workflowInstallations.length === 0) return { targetKind: 'agent' }
    if (agents.length === 0) return { targetKind: 'workflow' }
    return undefined
  }, [agents.length, defaultTarget, lockTarget, trigger, workflowInstallations.length])
  const form = useMemo(() => pinTriggerTarget(triggerDraft.draft, targetPin), [targetPin, triggerDraft.draft])
  const targetLocked = lockTarget && defaultTarget !== undefined

  const templatesById = useMemo(
    () => new Map(workflowTemplates.map((template) => [template.id, template])),
    [workflowTemplates],
  )

  const selectedAgent = useMemo(
    () => agents.find((candidate) => candidate.id === form.agentId),
    [agents, form.agentId],
  )
  // The agents this type may wake: the chooser's options and the fallback's.
  const eligibleAgents = useMemo(
    () => agentsForTriggerType(agents, form.triggerType),
    [agents, form.triggerType],
  )

  const isTicketTrigger = form.triggerType === 'ticket_changed'
  const isDocumentTrigger = form.triggerType === 'document_changed'
  // The catalogue is an ordinary agent's (`EventTriggerFields`); where its
  // chosen event opens threads decides the channel field.
  const catalogueOffered = form.triggerType === 'event' && form.targetKind === 'agent'
    && selectedAgent?.agentKind !== 'personal_assistant'
  const catalogueEvent = catalogueOffered ? chosenInternalEvent(form.internalEvent) : null
  const eventChannel = catalogueOffered ? internalEventChannelRule(form.internalEvent) : null
  // Editing a ticket trigger whose machine access is live: a change to what it
  // pinned pauses that access, so the editor says so before Save, not after.
  const ticketEdit = mode === 'edit' && trigger?.type === 'ticket_changed' ? trigger : undefined
  const machineAccess = useTriggerMachineAccess(ticketEdit?.id, open && Boolean(ticketEdit))
  const accessAuthor = machineAccess.data?.author?.name ?? t('machineAccess.ownerFallback')
  const pausesMachineAccess = ticketEdit !== undefined && machineAccess.data?.state === 'live'
    && ticketEditPausesMachineAccess(ticketEdit, form)
  const worksInProject = isTicketTrigger || isDocumentTrigger || eventChannel === 'public_project_channel'
  const agentChannels = useMemo(
    () => triggerTargetChannels(channels, selectedAgent, form.triggerType, {
      projectWork: eventChannel === 'public_project_channel',
    }),
    [channels, eventChannel, form.triggerType, selectedAgent],
  )
  const targetChannel = channels.find((candidate) => candidate.id === form.targetChannelId)

  const selectedWorkflowInstallation = useMemo(
    () =>
      workflowInstallations.find(
        (candidate) => candidate.id === form.workflowInstallationId,
      ),
    [form.workflowInstallationId, workflowInstallations],
  )

  const isSubmitting =
    createAgentTrigger.isPending ||
    createWorkflowTrigger.isPending ||
    updateTrigger.isPending

  // The draft hook seeds the form (from its stored row, else the baseline)
  // whenever the key changes; opening only has to clear the last error.
  useEffect(() => {
    if (!open) return
    setFormError(null)
    setFieldErrors({})
  }, [open, trigger])

  useEffect(() => {
    if (form.targetKind !== 'agent') {
      return
    }

    // A locked agent is never swapped for another, even one the list lacks.
    if (!selectedAgent && eligibleAgents.length > 0 && !targetPin?.agentId) {
      const fallbackAgent =
        eligibleAgents.find((candidate) => candidate.channelIds.length > 0) ?? eligibleAgents[0]
      setForm((current) => ({
        ...current,
        agentId: fallbackAgent?.id ?? current.agentId,
      }))
      return
    }

    if (agentChannels.length === 0) {
      if (form.targetChannelId) {
        setForm((current) => ({ ...current, targetChannelId: '' }))
      }
      return
    }

    if (!agentChannels.some((candidate) => candidate.id === form.targetChannelId)) {
      setForm((current) => ({
        ...current,
        targetChannelId: agentChannels[0]?.id ?? '',
      }))
    }
  }, [
    agentChannels,
    eligibleAgents,
    form.targetChannelId,
    form.targetKind,
    selectedAgent,
    setForm,
    targetPin?.agentId,
  ])

  useEffect(() => {
    if (
      form.targetKind !== 'workflow' ||
      selectedWorkflowInstallation ||
      workflowInstallations.length === 0 ||
      targetPin?.workflowInstallationId
    ) {
      return
    }

    setForm((current) => ({
      ...current,
      workflowInstallationId: workflowInstallations[0]?.id ?? '',
    }))
  }, [form.targetKind, selectedWorkflowInstallation, setForm, targetPin?.workflowInstallationId, workflowInstallations])

  // Dismissing is not discarding: the draft stays under this trigger's key.
  const handleClose = () => {
    setFormError(null)
    setFieldErrors({})
    onClose()
  }

  const closeSaved = () => {
    triggerDraft.clear()
    setFormError(null)
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    setFieldErrors({})

    // A workflow's or the Personal Assistant's event trigger is always an open one.
    const result = buildSubmitPayload(catalogueOffered ? form : { ...form, internalEvent: undefined }, mode, trigger)
    if ('error' in result) {
      if (result.field) setFieldErrors({ [result.field]: result.error })
      else setFormError(result.error)
      return
    }
    const payload = result.payload

    try {
      if (mode === 'edit' && trigger) {
        const updated = await updateTrigger.mutateAsync({
          triggerId: trigger.id,
          name: payload.name,
          description: payload.description ?? null,
          enabled: payload.enabled,
          config: payload.config,
          nextRunAt: payload.nextRunAt ?? undefined,
          ...(trigger.agentId && form.targetChannelId && eventChannel !== 'event_owned'
            ? { targetChannelId: form.targetChannelId }
            : {}),
        })
        onSaved(updated)
        closeSaved()
        return
      }

      if (form.targetKind === 'agent') {
        if (!form.agentId) {
          setFormError(t('errors.chooseAgent'))
          return
        }
        // An event that opens its threads in a channel of its own is posted without one.
        const ownChannel = eventChannel === 'event_owned'
        if (!form.targetChannelId && !ownChannel) {
          setFormError(t('errors.chooseChannel'))
          return
        }

        const created = await createAgentTrigger.mutateAsync({
          agentId: form.agentId,
          type: form.triggerType,
          name: payload.name,
          description: payload.description,
          enabled: payload.enabled,
          config: payload.config,
          nextRunAt: payload.nextRunAt,
          ...(ownChannel ? {} : { targetChannelId: form.targetChannelId }),
        })
        onSaved(created)
        closeSaved()
        return
      }

      if (!form.workflowInstallationId) {
        setFormError(t('errors.chooseWorkflow'))
        return
      }

      const created = await createWorkflowTrigger.mutateAsync({
        installationId: form.workflowInstallationId,
        type: form.triggerType,
        name: payload.name,
        description: payload.description,
        enabled: payload.enabled,
        config: payload.config,
        nextRunAt: payload.nextRunAt,
      })
      onSaved(created)
      closeSaved()
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'TRIGGER_CONFIG_REFUSED') {
        // Field by field, where the person has to change it.
        const refused = isDocumentTrigger
          ? groupDocumentRefusals(error.details)
          : catalogueEvent
            ? groupInternalEventRefusals(error.details, catalogueEvent.name)
            : groupTicketRefusals(error.details)
        setFieldErrors(refused.fields)
        setFormError(refused.rest.length > 0 ? refused.rest.join(' ') : t('errors.fixMarkedFields'))
        return
      }
      setFormError(formErrorMessage(error, t('errors.saveFailed')))
    }
  }

  const currentTriggerLabel = getFormTriggerTypeLabel({
    type: form.triggerType,
    scheduleMode: form.scheduleMode,
  })
  // A doorway that opened the editor on one type (a board column's menu, the Finder's) keeps it.
  const typeLocked = mode === 'create' && defaultTarget?.targetKind === 'agent' && Boolean(defaultTarget.prefill)
  // Said once, in the description, where no field names it.
  const lockedTargetName = !targetLocked
    ? undefined
    : form.targetKind === 'agent'
      ? selectedAgent?.name
      : templatesById.get(selectedWorkflowInstallation?.workflowTemplateId ?? '')?.name
  const webhookBaseUrl = getBaseUrl() || window.location.origin.replace(/\/$/, '')
  const webhookUrl = `${webhookBaseUrl}/api/v1/workflows/triggers/webhook`

  return (
    // `size="lg"` (640px) rather than a new size token for this dialog's
    // original 680px panel — close enough, per the kit. The scrolling form
    // sizes with `dvh`, the dynamic viewport a soft keyboard shrinks
    // (docs/navigation/overview.md §12).
    <Dialog
      description={
        mode === 'edit'
          ? t('editor.editDescription', { type: currentTriggerLabel })
          : lockedTargetName
            ? t('editor.createDescriptionFor', { name: lockedTargetName })
            : t('editor.createDescription')
      }
      dismissDisabled={isSubmitting}
      initialFocusRef={nameInputRef}
      onClose={handleClose}
      open={open}
      size="lg"
      title={mode === 'edit' ? t('editor.editTitle') : t('editor.createTitle')}
    >
      <form className="grid max-h-[80dvh] gap-4 overflow-y-auto pr-1" onSubmit={handleSubmit}>
          <TriggerMetaFields
            agentChannels={agentChannels}
            {...(worksInProject
              ? {
                  channelEmptyLabel: t('meta.addAgentToPublicChannel'),
                  channelError: fieldErrors.targetChannelId,
                  channelHint: catalogueEvent
                    ? t('meta.internalEventChannelHint', { subject: internalEventSubject(catalogueEvent) })
                    : isDocumentTrigger ? t('meta.documentChannelHint') : t('meta.ticketChannelHint'),
                }
              : {})}
            hideChannel={eventChannel === 'event_owned'}
            agents={eligibleAgents}
            currentTriggerLabel={currentTriggerLabel}
            form={form}
            mode={mode}
            nameInputRef={nameInputRef}
            selectedAgent={selectedAgent}
            selectedWorkflowInstallation={selectedWorkflowInstallation}
            setForm={setForm}
            showTargetKind={mode === 'create' && !targetPin}
            targetLocked={targetLocked}
            typeLocked={typeLocked}
            templatesById={templatesById}
            trigger={trigger}
            workflowInstallations={workflowInstallations}
          />

          {form.triggerType === 'scheduled' ? (
            <ScheduledTriggerFields
              form={form}
              isEditMode={mode === 'edit'}
              setForm={setForm}
            />
          ) : null}

          {form.triggerType === 'interval' ? (
            <IntervalTriggerFields form={form} setForm={setForm} />
          ) : null}

          {form.triggerType === 'webhook' ? (
            <WebhookTriggerFields mode={mode} trigger={trigger} webhookUrl={webhookUrl} />
          ) : null}

          {form.triggerType === 'event' ? (
            <EventTriggerFields
              agentId={form.agentId}
              catalogue={catalogueOffered}
              errors={fieldErrors}
              eventLocked={mode === 'edit'}
              form={form}
              setForm={setForm}
            />
          ) : null}

          {isTicketTrigger ? (
            <TicketTriggerFields
              errors={fieldErrors}
              form={form}
              projectId={targetChannel?.projectId ?? null}
              setForm={setForm}
            />
          ) : null}

          {isDocumentTrigger ? (
            <DocumentTriggerFields
              errors={fieldErrors}
              form={form}
              projectId={targetChannel?.projectId ?? null}
              setForm={setForm}
            />
          ) : null}

          <div className="grid gap-1.5">
            <label className={fieldLabelClass} htmlFor="trigger-description">
              {t('editor.description')} <span className="normal-case tracking-normal opacity-70">{t('editor.optional')}</span>
            </label>
            <textarea
              className="admin-input min-h-20"
              id="trigger-description"
              onChange={(nextEvent) =>
                setForm((current) => ({
                  ...current,
                  description: nextEvent.target.value,
                }))
              }
              placeholder={t('editor.notesPlaceholder')}
              value={form.description}
            />
          </div>

          {formError ? (
            <Notice padding="lg" radius="xl" tone="danger">{formError}</Notice>
          ) : null}

          {pausesMachineAccess ? (
            <Notice data-testid="machine-access-edit-warning" padding="lg" radius="xl" tone="warning">
              {machineAccessEditWarning(accessAuthor)}
            </Notice>
          ) : null}

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
              <Switch
                checked={form.enabled}
                label={form.enabled ? t('editor.disableTrigger') : t('editor.enableTrigger')}
                onChange={(next) =>
                  setForm((current) => ({ ...current, enabled: next }))
                }
              />
              {t('editor.enabled')}
            </label>
            <div className="flex gap-2">
              <button
                className="admin-button admin-button-secondary"
                disabled={isSubmitting}
                onClick={handleClose}
                type="button"
              >
                {t('editor.cancel')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={isSubmitting}
                type="submit"
              >
                {isSubmitting
                  ? mode === 'edit'
                    ? t('editor.saving')
                    : t('editor.creating')
                  : mode === 'edit'
                    ? t('editor.saveChanges')
                    : t('editor.createTrigger')}
              </button>
            </div>
          </div>
      </form>
    </Dialog>
  )
}
