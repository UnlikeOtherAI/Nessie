import { useTranslation } from 'react-i18next'
import { isRepositorySetupChannel } from '../../../lib/repository-setup-channel'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent } from './AdminContent'
import { useSaveStatus } from './useSaveStatus'
import { textField } from './AdminFields'
import { changeTrigger, type TriggerPanel } from './TriggerFields'

export function TriggerSheet({ frame, editor, items: fields }: TriggerPanel) {
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const status = useSaveStatus()
  const { t, form, isSubmitting, handleClose, handleSubmit, mode, placement, joinChannelId, formError, edit,
    targetChannel, isEmail, emailSave, catalogueEvent } = editor
  const items = [...fields]
  const create = mode === 'create'
  const close = () => { if (!create || !isSubmitting) handleClose() }
  const repository = form.triggerType === 'webhook' && form.targetKind === 'agent'
    && form.webhook?.source === 'repository'
  if (placement.ownConversation) {
    const here = placement.hereOffered && form.postHere === true
    items.push({ id: 'where', kind: 'notice', label: t(here ? 'editor.reportHere' : 'editor.reportOwn') })
    if (placement.hereOffered) items.push({ id: 'post-here', kind: 'switchRow', label: t('editor.postHere'),
      checked: here, run: () => changeTrigger(editor, { postHere: !here }) })
  }
  if (repository) {
    if (isRepositorySetupChannel(targetChannel) && form.agentId) items.push({ id: 'setup', kind: 'button',
      primary: true, label: t('repository.open'),
      run: () => void open('/channels/' + form.targetChannelId + '?repositorySetup=' + form.agentId) })
    else items.push({ id: 'choose-channel', kind: 'notice', label: t('repository.chooseChannel') })
  } else if (!(create && isEmail)) {
    items.push(textField('description', t('editor.description'), form.description,
      description => changeTrigger(editor, { description }, true), { kind: 'area', placeholder: t('editor.notesPlaceholder') }),
    { id: 'enabled', kind: 'switchRow', label: t('editor.enabled'), checked: form.enabled,
      run: () => changeTrigger(editor, { enabled: !form.enabled }) })
  }
  if (formError && (create || edit.held)) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: formError })
  if (joinChannelId) items.push({ id: 'join', kind: 'button', label: t('emailReceived.openChannelToJoin'),
    run: () => void open('/channels/' + joinChannelId) })
  if (!create && !edit.held) items.push(...status('save', edit, formError))
  if (create && !repository) {
    const event = form.triggerType === 'event' ? form.internalEvent : undefined
    const disabled = isSubmitting || emailSave.readBlocked || (catalogueEvent?.name === 'board.issue_arrived'
      && !event?.values.sourceId) || (event?.event === 'clients.support_triage'
        && ['endpointId', 'projectId', 'boardId'].some(key => !event.values[key]))
    const label = t(isSubmitting ? 'editor.creating' : 'editor.createTrigger')
    items.push(form.triggerType === 'webhook' && form.webhook?.source === 'sentry'
      ? { id: 'create', kind: 'submit', form: 'signature', label, disabled, primary: true,
          run: values => void handleSubmit(undefined, values.signature) }
      : { id: 'create', kind: 'button', label, disabled, primary: true, run: () => void handleSubmit() })
  }
  items.push({ id: 'close', kind: 'button', label: create ? t('editor.cancel') : common('close'), run: close,
    disabled: create && isSubmitting })
  return <AdminContent {...frame} sheet={{ title: t(create ? 'editor.createTitle' : 'editor.editTitle'), items, close }} />
}
