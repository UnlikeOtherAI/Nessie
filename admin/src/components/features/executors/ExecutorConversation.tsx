import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionConversation, ExecutorSessionActionBody } from '@nessie/schemas'
import { useTrackedSessionAction } from '../../../facades/executors/session-actions'
import {
  emptySessionComposerDraft, reviveSessionComposerDraft, sessionComposerDraftIsEmpty, sessionComposerIdentity,
} from '../../../facades/executors/t3-session/composer-draft'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { Notice } from '../../primitives/Notice'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import {
  answeredHere, answerRefusalKey, approvalDeclinedByMessage, type LocalAnswer,
} from '../../../lib/executor-session-requests'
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
  const draft = useDraft(canInteract ? draftKey('coding-session', sessionComposerIdentity(executorId, sessionId)) : null, {
    initial: emptySessionComposerDraft, isEmpty: sessionComposerDraftIsEmpty, revive: reviveSessionComposerDraft,
  })
  const message = draft.draft.text
  const setMessage = (text: string) => draft.setDraft((current) => ({ ...current, text }))
  const [saveFailed, setSaveFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const sending = useRef(false)
  const [answered, setAnswered] = useState<Record<string, LocalAnswer>>({})
  const remember = (requestId: string, answer: LocalAnswer) =>
    setAnswered((current) => ({ ...current, [requestId]: answer }))
  const refused = (body: ExecutorSessionActionBody) => {
    if (body.answer) remember(body.answer.requestId, { kind: 'refused' })
    draft.setDraft((current) => current.attempt?.body.id === body.id ? { text: current.text } : current)
  }
  const received = () => {
    draft.setDraft((current) => ({
      text: current.attempt?.body.kind === 'interrupt' ? current.text : '',
      ...(current.attempt ? { attempt: { ...current.attempt, received: true } } : {}),
    }))
    void draft.flush()
  }
  const action = useTrackedSessionAction(executorId, sessionId, refused,
    canInteract && draft.restored && !saving ? draft.draft.attempt : undefined, received)
  const settledId = action.outcome?.state === 'accepted' || action.outcome?.state === 'failed' ? action.outcome.id : null
  const { setDraft } = draft
  useEffect(() => {
    if (!settledId) return
    setDraft((current) => current.attempt?.body.id === settledId ? { text: current.text } : current)
  }, [settledId, setDraft])
  const { busy, submitted } = action
  const requests = conversation.requests ?? []
  // An approval answered from its card is not declined a second time here.
  const declines = canInteract
    ? approvalDeclinedByMessage(requests.filter((request) => !answeredHere(answered[request.id]))) : null
  // A message is part of the conversation; a secret pasted into it would be too.
  const secretWaits = canInteract && requests.some((request) => request.status === 'pending' && request.answerable
    && (request.kind === 'secret' || request.questions?.some((question) => question.secret)))
  const sendKind = declines ? 'answer' : conversation.sendMode
  const send = async (kind: ExecutorSessionActionBody['kind']) => {
    if (sending.current || draft.readDraft().attempt) return
    sending.current = true
    setSaving(true)
    setSaveFailed(false)
    const id = crypto.randomUUID()
    if (kind === 'answer') {
      if (declines) {
        remember(declines.id, { decision: 'decline' })
        action.submit({ answer: { decision: 'decline', feedback: message, requestId: declines.id }, id, kind },
          () => draft.clear())
      }
      sending.current = false
      setSaving(false)
      return
    }
    const body = { id, kind, ...(kind === 'interrupt' ? {} : { message }) }
    draft.setDraft((current) => ({ ...current, attempt: { body, received: false } }))
    try {
      // Preserve the exact command before I/O. Reload must never allocate a second send.
      await draft.flush({ requireLocal: true })
      action.submit(body, received)
    } catch {
      draft.setDraft((current) => ({ text: current.text }))
      setSaveFailed(true)
    } finally {
      sending.current = false
      setSaving(false)
    }
  }
  const describe = (state: SessionDeliveryState) =>
    submitted?.kind === 'answer' ? t(`request.delivery.${state}`, { computer: computerLabel, program })
      : t(state === 'accepted' && submitted?.kind === 'interrupt' ? 'chat.interruptRequested' : `chat.delivery.${state}`,
        { computer: computerLabel })
  const describeRefusal = (code: string) => submitted?.kind === 'answer'
    ? t(`request.refusal.${answerRefusalKey(code)}`, { computer: computerLabel, program })
    : t('chat.delivery.failed', { computer: computerLabel })
  const sentText = submitted?.message ?? submitted?.answer?.feedback
  const draftBlocked = busy || saving || action.unconfirmed || Boolean(draft.draft.attempt)
  const blocked = draftBlocked || !online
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
      {state === 'outcome_unknown' || state === 'expired' ? <button type="button"
        className="admin-button admin-button-secondary ml-2"
        onClick={action.refetchStatus}>{t('detail.checkDelivery')}</button> : null}
    </>} />
    {saveFailed ? <Notice role="alert" tone="warning">{t('detail.draftNotSaved')}</Notice> : null}
    {canInteract && (sendKind || conversation.canInterrupt) ? <form className="grid gap-2"
      data-session-composer="true" data-session-action-blocked={blocked ? 'true' : 'false'}
      onSubmit={(event) => {
      event.preventDefault()
      if (sendKind && message.trim() && !blocked) void send(sendKind)
    }}>
      {sendKind ? <FormField label={t('chat.message')}>
        <Textarea value={message} maxLength={declines ? 8_000 : 32_000} rows={3} disabled={draftBlocked}
          placeholder={declines ? t('chat.declinePlaceholder', { program }) : undefined}
          onChange={(event) => setMessage(event.target.value)} />
      </FormField> : null}
      <div className="flex flex-wrap gap-2">
        {sendKind ? <button type="submit" className="admin-button admin-button-primary"
          disabled={blocked || !message.trim()}>{t(declines ? 'chat.declineSend' : `chat.send.${sendKind}`)}</button> : null}
        {conversation.canInterrupt ? <button type="button" className="admin-button admin-button-secondary"
          disabled={blocked} onClick={() => void send('interrupt')}>{t('chat.interrupt')}</button> : null}
      </div>
      <p className="text-xs text-[color:var(--tx3)]">
        {!online ? t('chat.offlineHint', { computer: computerLabel })
          : declines ? t('chat.hint.decline', { program }) : t(`chat.hint.${conversation.sendMode ?? 'managed'}`)}
        {secretWaits ? ` ${t('chat.hint.secret')}` : ''}</p>
    </form> : <p className="text-sm text-[color:var(--tx2)]">{t(canInteract ? 'chat.unavailable' : 'chat.readOnly', { computer: computerLabel })}</p>}
  </section>
}
