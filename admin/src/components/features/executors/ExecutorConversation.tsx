import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionConversation, ExecutorSessionActionBody } from '@nessie/schemas'
import { useExecutorSessionAction } from '../../../facades/executors/session-actions'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { Notice } from '../../primitives/Notice'

export const ExecutorConversation = ({ conversation, canInteract, online, executorId, sessionId, computerLabel }: {
  conversation: ExecutorSessionConversation; canInteract: boolean; online: boolean
  executorId: string; sessionId: string; computerLabel: string
}) => {
  const { t } = useTranslation('dev')
  const [message, setMessage] = useState('')
  const [submitted, setSubmitted] = useState<ExecutorSessionActionBody>()
  const [tracked, setTracked] = useState<string>()
  const action = useExecutorSessionAction(executorId, sessionId, tracked)
  const outcome = tracked ? action.status.data : action.change.data
  const busy = action.change.isPending || Boolean(tracked && !action.status.data) || outcome?.state === 'pending'
  const send = (kind: ExecutorSessionActionBody['kind']) => {
    const body = { id: crypto.randomUUID(), kind, ...(kind === 'interrupt' ? {} : { message }) }
    setSubmitted(body)
    setTracked(undefined)
    action.change.mutate(body, { onSuccess: (result) => { setTracked(result.id); setMessage('') } })
  }
  const retry = () => {
    if (submitted) action.change.mutate(submitted, { onSuccess: (result) => { setTracked(result.id); setMessage('') } })
  }
  return <section className="grid min-w-0 gap-5" aria-label={t('chat.title')}>
    {conversation.truncated ? <p className="text-xs text-[color:var(--tx3)]">{t('chat.recent', { computer: computerLabel })}</p> : null}
    <ol className="grid min-w-0 gap-5">
      {conversation.messages.map((entry) => <li key={entry.id} className="min-w-0 break-words">
        <p className="mb-1 text-xs font-semibold text-[color:var(--tx2)]">{t(`chat.role.${entry.role}`)}</p>
        {entry.parts.map((part, index) => part.kind === 'text'
          ? <MessageMarkdown key={index} allowRemoteImages={false} renderInlineText={(text) => text}>
            {part.text}</MessageMarkdown>
          : <details key={index} className="min-w-0 text-sm">
            <summary className="min-h-11 cursor-pointer py-3 text-[color:var(--tx2)]">
              {part.name ? t('chat.tool', { name: part.name }) : t(`chat.part.${part.kind}`)}
            </summary>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">{part.text}</pre>
          </details>)}
      </li>)}
    </ol>
    {!conversation.messages.length ? <p className="text-sm text-[color:var(--tx2)]">{t('chat.empty')}</p> : null}
    {outcome ? <Notice role={outcome.state === 'failed' ? 'alert' : 'status'}
      tone={outcome.state === 'failed' ? 'danger' : outcome.state === 'outcome_unknown' ? 'warning' : 'neutral'}>
      {t(outcome.state === 'accepted' && submitted?.kind === 'interrupt'
        ? 'chat.interruptRequested' : `chat.delivery.${outcome.state}`, { computer: computerLabel })}
      {submitted?.message ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{submitted.message}</p> : null}
      {outcome.state === 'failed' && submitted?.message ? <button type="button"
        className="admin-button admin-button-secondary ml-2"
        onClick={() => setMessage(submitted.message!)}>{t('chat.restore')}</button> : null}
    </Notice> : null}
    {action.change.isError ? <Notice role="alert" tone="danger">
      {t('chat.error')}
      <button className="admin-button admin-button-secondary ml-2" type="button" onClick={retry}>{t('chat.retry')}</button>
    </Notice> : null}
    {action.status.isError ? <Notice role="alert" tone="danger">{t('chat.statusError')}
      <button className="admin-button admin-button-secondary ml-2" type="button"
        onClick={() => void action.status.refetch()}>
        {t('chat.retry')}</button>
    </Notice> : null}
    {canInteract && (conversation.sendMode || conversation.canInterrupt) ? <form className="grid gap-2"
      onSubmit={(event) => {
      event.preventDefault()
      if (conversation.sendMode && message.trim() && !busy && online && !action.change.isError) {
        send(conversation.sendMode)
      }
    }}>
      {conversation.sendMode ? <FormField label={t('chat.message')}>
        <Textarea value={message} maxLength={32_000} rows={3} disabled={busy || !online || action.change.isError}
          onChange={(event) => setMessage(event.target.value)} />
      </FormField> : null}
      <div className="flex flex-wrap gap-2">
        {conversation.sendMode ? <button type="submit" className="admin-button admin-button-primary"
          disabled={busy || !online || !message.trim() || action.change.isError}>{t(`chat.send.${conversation.sendMode}`)}</button> : null}
        {conversation.canInterrupt ? <button type="button" className="admin-button admin-button-secondary"
          disabled={busy || !online || action.change.isError} onClick={() => send('interrupt')}>{t('chat.interrupt')}</button> : null}
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {online ? t(`chat.hint.${conversation.sendMode ?? 'managed'}`) : t('chat.offlineHint', { computer: computerLabel })}</p>
    </form> : <p className="text-sm text-[color:var(--tx2)]">{t(canInteract ? 'chat.unavailable' : 'chat.readOnly', { computer: computerLabel })}</p>}
  </section>
}
