import { Link } from 'react-router-dom'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsSenderDetail } from '@nessie/schemas'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import type { CommsSenderDraftController } from './useCommsSenderDraft'
import { useRequestCommsSender } from '../../../facades/comms/senders'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { ApiClientError } from '@nessie/client-core'

export const CommsSenderComposer = ({ anchorId, detail, endpointId, draft, agentEndpointId, onPrepared }: {
  anchorId: string; detail: CommsSenderDetail; endpointId?: string; agentEndpointId?: string;
  draft: CommsSenderDraftController; onPrepared: () => void
}) => {
  const { t } = useTranslation('comms')
  const request = useRequestCommsSender(anchorId, detail.identityId)
  const [error, setError] = useState('')
  const [sendSlot, sendWidth] = useSendSlotWidth()
  const selectedMessages = draft.draft.selection
  const frozen = Boolean(draft.draft.submitted)
  const selection = selectedMessages.map((item) => item.id)
  const target = detail.replyTargets.find((item) => item.endpointId === agentEndpointId)
  const onClear = () => draft.setDraft({ ...draft.draft, selection: [] })
  const onRemove = (id: string) => draft.setDraft({ ...draft.draft,
    selection: selectedMessages.filter((item) => item.id !== id) })
  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if ((!target && !draft.draft.submitted) || !draft.draft.content.trim() || request.isPending) return
    setError('')
    const submitted = { ...draft.draft,
      submitted: draft.draft.submitted ?? { agentEndpointId: agentEndpointId! } }
    draft.setDraft(submitted)
    await draft.flush()
    try {
      await request.mutateAsync({ content: submitted.content, clientMessageId: submitted.clientMessageId,
        ...(endpointId ? { endpointId } : {}), agentEndpointId: submitted.submitted.agentEndpointId,
        selection: selection.length ? { kind: 'selected', messageIds: selection } : { kind: 'all' } })
      draft.clear({ content: '', clientMessageId: crypto.randomUUID(), selection: [] })
      onPrepared()
    } catch (cause) {
      // A rejected recovery attempt cannot establish that the original request was rejected.
      if (!frozen && cause instanceof ApiClientError && cause.status >= 400 && cause.status < 500) {
        draft.setDraft({ ...submitted, submitted: undefined, clientMessageId: crypto.randomUUID() })
      }
      setError(formErrorMessage(cause, t('reader.actionError')))
    }
  }
  return <div className="shrink-0 px-[var(--page-gutter)] pb-3 pt-2">
    <ComposerShell className="comms-compose" expandedByContent={Boolean(draft.draft.content.trim())}
      onSubmit={(event) => void submit(event)} sendWidth={sendWidth}>
      <div className="comms-compose-head flex flex-wrap gap-2">
        <span className="comms-compose-mode">{t('sender.askAgent', { agent: target?.agent.name ?? t('agents.anAgent') })}</span>
        <span className="text-xs text-[color:var(--tx3)]">{selection.length
          ? t('sender.selected', { count: selection.length }) : t('sender.all', { count: detail.emailCount })}</span>
        {selection.length ? <button className="comms-text-button" disabled={frozen} onClick={onClear} type="button">
          {t('sender.clear')}</button> : null}
      </div>
      {selectedMessages.length ? <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto px-3 pb-1">
        {selectedMessages.map((message) => <button className="comms-text-button flex min-h-11 max-w-full items-center gap-1"
          disabled={frozen} key={message.id} onClick={() => onRemove(message.id)} title={message.label} type="button">
          <span className="truncate">{message.label}</span><span aria-hidden="true">×</span>
          <span className="sr-only">{t('sender.clear')}</span>
        </button>)}
      </div> : null}
      <textarea aria-label={t('sender.instructions')} className="comms-compose-editor" disabled={request.isPending}
        readOnly={frozen}
        onChange={(event) => draft.setDraft({ ...draft.draft, content: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submit() }
        }}
        placeholder={target ? t('sender.placeholder', { agent: target.agent.name }) : t('sender.placeholderNoAgent')}
        rows={2}
        value={draft.draft.content} />
      <div className="admin-compose-send-slot" ref={sendSlot}>
        <button className="admin-compose-send comms-compose-send"
          disabled={(!target && !frozen) || !draft.draft.content.trim() || request.isPending}
          type="submit">
          {t(frozen ? 'sender.retry' : 'sender.prepare')}
        </button>
      </div>
    </ComposerShell>
    {frozen && !request.isPending ? <p className="text-xs text-[color:var(--tx3)]">{t('sender.retryHelp')}</p> : null}
    {!target ? <p className="text-xs text-[color:var(--tx3)]">{t('sender.noAgent')} {' '}
      <Link className="comms-text-button" to={`/comms/accounts/${agentEndpointId ?? detail.sources[0]?.endpointId ?? ''}`}>
        {t('navigation.settings')}</Link></p> : null}
    {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
  </div>
}
