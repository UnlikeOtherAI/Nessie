import { Link } from 'react-router-dom'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsSenderDetail } from '@nessie/schemas'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import type { CommsSenderDraftController } from './useCommsSenderDraft'
import { useRequestCommsSender } from '../../../facades/comms/senders'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const CommsSenderComposer = ({ anchorId, detail, endpointId, draft, agentEndpointId, onPrepared }: {
  anchorId: string; detail: CommsSenderDetail; endpointId?: string; agentEndpointId?: string;
  draft: CommsSenderDraftController; onPrepared: () => void
}) => {
  const { t } = useTranslation('comms')
  const request = useRequestCommsSender(anchorId, detail.identityId)
  const [error, setError] = useState('')
  const [sendSlot, sendWidth] = useSendSlotWidth()
  const selectedMessages = draft.draft.selection
  const selection = selectedMessages.map((item) => item.id)
  const target = detail.replyTargets.find((item) => item.endpointId === agentEndpointId)
  const onClear = () => draft.setDraft({ ...draft.draft, selection: [] })
  const onRemove = (id: string) => draft.setDraft({ ...draft.draft,
    selection: selectedMessages.filter((item) => item.id !== id) })
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!target || !draft.draft.content.trim() || request.isPending) return
    setError('')
    try {
      await request.mutateAsync({ content: draft.draft.content, clientMessageId: draft.draft.clientMessageId,
        ...(endpointId ? { endpointId } : {}), ...(agentEndpointId ? { agentEndpointId } : {}),
        selection: selection.length ? { kind: 'selected', messageIds: selection } : { kind: 'all' } })
      draft.clear({ content: '', clientMessageId: crypto.randomUUID(), selection: [] })
      onPrepared()
    } catch (cause) { setError(formErrorMessage(cause, t('reader.actionError'))) }
  }
  return <div className="shrink-0 px-[var(--page-gutter)] pb-3 pt-2">
    <ComposerShell className="comms-compose" expandedByContent={Boolean(draft.draft.content.trim())}
      onSubmit={(event) => void submit(event)} sendWidth={sendWidth}>
      <div className="comms-compose-head flex flex-wrap gap-2">
        <span className="comms-compose-mode">{t('sender.askAgent', { agent: target?.agent.name ?? t('agents.anAgent') })}</span>
        <span className="text-xs text-[color:var(--tx3)]">{selection.length
          ? t('sender.selected', { count: selection.length }) : t('sender.all', { count: detail.emailCount })}</span>
        {selection.length ? <button className="comms-text-button" onClick={onClear} type="button">
          {t('sender.clear')}</button> : null}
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
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit() }
        }}
        placeholder={t('sender.placeholder')} rows={2} value={draft.draft.content} />
      <div className="admin-compose-send-slot" ref={sendSlot}>
        <button className="admin-compose-send comms-compose-send" disabled={!target || !draft.draft.content.trim() || request.isPending}
          type="submit">
          {t('sender.prepare')}
        </button>
      </div>
    </ComposerShell>
    {!target ? <p className="text-xs text-[color:var(--tx3)]">{t('sender.noAgent')} {' '}
      <Link className="comms-text-button" to={`/comms/accounts/${agentEndpointId ?? detail.sources[0]?.endpointId ?? ''}`}>
        {t('navigation.settings')}</Link></p> : null}
    {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
  </div>
}
