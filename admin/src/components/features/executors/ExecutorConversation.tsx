import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionConversation, ExecutorSessionActionBody } from '@nessie/schemas'
import { useTrackedSessionAction } from '../../../facades/executors/session-actions'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import {
  answeredHere, answerRefusalKey, approvalDeclinedByMessage, type LocalAnswer,
} from './executor-session-requests'
import { ExecutorSessionDelivery, type SessionDeliveryState } from './ExecutorSessionDelivery'
import { ExecutorSessionRequests } from './ExecutorSessionRequests'

/**
 * A coding session's conversation, what it asks its owner, and — for the
 * owner — the composer. While an approval waits, a message typed here declines
 * it and becomes the agent's instruction for what to do instead, as in the
 * coding clients themselves; the placeholder and the button say so.
 */
export const ExecutorConversation = ({
  conversation, canInteract, online, executorId, sessionId, computerLabel, program,
}: {
  conversation: ExecutorSessionConversation; canInteract: boolean; online: boolean
  executorId: string; sessionId: string; computerLabel: string; program: string
}) => {
  const { t } = useTranslation('dev')
  const [message, setMessage] = useState('')
  const [answered, setAnswered] = useState<Record<string, LocalAnswer>>({})
  const remember = (requestId: string, answer: LocalAnswer) =>
    setAnswered((current) => ({ ...current, [requestId]: answer }))
  const refused = (body: ExecutorSessionActionBody) => {
    if (body.answer) remember(body.answer.requestId, { kind: 'refused' })
  }
  const action = useTrackedSessionAction(executorId, sessionId, refused)
  const { busy, submitted } = action
  const requests = conversation.requests ?? []
  // An approval answered from its card is not declined a second time here.
  const declines = canInteract
    ? approvalDeclinedByMessage(requests.filter((request) => !answeredHere(answered[request.id]))) : null
  // A message is part of the conversation; a secret pasted into it would be too.
  const secretWaits = canInteract && requests.some((request) => request.status === 'pending' && request.answerable
    && (request.kind === 'secret' || request.questions?.some((question) => question.secret)))
  const sendKind = declines ? 'answer' : conversation.sendMode
  const send = (kind: ExecutorSessionActionBody['kind']) => {
    const id = crypto.randomUUID()
    if (kind === 'answer' && declines) {
      remember(declines.id, { decision: 'decline' })
      action.submit({ answer: { decision: 'decline', feedback: message, requestId: declines.id }, id, kind },
        () => setMessage(''))
      return
    }
    action.submit({ id, kind, ...(kind === 'interrupt' ? {} : { message }) }, () => setMessage(''))
  }
  const describe = (state: SessionDeliveryState) =>
    submitted?.kind === 'answer' ? t(`request.delivery.${state}`, { computer: computerLabel, program })
      : t(state === 'accepted' && submitted?.kind === 'interrupt' ? 'chat.interruptRequested' : `chat.delivery.${state}`,
        { computer: computerLabel })
  const describeRefusal = (code: string) => submitted?.kind === 'answer'
    ? t(`request.refusal.${answerRefusalKey(code)}`, { computer: computerLabel, program })
    : t('chat.delivery.failed', { computer: computerLabel })
  const sentText = submitted?.message ?? submitted?.answer?.feedback
  const blocked = busy || !online || action.unconfirmed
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
    {!conversation.messages.length && !requests.length
      ? <p className="text-sm text-[color:var(--tx2)]">{t('chat.empty')}</p> : null}
    <ExecutorSessionRequests requests={requests} context={{
      answered, canInteract, computer: computerLabel, executorId, onAnswered: remember, onRefused: refused, online,
      program, sessionId,
    }} />
    <ExecutorSessionDelivery action={action} describe={describe} describeRefusal={describeRefusal} extra={(state) => <>
      {sentText ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{sentText}</p> : null}
      {state === 'failed' && sentText ? <button type="button"
        className="admin-button admin-button-secondary ml-2"
        onClick={() => setMessage(sentText)}>{t('chat.restore')}</button> : null}
    </>} />
    {canInteract && (sendKind || conversation.canInterrupt) ? <form className="grid gap-2"
      data-session-composer="true" data-session-action-blocked={blocked ? 'true' : 'false'}
      onSubmit={(event) => {
      event.preventDefault()
      if (sendKind && message.trim() && !blocked) send(sendKind)
    }}>
      {sendKind ? <FormField label={t('chat.message')}>
        <Textarea value={message} maxLength={declines ? 8_000 : 32_000} rows={3} disabled={blocked}
          placeholder={declines ? t('chat.declinePlaceholder', { program }) : undefined}
          onChange={(event) => setMessage(event.target.value)} />
      </FormField> : null}
      <div className="flex flex-wrap gap-2">
        {sendKind ? <button type="submit" className="admin-button admin-button-primary"
          disabled={blocked || !message.trim()}>{t(declines ? 'chat.declineSend' : `chat.send.${sendKind}`)}</button> : null}
        {conversation.canInterrupt ? <button type="button" className="admin-button admin-button-secondary"
          disabled={blocked} onClick={() => send('interrupt')}>{t('chat.interrupt')}</button> : null}
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {!online ? t('chat.offlineHint', { computer: computerLabel })
          : declines ? t('chat.hint.decline', { program }) : t(`chat.hint.${conversation.sendMode ?? 'managed'}`)}
        {secretWaits ? ` ${t('chat.hint.secret')}` : ''}</p>
    </form> : <p className="text-sm text-[color:var(--tx2)]">{t(canInteract ? 'chat.unavailable' : 'chat.readOnly', { computer: computerLabel })}</p>}
  </section>
}
