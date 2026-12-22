import { TriggerSheet } from './TriggerSheet'
import { agentSelectionLabel } from '../../../components/shared/AgentVisibilityPill'
import { useTriggerEditor, type TriggerEditorDialogProps } from '../../../components/features/triggers/TriggerEditorDialog'
import { AGENT_ONLY_TRIGGER_TYPES } from '../../../components/features/triggers/trigger-config'
import { triggerVisibilityIsChosen, formTriggerVisibility } from '../../../components/features/triggers/trigger-visibility'
import { formatTriggerChannel, getWorkflowInstallationLabel } from '../../../components/features/triggers/trigger-presentation'
import { holdsAgentOnlyTriggerTypes } from '../../../components/features/triggers/trigger-holders'
import { agentOptions, typeOptions } from '../../../components/features/triggers/TriggerTypePicker'
import { internalEventSubject } from '../../../components/features/triggers/internal-event-presentation'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { pick, textField } from './AdminFields'
import { changeTrigger, type Editor } from './TriggerFields'
import { scheduleItems } from './TriggerSchedule'
import { WebhookFields } from './TriggerWebhook'
import { TicketFields } from './TriggerTicket'
import { DocumentFields } from './TriggerDocument'
import { EventFields } from './TriggerEvent'

type Props = Omit<TriggerEditorDialogProps, 'open'> & { frame: AccountFrame }

export function TriggerEditor({ frame, ...props }: Props) {
  const editor = useTriggerEditor({ ...props, open: true })
  const { t, form, mode, selectedAgent, isEmail, currentTriggerLabel, lockedTargetName, typeLocked, targetPin,
    targetLocked, eligibleAgents, templatesById, selectedWorkflowInstallation, fieldErrors, savedTrigger } = editor
  const creating = mode === 'create'
  const agent = creating ? form.targetKind === 'agent' : !!props.trigger?.agentId
  const hideName = isEmail && creating && selectedAgent?.agentKind !== 'personal_assistant'
    && form.email?.replyBehavior !== 'review'
  const items: AdminItem[] = [{ id: 'help', kind: 'notice', label: !creating
    ? t('editor.editDescription', { type: currentTriggerLabel }) : lockedTargetName
      ? t('editor.createDescriptionFor', { name: lockedTargetName }) : t('editor.createDescription') }]
  if (!hideName) items.push(textField('name', t('meta.triggerName'), form.name,
    name => changeTrigger(editor, { name }, true),
    { placeholder: t('meta.nameExample'), error: fieldErrors.name, required: true }))
  if (creating && !typeLocked) {
    const choices = typeOptions(t)
    if (agent && holdsAgentOnlyTriggerTypes(selectedAgent)) choices.push(...agentOptions(t))
    items.push(pick('type', t('picker.triggerType'), form.triggerType, choices,
      triggerType => changeTrigger(editor, { triggerType })))
    const help = choices.find(row => row.value === form.triggerType)?.description
    if (typeof help === 'string') items.push({ id: 'type-help', kind: 'notice', label: help })
  } else items.push({ id: 'type', kind: 'row', label: t('picker.triggerType'), detail: currentTriggerLabel })
  if (creating && !targetPin) items.push(pick('target', t('meta.targetKind'), form.targetKind, [
    { value: 'agent', label: t('meta.agent') }, { value: 'workflow', label: t('meta.workflow') },
  ] as const, targetKind => changeTrigger(editor, {
    targetKind, triggerType: targetKind === 'workflow' && AGENT_ONLY_TRIGGER_TYPES.includes(form.triggerType)
      ? 'manual' : form.triggerType,
  })))
  if (!targetLocked && !creating) items.push({ id: 'saved', kind: 'row', label: t('facts.target'),
    detail: selectedAgent && agent ? selectedAgent.name : !agent && selectedWorkflowInstallation
      ? getWorkflowInstallationLabel(selectedWorkflowInstallation, templatesById) : t('meta.unknown') })
  if (creating && !targetLocked) {
    if (agent) items.push(pick('agent', t('meta.agent'), form.agentId, eligibleAgents.map(row => ({
      value: row.id, label: agentSelectionLabel(row.name, row.visibility),
    })), agentId => changeTrigger(editor, { agentId }), t('meta.noAgents')))
    else items.push(pick('workflow', t('meta.workflow'), form.workflowInstallationId,
      props.workflowInstallations.map(row => ({ value: row.id,
        label: getWorkflowInstallationLabel(row, templatesById) })),
      workflowInstallationId => changeTrigger(editor, { workflowInstallationId }), t('meta.noWorkflows')))
  }
  if (agent) items.push(...channelFields(editor))
  if (triggerVisibilityIsChosen(form, selectedAgent, savedTrigger)) {
    const selected = creating ? formTriggerVisibility(form) : form.visibility ?? savedTrigger?.visibility ?? 'team'
    items.push(pick('visibility', t('visibility.label'), selected, [
      { value: 'private', label: t('visibility.private') }, { value: 'team', label: t('visibility.team') },
    ] as const, visibility => { if (visibility !== selected) changeTrigger(editor, { visibility }) }),
    { id: 'access', kind: 'notice', label: t(selected === 'private' ? 'visibility.privateHelp' : 'visibility.teamHelp') })
  }
  const panel = { frame, editor, items }
  if (form.triggerType === 'webhook') return <WebhookFields {...panel} />
  if (form.triggerType === 'ticket_changed') return <TicketFields {...panel} />
  if (form.triggerType === 'document_changed') return <DocumentFields {...panel} />
  if (form.triggerType === 'event') return <EventFields {...panel}
    emailOnly={props.defaultTarget?.targetKind === 'agent' && props.defaultTarget.prefill?.triggerType === 'event'
      && props.defaultTarget.prefill.emailOnly === true} />
  return <TriggerSheet {...panel} items={[...items, ...scheduleItems(editor)]} />
}

function channelFields(editor: Editor): AdminItem[] {
  const { t, form, selectedAgent, isEmail, eventChannel, worksInProject, privateTicket, agentChannels,
    catalogueEvent, isDocumentTrigger, fieldErrors } = editor
  if (eventChannel === 'event_owned' || isEmail && (selectedAgent?.agentKind === 'personal_assistant'
    || form.email?.replyBehavior !== 'review')) return []
  const empty = worksInProject ? t(privateTicket ? 'meta.privateHomeUnavailable' : 'meta.addAgentToPublicChannel')
    : t('meta.bindAgentChannel')
  const items: AdminItem[] = [pick('channel', t('meta.channel'), form.targetChannelId,
    agentChannels.map(row => ({ value: row.id, label: formatTriggerChannel(row) })),
    targetChannelId => changeTrigger(editor, { targetChannelId }), empty)]
  if (worksInProject) items.push({ id: 'channel-help', kind: 'notice',
    label: privateTicket ? t('meta.privateTicketHomeHint') : catalogueEvent
      ? t('meta.internalEventChannelHint', { subject: internalEventSubject(catalogueEvent) })
      : t(isDocumentTrigger ? 'meta.documentChannelHint' : 'meta.ticketChannelHint') })
  if (fieldErrors.targetChannelId) items.push({ id: 'channel-error', kind: 'notice', tone: 'danger',
    label: fieldErrors.targetChannelId })
  return items
}
