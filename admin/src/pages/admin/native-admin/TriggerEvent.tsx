import { internalEvents, NEWSLETTER_ACTIVITY_EVENT, SOCIAL_PAGE_COMMENT_EVENT } from '@nessie/schemas'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { getDefaultEmailTriggerState } from '../../../components/features/triggers/email-trigger-form'
import { getDefaultInternalEventState } from '../../../components/features/triggers/internal-event-form'
import { internalEventDescription, internalEventLabel } from '../../../components/features/triggers/internal-event-presentation'
import { useIssueArrival } from '../../../components/features/triggers/internal-event-forms/BoardIssueArrivedForm'
import { useSupportTriage } from '../../../components/features/triggers/internal-event-forms/SupportTriageForm'
import { PROVIDER_NAMES, useCommentChannels } from '../../../components/features/triggers/internal-event-forms/SocialPageCommentForm'
import { instructionsOf, withInstructions } from '../../../components/features/triggers/internal-event-forms/InternalEventInstructionsField'
import { pick, textField } from './AdminFields'
import { changeTrigger, type TriggerPanel } from './TriggerFields'
import { TriggerSheet } from './TriggerSheet'
import { TriggerEmail } from './TriggerEmail'

type Values = Record<string, unknown>
type CataloguePanel = TriggerPanel & { values: Values; change: (values: Values, typed?: boolean) => void }

export function EventFields({ emailOnly, ...panel }: TriggerPanel & { emailOnly: boolean }) {
  const { editor } = panel
  const { t, form, isEmail, catalogueOffered, catalogueEvent: chosen, fieldErrors, mode } = editor
  const state = form.internalEvent ?? getDefaultInternalEventState()
  const items = [...panel.items]
  if (!emailOnly && mode === 'create' && form.targetKind === 'agent') {
    const entries = catalogueOffered ? internalEvents() : []
    items.push(pick('event', t('fields.internalEvent'), isEmail ? 'email_received' : chosen?.name ?? 'open', [
      { value: 'email_received', label: t('emailReceived.label') },
      ...entries.map(entry => ({ value: entry.name, label: internalEventLabel(entry) })),
      { value: 'open', label: t('fields.internalEventOpen') },
    ], next => changeTrigger(editor, { email: next === 'email_received' ? getDefaultEmailTriggerState() : undefined,
      internalEvent: { event: next === 'email_received' ? 'open' : next, values: {} } })))
  } else if (chosen) items.push({ id: 'event', kind: 'row', label: t('fields.internalEvent'), detail: internalEventLabel(chosen) })
  if (fieldErrors.event) items.push({ id: 'event-error', kind: 'notice', tone: 'danger', label: fieldErrors.event })
  if (isEmail) return <TriggerEmail {...panel} items={items} />
  if (!chosen) {
    items.push({ id: 'open-event', kind: 'notice', label: t('fields.eventIntro') })
    if (form.targetKind === 'agent') items.push(textField('prompt', t('fields.instructions'), form.prompt ?? '',
      prompt => changeTrigger(editor, { prompt }, true), { kind: 'area', detail: t('fields.instructionsHelp') }))
    items.push(textField('events', t('fields.eventNames'), form.eventNames,
      eventNames => changeTrigger(editor, { eventNames }, true),
      { kind: 'area', placeholder: 'task.state_changed\nworkflow.completed', detail: t('fields.onePerLine') }),
    textField('filter', t('fields.eventFilterJson'), form.eventFilter,
      eventFilter => changeTrigger(editor, { eventFilter }, true),
      { kind: 'area', placeholder: '{"status": "failed"}', detail: t('fields.eventFilterHelp') }))
    return <TriggerSheet {...panel} items={items} />
  }
  items.push({ id: 'event-description', kind: 'notice', label: internalEventDescription(chosen) })
  const change = (values: Values, typed = false) =>
    changeTrigger(editor, { internalEvent: { event: chosen.name, values } }, typed)
  const fields = { ...panel, items, values: state.values, change }
  if (chosen.name === SOCIAL_PAGE_COMMENT_EVENT.name) return <CommentFields {...fields} />
  if (chosen.name === 'board.issue_arrived') return <IssueFields {...fields} />
  if (chosen.name === 'clients.support_triage') return <SupportFields {...fields} />
  if (chosen.name === NEWSLETTER_ACTIVITY_EVENT) return <Instructions {...fields} />
  return <TriggerSheet {...panel} items={[...items, { id: 'no-form', kind: 'notice', label: t('fields.internalEventNoForm') }]} />
}

