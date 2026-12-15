import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useId, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeepWaterBriefMessageView, DeepWaterBriefView } from '@nessie/schemas'
import { DeepWaterBriefMessageSchema } from '@nessie/schemas'
import { useActorNames } from '../../shared/ActorName'
import { Textarea } from '../../shared/FormControls'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { BriefOpenQuestions } from './BriefOpenQuestions'
import { pendingActionCopy } from './deep-water-text'
import { useElapsed } from './useElapsed'

/**
 * The conversation with DeepWater's research planner (overview §1 goal 2). The
 * planner's reply arrives whole — there is no token streaming in this release
 * (amendments-fable F8) — so while it works the dialog says so, with how long
 * it has been at it. A planner that could not answer says why, and a person
 * can send the words it failed on again (`sendAgainMessage`); its open
 * questions offer one-tap answers.
 */

const plainText = (text: string) => text

const MessageRow = ({
  message,
  meUserId,
  plannerName,
  resolveName,
}: {
  message: DeepWaterBriefMessageView
  meUserId: string
  plannerName: string
  resolveName: (kind: 'user' | 'agent', id: string) => string
}) => {
  const { t } = useTranslation('deepWater')
  if (message.author.kind === 'event') {
    return <p className="text-center text-xs italic text-[color:var(--tx3)]">{message.content}</p>
  }
  const author = message.author.kind === 'planner'
    ? plannerName
    : message.author.kind === 'person'
      ? message.author.userId === meUserId ? t('common.you') : resolveName('user', message.author.userId)
      : resolveName('agent', message.author.agentId)
  return (
    <div
      className={[
        'flex min-w-0 flex-col gap-1 border-b border-[color:var(--sep)] py-3 text-sm',
        'bg-[color:var(--panel)] [overflow-wrap:anywhere]',
      ].join(' ')}
      data-author={message.author.kind}
    >
      <span className="text-xs font-semibold text-[color:var(--tx2)]">{author}</span>
      {message.author.kind === 'person' ? (
        <p className="whitespace-pre-wrap text-[color:var(--tx)]">{message.content}</p>
      ) : (
        <div className="text-[color:var(--tx)]">
          <MessageMarkdown allowRemoteImages={false} renderInlineText={plainText}>
            {message.content}
          </MessageMarkdown>
        </div>
      )}
    </div>
  )
}

export type BriefConversationProps = {
  brief: DeepWaterBriefView
  /** The person may type (their own drafting brief), even while the planner works. */
  canCompose: boolean
  /** The server accepts a reply now. */
  canSend: boolean
  error: string | null
  meUserId: string
  message: string
  onMessageChange: (message: string) => void
  onSend: (message: string) => void
  /** The words Send again sends after the planner could not answer; null when they are not known. */
  sendAgain: string | null
  sending: boolean
}

export const BriefConversation = ({
  brief,
  canCompose,
  canSend,
  error,
  meUserId,
  message,
  onMessageChange,
  onSend,
  sendAgain,
  sending,
}: BriefConversationProps) => {
  const { t } = useTranslation('deepWater')
  const replyId = useId()
  const resolveActor = useActorNames()
  const resolveName = (kind: 'user' | 'agent', id: string) => resolveActor(kind, id).name
  const turn = brief.plannerTurn
  const replying = brief.status === 'drafting' && turn.status === 'replying'
  const elapsed = useElapsed(replying ? turn.since : null)
  const ready = canCompose && canSend && !replying && !sending
  const valid = DeepWaterBriefMessageSchema.safeParse(message).success

  const send = (text: string) => {
    if (ready && DeepWaterBriefMessageSchema.safeParse(text).success) onSend(text.trim())
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      send(message)
    }
  }

  return (
    <section aria-label={t('conversation.title')}
      className="flex min-h-0 min-w-0 flex-col gap-3" data-testid="research-brief-conversation">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('conversation.title')}</h3>
      <div aria-label={t('conversation.title')} role="region" tabIndex={0}
        className="flex max-h-[22rem] min-h-[8rem] flex-col gap-2 overflow-y-auto pr-1">
        {brief.status === 'drafting' && brief.messages.length === 0 && !replying ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('conversation.plannerIntro', { planner: brief.planner.displayName })}
          </p>
        ) : null}
        <VirtualTranscript items={brief.messages} scopeKey={brief.id} gap={8}
          itemKey={(entry) => entry.id} renderItem={(entry) => (
          <MessageRow
            key={entry.id}
            message={entry}
            meUserId={meUserId}
            plannerName={brief.planner.displayName}
            resolveName={resolveName}
          />
        )} footer={replying ? (
          <p className="text-sm text-[color:var(--tx2)]" data-testid="research-brief-replying" role="status">
            {t('conversation.replying', { planner: brief.planner.displayName })}
            {elapsed ? <span aria-hidden="true" className="ml-1 tabular-nums text-[color:var(--tx3)]">{elapsed}</span> : null}
          </p>
        ) : undefined} />
      </div>

      <div aria-live="polite" className="sr-only">{brief.messages.at(-1)?.content ?? ''}</div>
      {turn.status === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--danger-text)]" role="alert">
          <span>{t('conversation.plannerFailed')}</span>
          {turn.retryable && canCompose && sendAgain !== null ? (
            <button
              className="admin-button admin-button-secondary min-h-11!"
              disabled={!ready}
              onClick={() => send(sendAgain)}
              type="button"
            >
              {t('conversation.sendAgain')}
            </button>
          ) : null}
          {turn.retryable && canCompose && sendAgain === null ? (
            <span className="text-[color:var(--tx2)]">{t('conversation.writeAgain')}</span>
          ) : null}
        </div>
      ) : null}
      {/* A cancel that did not go through is said beside Cancel (`cancelFailure`), not here. */}
      {brief.pendingAction?.error && brief.pendingAction.kind !== 'cancel' ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {pendingActionCopy(brief.pendingAction.error.code)}
        </p>
      ) : null}

      <BriefOpenQuestions canAnswer={canCompose && ready} onAnswer={send} questions={brief.openQuestions} />

      {canCompose ? (
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium text-[color:var(--tx)]" htmlFor={replyId}>
            {t('conversation.replyTo', { planner: brief.planner.displayName })}
          </label>
          <Textarea
            id={replyId}
            aria-label={t('conversation.replyTo', { planner: brief.planner.displayName })}
            className="min-h-20"
            maxLength={20_000}
            onChange={(event) => onMessageChange(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t('conversation.placeholder')}
            value={message}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              className="admin-button admin-button-secondary min-h-11!"
              disabled={!ready}
              onClick={() => send(t('plans.suggest'))}
              type="button"
            >
              {t('plans.suggest')}
            </button>
            <span className="text-xs text-[color:var(--tx3)]">
              {replying ? t('conversation.sendWhenReplied', { planner: brief.planner.displayName }) : null}
            </span>
            <button
              className="admin-button admin-button-secondary min-h-11!"
              disabled={!ready || !valid}
              onClick={() => send(message)}
              type="button"
            >
              {sending ? t('common.sending') : t('common.send')}
            </button>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </section>
  )
}
