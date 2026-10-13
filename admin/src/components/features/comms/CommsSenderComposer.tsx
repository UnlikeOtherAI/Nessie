import { Link } from 'react-router-dom'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsSenderDetail } from '@nessie/schemas'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { useRequestCommsSender } from '../../../facades/comms/senders'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const CommsSenderComposer = ({ anchorId, detail, endpointId, selection, onClear, onRemove, selectedMessages }: {
  anchorId: string; detail: CommsSenderDetail; endpointId?: string; selection: string[]; onClear: () => void
  onRemove: (id: string) => void; selectedMessages: Array<{ id: string; label: string }>
}) => {
  const { t } = useTranslation('comms')
  const request = useRequestCommsSender(anchorId, detail.identityId)
  const [error, setError] = useState('')
  const [sendSlot, sendWidth] = useSendSlotWidth()
  const draft = useDraft(draftKey('comms-sender-request', `${detail.identityId}:${endpointId ?? 'all'}`), {
    initial: { content: '', clientMessageId: crypto.randomUUID() }, local: { debounceMs: 300 },
    isEmpty: (value) => !value.content.trim(),
    revive: (value) => typeof value === 'object' && value !== null && 'content' in value
      && typeof value.content === 'string' && 'clientMessageId' in value && typeof value.clientMessageId === 'string'
      ? { content: value.content, clientMessageId: value.clientMessageId } : null,
  })
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!draft.draft.content.trim() || request.isPending) return
    setError('')
    try {
      await request.mutateAsync({ ...draft.draft, ...(endpointId ? { endpointId } : {}),
        selection: selection.length ? { kind: 'selected', messageIds: selection } : { kind: 'all' } })
      draft.clear({ content: '', clientMessageId: crypto.randomUUID() })
      onClear()
    } catch (cause) { setError(formErrorMessage(cause, t('reader.actionError'))) }
  }
  return <div className="shrink-0 px-[var(--page-gutter)] pb-3 pt-2">
    <ComposerShell className="comms-compose" expandedByContent={Boolean(draft.draft.content.trim())}
      onSubmit={(event) => void submit(event)} sendWidth={sendWidth}>
      <div className="comms-compose-head flex flex-wrap gap-2">
        <span className="comms-compose-mode">{t('sender.askAgent', { agent: detail.agent?.name ?? t('agents.anAgent') })}</span>
        <span className="text-xs text-[color:var(--tx3)]">{selection.length
          ? t('sender.selected', { count: selection.length }) : t('sender.all', { count: detail.emailCount })}</span>
        {selection.length ? <button className="comms-text-button" onClick={onClear} type="button">{t('sender.clear')}</button> : null}
      </div>
      {selectedMessages.length ? <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto px-3 pb-1">
        {selectedMessages.map((message) => <button className="comms-text-button flex min-h-11 max-w-full items-center gap-1"
          key={message.id} onClick={() => onRemove(message.id)} type="button">
          <span className="truncate">{message.label}</span><span aria-hidden="true">×</span>
          <span className="sr-only">{t('sender.clear')}</span>
        </button>)}
      </div> : null}
      <textarea aria-label={t('sender.instructions')} className="comms-compose-editor" disabled={request.isPending}
        onChange={(event) => draft.setDraft({ ...draft.draft, content: event.target.value })}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit() } }}
        placeholder={t('sender.placeholder')} rows={2} value={draft.draft.content} />
      <div className="admin-compose-send-slot" ref={sendSlot}>
        <button className="admin-compose-send comms-compose-send" disabled={!detail.agent || !draft.draft.content.trim() || request.isPending} type="submit">
          {t('sender.prepare')}
        </button>
      </div>
    </ComposerShell>
    {!detail.agent ? <p className="text-xs text-[color:var(--tx3)]">{t('sender.noAgent')} {' '}<Link className="comms-text-button" to="/comms/settings/routing">{t('navigation.routing')}</Link></p> : null}
    {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
  </div>
}