function Instructions({ values, change, ...panel }: CataloguePanel) {
  const { t, fieldErrors, catalogueEvent } = panel.editor
  const issue = catalogueEvent?.name === 'board.issue_arrived'
  const support = catalogueEvent?.name === 'clients.support_triage'
  const items = [...panel.items]
  for (const field of ['mode', 'endpointId', 'projectId', 'boardId', 'sourceId']) {
    const error = fieldErrors[field]
    if (error) items.push({ id: 'error-' + field, kind: 'notice', label: error, tone: 'danger' })
  }
  items.push(textField('instructions', t('fields.instructions'), instructionsOf(values),
    text => change(withInstructions(values, text), true), { kind: 'area', error: fieldErrors.instructions,
      placeholder: issue ? t('fields.issueInstructionsExample') : support ? t('support.example') : undefined,
      detail: t(issue ? 'fields.issueInstructionsHelp' : 'fields.instructionsHelp') }))
  return <TriggerSheet {...panel} items={items} />
}

function CommentFields(panel: CataloguePanel) {
  const { values, change } = panel
  const { t, channels, endpoints, endpointId, mode } = useCommentChannels(values)
  const items = [...panel.items]
  const available = channels.filter(row => row.commentsAllowed)
  items.push(pick('endpoint', t('fields.channel'), endpointId, available.map(row => ({ value: row.id,
    label: t('fields.commentChannelOption', { label: row.label, provider: PROVIDER_NAMES[row.provider] ?? row.provider }) })),
  next => change({ mode, ...values, endpointId: next }), t('fields.commentChannelPlaceholder')))
  for (const row of channels) if (!row.commentsAllowed) items.push({ id: 'reconnect-' + row.id,
    kind: 'notice', tone: 'warning', label: t('fields.commentChannelNeedsReconnect', {
      label: row.label, provider: PROVIDER_NAMES[row.provider] ?? row.provider,
    }) })
  items.push({ id: 'comment-help', kind: 'notice',
    label: t(!endpoints.isLoading && !channels.length ? 'fields.commentChannelNone' : 'fields.commentChannelHelp') },
  pick('comment-mode', t('fields.mode'), mode, [
    { value: 'suggest', label: t('fields.modeSuggest') }, { value: 'automatic', label: t('fields.modeAutomatic') },
  ], next => change({ ...values, mode: next })),
  { id: 'mode-help', kind: 'notice',
    label: t(mode === 'suggest' ? 'fields.commentModeSuggestHelp' : 'fields.commentModeAutomaticHelp') })
  return <Instructions {...panel} values={{ mode, ...values }} items={items} />
}

function IssueFields(panel: CataloguePanel) {
  const open = useOpenRoute()
  const { values, change } = panel
  const { t, projects, projectId, sources, sourceId, writable } = useIssueArrival(values)
  const empty = projectId && !sources.isLoading && !writable.length
  const items = [...panel.items]
  items.push(pick('project', t('fields.issueProject'), projectId, (projects.data ?? []).map(option),
    next => change({ ...values, projectId: next, sourceId: '' }), t('fields.issueProjectPlaceholder')),
  pick('source', t('fields.issueSource'), sourceId, writable.map(option),
    next => change({ ...values, sourceId: next }), t('fields.issueSourcePlaceholder')),
  { id: 'source-help', kind: 'notice', label: t(empty ? 'fields.issueSourceNone' : 'fields.issueArrivalHelp') })
  if (empty) items.push({ id: 'open-board', kind: 'button', label: t('fields.issueOpenBoard'),
    run: () => void open('/projects/' + projectId + '/board') })
  return <Instructions {...panel} items={items} />
}

function SupportFields(panel: CataloguePanel) {
  const open = useOpenRoute()
  const { values, change } = panel
  const { t, endpoints, channels, projects, projectId, native, none } = useSupportTriage(values)
  const items = [...panel.items]
  items.push(pick('endpoint', t('fields.channel'), String(values.endpointId ?? ''),
    channels.map(row => ({ value: row.id, label: row.label })),
    endpointId => change({ ...values, endpointId }), t('support.chooseChannel')),
  { id: 'channel-info', kind: 'notice', label: t(!endpoints.isLoading && !channels.length
    ? 'support.noChannel' : 'support.channelHelp') },
  pick('project', t('fields.issueProject'), projectId, (projects.data ?? []).map(option),
    next => change({ ...values, projectId: next, boardId: '' }), t('fields.issueProjectPlaceholder')),
  pick('board', t('ticket.board'), String(values.boardId ?? ''), native.map(option),
    boardId => change({ ...values, boardId }), t('support.chooseBoard')),
  { id: 'board-info', kind: 'notice', label: t(none ? 'support.noBoard' : 'support.boardHelp') })
  if (none) items.push({ id: 'open-board', kind: 'button', label: t('fields.issueOpenBoard'),
    run: () => void open('/projects/' + projectId + '/board') })
  return <Instructions {...panel} items={items} />
}

function option(row: { id: string; name: string }) {
  return { value: row.id, label: row.name }
}
