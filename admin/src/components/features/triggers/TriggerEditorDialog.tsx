import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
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
  getDefaultCreateState,
  getEditState,
  getFormTriggerTypeLabel,
  pinTriggerTarget,
  triggerTargetChannels,
  type BuildSubmitResult,
  type DefaultTarget,
  type TriggerFormState,
  type TriggerTargetPin,
} from './trigger-config'
import { DocumentTriggerFields } from './DocumentTriggerFields'
import { agentsForTriggerType } from './trigger-holders'
import { groupDocumentRefusals } from './document-trigger-form'
import { emailTriggerSetupErrorKeys, useEmailTriggerSave } from './useEmailTriggerSave'
import { EventTriggerFields } from './EventTriggerFields'
import { chosenInternalEvent, groupInternalEventRefusals, internalEventChannelRule } from './internal-event-form'
import { internalEventSubject } from './internal-event-presentation'
import { IntervalTriggerFields } from './IntervalTriggerFields'
import { TicketTriggerFields } from './TicketTriggerFields'
import { groupTicketRefusals } from './ticket-trigger-form'
import { groupTriggerRefusals, type TriggerFieldErrors } from './trigger-refusals'
import { ScheduledTriggerFields } from './ScheduledTriggerFields'
import { useTriggerTargetSelection } from './useTriggerTargetSelection'
import { TriggerSaveHeld, useTriggerEditAutosave } from './useTriggerEditAutosave'
import { TriggerMetaFields } from './TriggerMetaFields'
import { WebhookTriggerFields } from './WebhookTriggerFields'
import { isPrivateWebhookConversion, triggerVisibilityIsChosen } from './trigger-visibility'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { TriggerEditorFooter } from './TriggerEditorFooter'
import { Dialog } from '../../shared/Dialog'
import { agentDisplayName } from '../../../facades/agents/agent-display-name'

type TriggerEditorDialogProps = {
  agents: AgentRecord[]
  channels: ChannelRecord[]
  defaultTarget?: DefaultTarget
  /**
   * Whose unsent draft a create keeps. A doorway that prefills the editor (the
   * board's column menu, the Finder's "Tell an agent when this changes…")
   * names its own, so the Schedules and triggers page's half-written create never replaces
   * the document it was opened for.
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
  const { t: agentText } = useTranslation('agents')
  const nameInputRef = useRef<HTMLInputElement>(null)
  const lastSaved = useRef<AgentTriggerRecord | undefined>(undefined)
  const [webhookReconnect, setWebhookReconnect] = useState<'signed' | 'bearer' | null>(null)
  const [replacementSecret, setReplacementSecret] = useState('')
  const [signingSecretRejected, setSigningSecretRejected] = useState(false)
  const [savedEdit, setSavedEdit] = useState<AgentTriggerRecord>()
  const createAgentTrigger = useCreateAgentTrigger()
  const createWorkflowTrigger = useCreateWorkflowInstallationTrigger()
  const updateTrigger = useUpdateTrigger()
  const [formError, setFormError] = useState<string | null>(null)
  const [webhookSigningSecret, setWebhookSigningSecret] = useState('')
  const [joinChannelId, setJoinChannelId] = useState<string | null>(null)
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
  const privateTicket = isTicketTrigger && selectedAgent?.visibility === 'private'
  const isDocumentTrigger = form.triggerType === 'document_changed'
  // The catalogue is an ordinary agent's (`EventTriggerFields`); where its
  // chosen event opens threads decides the channel field.
  const catalogueOffered = form.triggerType === 'event' && form.targetKind === 'agent'
    && selectedAgent?.agentKind !== 'personal_assistant'
  const isEmail = form.triggerType === 'event' && form.targetKind === 'agent' && Boolean(form.email)
  const catalogueEvent = catalogueOffered && !isEmail ? chosenInternalEvent(form.internalEvent) : null
  const eventChannel = catalogueOffered && !isEmail ? internalEventChannelRule(form.internalEvent) : null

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

  const emailSave = useEmailTriggerSave({ onSaved, form, enabled: isEmail && mode === 'create',
    personalAssistant: selectedAgent?.agentKind === 'personal_assistant', closeSaved: () => {
    triggerDraft.clear(); setFormError(null); onClose()
  }, setError: setFormError, onJoinRequired: setJoinChannelId })
  const isSubmitting =
    createAgentTrigger.isPending ||
    createWorkflowTrigger.isPending ||
    updateTrigger.isPending || emailSave.isPending
  const savedRecord = (recent: AgentTriggerRecord | undefined) => trigger && recent?.id === trigger.id
    && recent.updatedAt >= trigger.updatedAt ? recent : trigger
  const savedTrigger = savedRecord(savedEdit)
  const signedConversion = savedTrigger?.hasWebhookSigningSecret === true
    && triggerVisibilityIsChosen(form, selectedAgent, savedTrigger)
    && isPrivateWebhookConversion(savedTrigger, form.visibility)
  const replacementValid = replacementSecret.trim().length >= 16 && replacementSecret.trim().length <= 2048

  // The draft hook seeds the form (from its stored row, else the baseline)
  // whenever the key changes; opening only has to clear the last error.
  useEffect(() => {
    setWebhookSigningSecret('')
    if (!open) return
    setFormError(null)
    setJoinChannelId(null)
    setFieldErrors({})
  }, [open, trigger])

  useEffect(() => {
    setReplacementSecret('')
    setSigningSecretRejected(false)
    setWebhookReconnect(null)
  }, [open, trigger?.id])

  useTriggerTargetSelection({ agentChannels, eligibleAgents, form, selectedAgent, selectedWorkflowInstallation,
    setForm, targetPin, workflowInstallations })

  // Existing email edits preserve their saved source and filter.
  const payloadFor = (current: TriggerFormState, saved: AgentTriggerRecord | undefined = trigger) =>
    buildSubmitPayload(catalogueOffered && !isEmail ? current : { ...current, internalEvent: undefined }, mode, saved,
    mode === 'create' ? webhookSigningSecret : undefined, selectedAgent)

  const showInvalid = (result: Extract<BuildSubmitResult, { error: string }>) => {
    if (result.field) setFieldErrors({ [result.field]: result.error })
    else setFormError(result.error)
  }

  const showRefusal = (error: unknown, current: TriggerFormState) => {
    if (error instanceof ApiClientError && error.code === 'BOARD_RESEARCH_AUTHORITY_REFUSED') {
      const detail = error.details && typeof error.details === 'object'
        ? error.details as Record<string, unknown> : {}
      const key = detail.reason === 'unavailable' ? 'ticket.research.authorityUnavailable'
        : detail.reason === 'missing' ? 'ticket.research.authorityMissing' : 'ticket.research.authorityRefused'
      setFieldErrors({ boardResearch: t(key) })
      setFormError(t('errors.fixMarkedFields'))
      return
    }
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
    const emailErrorKey = isEmail && error instanceof ApiClientError && error.code
      ? emailTriggerSetupErrorKeys[error.code] : undefined
    if (isEmail && error instanceof ApiClientError && error.code === 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED') {
      setJoinChannelId(current.targetChannelId || trigger?.targetChannelId || null)
    }
    setFormError(emailErrorKey ? t(emailErrorKey) : formErrorMessage(error, t('errors.saveFailed')))
  }

  // One committed change of a saved trigger: the whole trigger as it stands.
  const saveEdit = async (current: TriggerFormState, signingSecret: string | undefined) => {
    const saved = savedRecord(lastSaved.current)
    if (!saved) return
    const convertingWebhook = triggerVisibilityIsChosen(current, selectedAgent, saved)
      && isPrivateWebhookConversion(saved, current.visibility)
    const replacingSignature = convertingWebhook && saved.hasWebhookSigningSecret === true
    if (replacingSignature && !signingSecret) return false
    const result = payloadFor(current, saved)
    if ('error' in result) {
      showInvalid(result)
      throw new TriggerSaveHeld()
    }
    const payload = result.payload
    try {
      const updated = await updateTrigger.mutateAsync({
        triggerId: saved.id,
        name: payload.name,
        description: payload.description ?? null,
        ...(payload.enabled !== saved.enabled ? { enabled: payload.enabled } : {}),
        config: payload.config,
        nextRunAt: payload.nextRunAt ?? undefined,
        ...(payload.visibility !== saved.visibility && payload.visibility ? { visibility: payload.visibility } : {}),
        ...(replacingSignature && signingSecret ? { webhookSigningSecret: signingSecret } : {}),
        ...(saved.agentId && current.targetChannelId && current.targetChannelId !== saved.targetChannelId
          && eventChannel !== 'event_owned'
          ? { targetChannelId: current.targetChannelId }
          : {}),
      })
      if (updated.id === saved.id) {
        lastSaved.current = updated
        setSavedEdit(updated)
        if (convertingWebhook && updated.visibility === 'private') {
          setReplacementSecret('')
          setWebhookReconnect(replacingSignature ? 'signed' : 'bearer')
        } else if (updated.visibility === 'team') {
          setWebhookReconnect(null)
        }
      }
    } catch (error) {
      if (replacingSignature && error instanceof ApiClientError && error.code === 'TRIGGER_CONFIG_REFUSED') {
        const { fields } = groupTriggerRefusals(error.details, path =>
          path === 'webhookSigningSecret' ? 'webhookSigningSecret' : null)
        if (fields.webhookSigningSecret) {
          setSigningSecretRejected(true)
          return false
        }
      }
      showRefusal(error, current)
      throw error
    }
    setFormError(null)
    setFieldErrors({})
    setJoinChannelId(null)
  }
  const edit = useTriggerEditAutosave({ enabled: open && mode === 'edit', form, save: saveEdit })

  // A create keeps its unsent draft when closed, as a page left part-way does.
  // An edit has nothing unsent: closing sends what was just typed and forgets
  // the local copy, so reopening reads the saved trigger.
  const handleClose = () => {
    if (mode === 'edit') {
      edit.flush()
      triggerDraft.clear()
    }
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
    // Enter flushes autosave. A signed conversion needs explicit secret submission.
    if (mode === 'edit') {
      edit.flush()
      if (signedConversion && replacementValid && !signingSecretRejected && !isSubmitting) {
        edit.save({ form, signingSecret: replacementSecret.trim() })
      }
      return
    }
    setFormError(null)
    setJoinChannelId(null)
    setFieldErrors({})

    if (isEmail) {
      await emailSave.submit(form, selectedAgent?.agentKind === 'personal_assistant',
        defaultTarget?.targetKind === 'agent' ? defaultTarget.targetChannelId : undefined,
        defaultTarget?.targetKind === 'agent' ? defaultTarget.targetThreadId : undefined)
      return
    }
    const result = payloadFor(form)
    if ('error' in result) {
      showInvalid(result)
      return
    }
    const payload = result.payload

    try {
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
          ...payload,
          agentId: form.agentId,
          type: form.triggerType,
          ...(ownChannel ? {} : { targetChannelId: form.targetChannelId }),
          ...(!ownChannel && defaultTarget?.targetKind === 'agent' && defaultTarget.targetThreadId
            && form.targetChannelId === defaultTarget.targetChannelId
            ? { targetThreadId: defaultTarget.targetThreadId } : {}),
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
      showRefusal(error, form)
    }
  }

  const currentTriggerLabel = isEmail ? t('emailReceived.label') : getFormTriggerTypeLabel({
    type: form.triggerType,
    scheduleMode: form.scheduleMode,
  })
  // A doorway that opened the editor on one type (the Finder's) keeps it.
  const typeLocked = mode === 'create' && defaultTarget?.targetKind === 'agent' && Boolean(defaultTarget.prefill)
  // Said once, in the description, where no field names it.
  const lockedTargetName = !targetLocked
    ? undefined
    : form.targetKind === 'agent'
      ? selectedAgent?.name
      : templatesById.get(selectedWorkflowInstallation?.workflowTemplateId ?? '')?.name
  const webhookBaseUrl = getBaseUrl() || window.location.origin.replace(/\/$/, '')
  const webhookUrl = `${webhookBaseUrl}/api/triggers/webhook`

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
      dismissDisabled={mode === 'create' && isSubmitting}
      initialFocusRef={nameInputRef}
      onClose={handleClose}
      open={open}
      size="lg"
      title={mode === 'edit' ? t('editor.editTitle') : t('editor.createTitle')}
    >
      <form className="grid max-h-[80dvh] gap-4 overflow-y-auto pr-1" onSubmit={handleSubmit}
        {...(mode === 'edit' ? edit.formProps : {})}>
          <TriggerMetaFields
            agentChannels={agentChannels}
            nameError={fieldErrors.name}
            {...(worksInProject
              ? {
                  channelEmptyLabel: t(privateTicket ? 'meta.privateHomeUnavailable' : 'meta.addAgentToPublicChannel'),
                  channelError: fieldErrors.targetChannelId,
                  channelHint: privateTicket ? t('meta.privateTicketHomeHint') : catalogueEvent
                    ? t('meta.internalEventChannelHint', { subject: internalEventSubject(catalogueEvent) })
                    : isDocumentTrigger ? t('meta.documentChannelHint') : t('meta.ticketChannelHint'),
                }
              : {})}
            hideChannel={(isEmail && (selectedAgent?.agentKind === 'personal_assistant'
              || form.email?.replyBehavior !== 'review')) || eventChannel === 'event_owned'}
            hideName={isEmail && mode === 'create' && selectedAgent?.agentKind !== 'personal_assistant'
              && form.email?.replyBehavior !== 'review'}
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
            trigger={savedTrigger}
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
            <WebhookTriggerFields mode={mode} trigger={savedTrigger} webhookUrl={webhookUrl}
              form={form} setForm={setForm}
              secret={webhookSigningSecret} setSecret={setWebhookSigningSecret} reconnect={webhookReconnect}
              conversion={signedConversion ? {
                canSubmit: replacementValid && !signingSecretRejected, pending: isSubmitting,
                rejected: signingSecretRejected, secret: replacementSecret,
                setSecret: (value) => { setReplacementSecret(value); setSigningSecretRejected(false) },
              } : null} />
          ) : null}

          {form.triggerType === 'event' ? (
            <EventTriggerFields
              agentId={form.agentId}
              agentName={selectedAgent ? agentDisplayName(selectedAgent, agentText) : ''}
              catalogue={catalogueOffered}
              emailOffered={form.targetKind === 'agent'}
              emailOnly={defaultTarget?.targetKind === 'agent' && defaultTarget.prefill?.triggerType === 'event'
                && defaultTarget.prefill.emailOnly}
              personalAssistant={selectedAgent?.agentKind === 'personal_assistant'}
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
              privateHome={privateTicket}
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

          <TriggerEditorFooter form={form} setForm={setForm} error={formError} joinChannelId={joinChannelId}
            submitting={isSubmitting}
            saveBlocked={emailSave.readBlocked || (catalogueEvent?.name === 'board.issue_arrived'
              && !form.internalEvent?.values['sourceId'])}
            mode={mode} managedEmailSource={isEmail && mode === 'create'} onCancel={handleClose}
            autosave={mode === 'edit' ? { state: edit.state, held: edit.held, retry: edit.retry } : undefined} />
      </form>
    </Dialog>
  )
}
