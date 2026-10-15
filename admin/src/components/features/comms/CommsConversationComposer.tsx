import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { BookText } from 'lucide-react'
import { Link } from 'react-router-dom'
import type {
  CommsContactLanguagePolicy,
  CommsConversationDetail,
  CommsEmailDraft,
  CommsMessage,
  CommsReplyTranslationSource,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../primitives/TabBar'
import type { PopoverAnchorRect } from '../../overlays/placePopover'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import { CommsEmailDraftDialog } from './CommsEmailDraftDialog'
import { CommsReplyTranslationDialog } from './CommsReplyTranslationDialog'
import { useCommsEmailDraft } from '../../../facades/comms/email-draft'
import { useCommsEndpoints, useCommsMutation } from '../../../facades/comms/hooks'
import { useCommsMetaStatus } from '../../../facades/comms/meta'
import { textareaCaretRect } from '../../../lib/textarea-caret'
import { CommsComposerSender } from './CommsComposerSender'
import { CommsAttachButton, useCommsReplyFiles } from './CommsComposerFiles'
import { providerSendsFiles } from './reply-files'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { SmsReplyUnavailable, SmsSegmentEstimate } from './SmsSegmentEstimate'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'
import { CommsReplyWindowLine, CommsWindowClosedNotice } from './CommsReplyContext'
import { isMetaProvider } from './provider-names'
import { classifyReplyFailure, type ReplyFailure } from './reply-failure'
import { isReplyWindowClosed, measureReply } from './reply-window'
import { typingAllowed } from './customer-typing'
import { useCustomerTyping } from './useCustomerTyping'
import { SavedReplyPicker, type SavedReplyKeyboard } from './SavedReplyPicker'
import { SaveAsReply } from './SaveAsReply'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { activeSlashToken, replaceSlashToken, slashTokenAt, type SlashToken } from './slash-token'
import {
  beginReply,
  emptyReplyDraft,
  replyRequest,
  resetRejectedReply,
  retryFailedReply,
  reviveReplyDraft,
  settleReply,
  type ReplyDelivery,
  type ReplyDraft,
} from './reply-draft-state'

type ComposerMode = 'reply' | 'note'
type ComposerError = { message: string; endpointId: string | null; billingRecovery?: boolean }

/** The window line counts down without a request: re-read the clock every 30 seconds. */
const WINDOW_TICK_MS = 30_000

const useNow = (intervalMs: number): Date => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

/** The editor grows from one line to eight, then scrolls. */
const EDITOR_MAX_LINES = 8

const latestInbound = (messages: CommsMessage[], streamId: string): CommsMessage | undefined =>
  messages.filter((message) => message.kind === 'inbound' && message.streamId === streamId)
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || right.id.localeCompare(left.id))[0]

/**
 * The reply card (docs/plans/2026-09-28-comms/inbox.md §5): Reply and
 * Internal note as tabs on one composer, who the reply goes out as and to,
 * `/` for saved replies, and the delivery of a sent reply on one line
 * beneath it. Notes never enter the outbound queue. On Facebook and
 * Instagram it also says until when Meta allows a reply, counts what the
 * server counts, and offers only a note once every window has closed.
 */
export const CommsConversationComposer = ({
  clientLanguagePolicy,
  conversation,
  messages,
  translation,
}: {
  clientLanguagePolicy: CommsContactLanguagePolicy | null
  conversation: CommsConversationDetail['conversation']
  messages: CommsMessage[]
  translation?: CommsConversationDetail['translation']
}) => {
  const { t, i18n } = useTranslation('comms')
  const mutation = useCommsMutation(conversation.id)
  const emailDraft = useCommsEmailDraft(conversation.id)
  const endpoints = useCommsEndpoints()
  const now = useNow(WINDOW_TICK_MS)
  const hasMetaStream = conversation.streams.some((stream) => isMetaProvider(stream.provider))
  const metaStatus = useCommsMetaStatus(hasMetaStream)
  // Null until the person picks a tab: the card then opens on Reply whenever
  // a reply is possible — including the moment they take over or claim.
  const [chosenMode, setMode] = useState<ComposerMode | null>(null)
  const [streamChoice, setStreamChoice] = useState('')
  const [error, setError] = useState<ComposerError | null>(null)
  const [notice, setNotice] = useState('')
  const [emailOpen, setEmailOpen] = useState(false)
  const [translationOpen, setTranslationOpen] = useState(false)
  const editor = useRef<HTMLTextAreaElement | null>(null)
  const pickerButton = useRef<HTMLButtonElement | null>(null)
  const pickerKeys = useRef<SavedReplyKeyboard | null>(null)
  const [sendSlot, sendWidth] = useSendSlotWidth()
  const [picker, setPicker] = useState<'slash' | 'button' | null>(null)
  const [slash, setSlash] = useState<{ token: SlashToken; rect: PopoverAnchorRect } | null>(null)
  const [dismissedSlash, setDismissedSlash] = useState<number | null>(null)
  const noteDraft = useDraft(draftKey('comms-note', `${conversation.id}:${conversation.endpointId}`), {
    initial: '',
    local: { debounceMs: 300 },
    isEmpty: (value) => value.trim().length === 0,
    revive: (value) => typeof value === 'string' ? value : null,
  })
  const [initialReply] = useState<ReplyDraft>(emptyReplyDraft)
  const replyDraft = useDraft(draftKey('comms-reply', `${conversation.id}:${conversation.endpointId}`), {
    initial: initialReply,
    local: { debounceMs: 300 },
    isEmpty: (value) => value.body.trim().length === 0 && !value.submitted
      && !value.attachments?.length && !value.aiEmail,
    revive: reviveReplyDraft,
  })
  const files = useCommsReplyFiles(replyDraft)
  const allEndpoints = endpoints.data?.endpoints ?? []
  const submittedReply = replyDraft.draft.submitted
  const savedCreditRefusal = messages.some((message) => message.kind === 'outbound'
    && message.deliveryState === 'failed' && message.deliveryErrorCode === 'BILLING_SMS_INSUFFICIENT_CREDITS')
  const answerable = conversation.streams.filter((stream) =>
    allEndpoints.some((endpoint) => endpoint.id === stream.endpointId && endpoint.canReply))
  // A stream whose reply window has passed takes no reply until the customer
  // writes again; a reply already submitted keeps its stream to report on it.
  const replyStreams = answerable.filter((stream) => !isReplyWindowClosed(stream.replyWindow, now))
  const closedStream = replyStreams.length === 0 && !submittedReply ? answerable[0] : undefined
  const selectedStream = replyStreams.find((stream) => stream.id === streamChoice)
    ?? [...replyStreams].sort((left, right) => {
      const leftDate = latestInbound(messages, left.id)?.occurredAt ?? ''
      const rightDate = latestInbound(messages, right.id)?.occurredAt ?? ''
      return rightDate.localeCompare(leftDate)
    })[0]
  const displayStream = replyDraft.draft.submitted
    ? conversation.streams.find((stream) => stream.id === replyDraft.draft.submitted?.streamId)
    : selectedStream
  const selectedEndpoint = allEndpoints.find((endpoint) => endpoint.id === selectedStream?.endpointId)
  const replyTo = selectedStream ? latestInbound(messages, selectedStream.id) : undefined
  const canReply = conversation.permissions.canReply && (replyStreams.length > 0 || Boolean(submittedReply))
  const canNote = conversation.permissions.canNote
  const activeMode = (chosenMode ?? 'reply') === 'reply' && canReply ? 'reply' : 'note'
  const submitted = Boolean(submittedReply)
  const usage = activeMode === 'reply' && displayStream
    ? measureReply(replyDraft.draft.body.trim(), displayStream.replyLimit, i18n.language)
    : null
  const fail = (failure: ReplyFailure) => setError({
    message: t(`reader.${failure.message}`),
    endpointId: failure.channelLink ? displayStream?.endpointId ?? null : null,
    billingRecovery: failure.billingRecovery,
  })
  const savedReplies = activeMode === 'reply' && selectedEndpoint ? selectedEndpoint.teamId : ''
  // A Facebook or Instagram customer sees the person typing; never an agent, never a note.
  const typing = useCustomerTyping(conversation.id,
    activeMode === 'reply' && !submitted && typingAllowed(selectedStream, now) ? selectedStream.id : null)
  const body = activeMode === 'reply' ? replyDraft.draft.body : noteDraft.draft
  // Files go out on email and Facebook only; elsewhere there is no paperclip.
  const sendsFiles = activeMode === 'reply' && providerSendsFiles(displayStream?.provider)
  const replyFiles = sendsFiles ? files.attachmentIds : []
  const filesNotReady = sendsFiles && (files.isUploading || files.staged.some((file) => file.status === 'error'))

  useLayoutEffect(() => {
    const element = editor.current
    if (!element) return
    const style = window.getComputedStyle(element)
    const lineHeight = parseFloat(style.lineHeight) || 20
    const chrome = element.offsetHeight - element.clientHeight
      + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, lineHeight * EDITOR_MAX_LINES + chrome)}px`
  }, [body, activeMode])

  /** Read the `/` token under the caret after every edit or caret move. */
  const readSlash = (element: HTMLTextAreaElement) => {
    if (!savedReplies || submitted) return
    const caret = element.selectionStart
    if (!slashTokenAt(element.value, caret)) setDismissedSlash(null)
    const token = activeSlashToken(element.value, caret, dismissedSlash)
    if (token) {
      setSlash({ token, rect: textareaCaretRect(element, token.start) })
      setPicker('slash')
    } else if (picker === 'slash') {
      setSlash(null)
      setPicker(null)
    }
  }
  const closePicker = () => {
    if (picker === 'slash' && slash) setDismissedSlash(slash.token.start)
    setPicker(null)
    setSlash(null)
  }
  const insertReply = (reply: string) => {
    const current = replyDraft.draft
    if (current.submitted) return
    if (picker === 'slash' && slash && current.body.slice(slash.token.start, slash.token.start + 1) === '/') {
      const next = replaceSlashToken(current.body, slash.token, reply)
      replyDraft.setDraft({ ...current, body: next.text })
      window.requestAnimationFrame(() => {
        editor.current?.focus()
        editor.current?.setSelectionRange(next.caret, next.caret)
      })
    } else {
      replyDraft.setDraft({ ...current, body: [current.body.trim(), reply].filter(Boolean).join('\n\n') })
      window.requestAnimationFrame(() => editor.current?.focus())
    }
    setPicker(null)
    setSlash(null)
  }

  const replyOutcome = (result: { deliveryState: string }) => {
    if (result.deliveryState === 'sent') {
      replyDraft.clear(emptyReplyDraft())
      files.clearStaged()
      setNotice(t('reader.replySent'))
    } else {
      replyDraft.setDraft((current) => settleReply(current, result.deliveryState as ReplyDelivery))
      setNotice(t(`reader.delivery.${result.deliveryState}`))
    }
  }

  const submit = async (
    event?: FormEvent,
    aiEmail?: CommsEmailDraft,
    translated?: { body: string; source: CommsReplyTranslationSource },
  ) => {
    event?.preventDefault()
    if (aiEmail && (!canReply || activeMode !== 'reply')) return
    setError(null)
    setNotice('')
    if (activeMode === 'note') {
      const note = noteDraft.draft.trim()
      if (!note) return
      try {
        await mutation.note.mutateAsync(note)
        noteDraft.clear()
      } catch { setError({ message: t('reader.actionError'), endpointId: null }) }
      return
    }
    const reply = translated?.body ?? aiEmail?.body ?? replyDraft.draft.body
    if ((!reply.trim() && replyFiles.length === 0) || filesNotReady || emailDraft.isPending) return
    const replyUsage = selectedStream
      ? measureReply(reply.trim(), selectedStream.replyLimit, i18n.language) : null
    if (replyUsage?.over) {
      setError({ message: t('composer.tooLong'), endpointId: null })
      return
    }
    if (!selectedStream || !replyTo || replyDraft.draft.submitted) return
    const started = beginReply({ ...replyDraft.draft, body: reply, aiEmail: undefined }, {
      body: reply,
      attachmentIds: replyFiles,
      expectedRevision: aiEmail?.expectedRevision ?? conversation.revision,
      expectedSendFenceRevision: aiEmail?.expectedSendFenceRevision ?? conversation.sendFenceRevision,
      streamId: aiEmail?.streamId ?? selectedStream.id,
      inReplyToMessageId: aiEmail?.inReplyToMessageId ?? replyTo.id,
      ...(translated ? { translationSource: translated.source } : {}),
    })
    replyDraft.setDraft(started)
    setEmailOpen(false)
    setTranslationOpen(false)
    typing.stop()
    try {
      await replyDraft.flush()
      replyOutcome(await mutation.reply.mutateAsync(replyRequest(started.submitted!)))
    } catch (cause) {
      // Each code the reply route documents has its own sentence
      // (`reply-failure.ts`), matched before the generic status branches.
      const failure = classifyReplyFailure(cause)
      replyDraft.setDraft(failure.draft === 'reset' ? resetRejectedReply(started) : settleReply(started, failure.draft))
      await replyDraft.flush()
      fail(failure)
    }
  }

  const prepareEmail = () => {
    if (!selectedStream || selectedStream.provider !== 'email' || !replyTo || submitted
      || emailDraft.isPending || mutation.reply.isPending || filesNotReady) return
    setError(null)
    setNotice('')
    closePicker()
    if (replyDraft.draft.aiEmail) { setEmailOpen(true); return }
    emailDraft.mutate({ body: replyDraft.draft.body,
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
      streamId: selectedStream.id, inReplyToMessageId: replyTo.id }, {
      onSuccess: (prepared) => {
        replyDraft.setDraft((current) => ({ ...current, aiEmail: prepared }))
        void replyDraft.flush()
        setEmailOpen(true)
      },
      onError: (cause) => {
        const failure = classifyReplyFailure(cause)
        const message = failure.message === 'deliveryUnknown' || failure.message === 'replyError'
          ? t('composer.aiEmailError') : t(`reader.${failure.message}`)
        setError({ message, endpointId: null, billingRecovery: failure.billingRecovery })
      },
    })
  }

  const checkDelivery = async () => {
    const pending = replyDraft.draft.submitted
    if (!pending) return
    setError(null)
    setNotice('')
    try {
      replyOutcome(await mutation.reply.mutateAsync(replyRequest(pending)))
    } catch (cause) {
      // A replay reports what it finds; only a definite refusal ends the send.
      const failure = classifyReplyFailure(cause)
      if (failure.draft === 'failed') {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'failed'))
        fail(failure)
      } else {
        replyDraft.setDraft(settleReply(replyDraft.draft, 'delivery_unknown'))
        setError({ message: t('reader.deliveryUnknown'), endpointId: null })
      }
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker === 'slash' && pickerKeys.current?.handleKey(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    }
  }

  if (!canNote && !canReply) return null
  const sendDisabled = activeMode === 'reply'
    ? (!replyDraft.draft.body.trim() && replyFiles.length === 0) || filesNotReady
      || !replyTo || mutation.reply.isPending || submitted || Boolean(usage?.over)
      || emailDraft.isPending
    : !noteDraft.draft.trim() || mutation.note.isPending
  return (
    <div className="shrink-0 bg-[color:var(--main)] px-[var(--page-gutter)] pb-3 pt-2">
      {closedStream && conversation.permissions.canReply ? (
        <CommsWindowClosedNotice
          extendedWindow={hasMetaStream && metaStatus.data?.humanAgentWindow === true}
          stream={closedStream}
        />
      ) : null}
      {activeMode === 'reply' && displayStream ? <CommsReplyWindowLine now={now} stream={displayStream} /> : null}
      {activeMode === 'reply' && displayStream?.provider === 'sms' ? <SmsSegmentEstimate body={body} /> : null}
      {!canReply && canNote && conversation.streams.some((stream) => stream.provider === 'sms')
        ? <SmsReplyUnavailable /> : null}
      <ComposerShell className={`comms-compose${activeMode === 'reply' && selectedStream?.provider === 'email' ? ' comms-compose-email' : ''}`}
        expandedByContent={Boolean(body.trim()) || picker !== null || (sendsFiles && files.staged.length > 0)}
        onSubmit={(event) => void submit(event)} sendWidth={sendWidth} tone={activeMode === 'note' ? 'note' : undefined}>
        <div className="comms-compose-head">
          {canNote && canReply ? (
            <div className="shrink-0"><TabBar
              ariaLabel={t('reader.composerMode')}
              collapse="never"
              items={[{ label: t('reader.reply'), value: 'reply' }, { label: t('reader.internalNote'), value: 'note' }]}
              onChange={(next) => { closePicker(); setMode(next) }}
              size="sm"
              value={activeMode}
            /></div>
          ) : <span className="comms-compose-mode">
            {activeMode === 'reply' ? t('reader.reply') : t('reader.internalNote')}
          </span>}
          {activeMode === 'reply' ? (
            <CommsComposerSender
              displayStream={displayStream}
              endpoints={allEndpoints}
              locked={submitted || emailDraft.isPending}
              onChoose={(next) => {
                setStreamChoice(next)
                replyDraft.setDraft((current) => ({ ...current, aiEmail: undefined }))
              }}
              selectedStream={selectedStream}
              streams={replyStreams}
              topic={conversation.topic}
            />
          ) : null}
        </div>
        <textarea
          aria-label={activeMode === 'reply' ? t('reader.reply') : t('reader.internalNote')}
          className="comms-compose-editor"
          disabled={activeMode === 'reply' && (submitted || emailDraft.isPending)}
          onChange={(event) => {
            setNotice('')
            if (activeMode === 'reply') {
              replyDraft.setDraft({ ...replyDraft.draft, body: event.target.value, aiEmail: undefined })
              typing.edited(event.target.value)
            } else noteDraft.setDraft(event.target.value)
            readSlash(event.target)
          }}
          onClick={(event) => readSlash(event.currentTarget)}
          onKeyDown={onKeyDown}
          onKeyUp={(event) => {
            if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') readSlash(event.currentTarget)
          }}
          placeholder={activeMode === 'note' ? t('reader.notePlaceholder')
            : savedReplies ? t('composer.replyPlaceholderSlash') : t('reader.replyPlaceholder')}
          ref={editor}
          rows={1}
          value={body}
        />
        {sendsFiles ? <ComposerAttachments attachments={files} /> : null}
        <div className="admin-compose-bar gap-1">
          {activeMode === 'reply' ? (
            <>
              {sendsFiles ? <CommsAttachButton disabled={submitted || mutation.reply.isPending} files={files} /> : null}
              {savedReplies ? (
                <button
                  aria-expanded={picker === 'button'}
                  aria-label={t('composer.savedReplies')}
                  className="comms-icon-button"
                  disabled={submitted || mutation.reply.isPending}
                  onClick={() => setPicker((current) => current === 'button' ? null : 'button')}
                  ref={pickerButton}
                  title={t('composer.savedReplies')}
                  type="button"
                >
                  <BookText aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                </button>
              ) : null}
              {savedReplies ? (
                <SaveAsReply body={replyDraft.draft.body} disabled={submitted || mutation.reply.isPending}
                  teamId={savedReplies} />
              ) : null}
              {!displayStream ? <span className="comms-compose-hint">{t('reader.noReplyTarget')}</span> : null}
            </>
          ) : <span className="comms-compose-hint">{t('composer.noteHint')}</span>}
          {usage?.visible ? (
            <span
              className={`ml-auto shrink-0 text-xs tabular-nums ${usage.over
                ? 'font-semibold text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]'}`}
              data-testid="reply-counter"
            >
              {t('composer.counter', { used: usage.usedLabel, max: usage.maxLabel })}
            </span>
          ) : null}
        </div>
        <div className="admin-compose-send-slot" ref={sendSlot}>
          {activeMode === 'reply' && selectedStream?.provider === 'email' ? (
            <button className="admin-button admin-button-secondary admin-button-compact comms-compose-ai-email"
              disabled={submitted || emailDraft.isPending || mutation.reply.isPending || !replyTo || filesNotReady}
              onClick={() => void prepareEmail()} type="button">
              {emailDraft.isPending ? t('composer.aiEmailPreparing') : t('composer.aiEmail')}
            </button>
          ) : null}
          {activeMode === 'reply' && translation?.available
            && clientLanguagePolicy && clientLanguagePolicy.languages.length > 0 ? (
              <button className="admin-button admin-button-secondary admin-button-compact"
                disabled={submitted || mutation.reply.isPending || !replyTo || !body.trim() || filesNotReady}
                onClick={() => setTranslationOpen(true)} type="button">
                {t('translation.translateReply')}
              </button>
            ) : null}
          <button className="admin-compose-send comms-compose-send" disabled={sendDisabled} type="submit">
            {activeMode === 'reply'
              ? t(selectedStream?.provider === 'email' ? 'composer.sendAsIs' : 'composer.send') : t('reader.addNote')}
          </button>
        </div>
      </ComposerShell>
      <CommsEmailDraftDialog draft={replyDraft} open={emailOpen && canReply}
        pending={mutation.reply.isPending || filesNotReady} error={error?.message ?? null}
        attachments={sendsFiles ? <ComposerAttachments attachments={files} /> : null}
        onClose={() => setEmailOpen(false)} onSend={(email) => void submit(undefined, email)} />
      <CommsReplyTranslationDialog
        body={replyDraft.draft.body}
        conversationId={conversation.id}
        languages={clientLanguagePolicy?.languages ?? []}
        onClose={() => setTranslationOpen(false)}
        onSend={(translated) => void submit(undefined, undefined, translated)}
        open={translationOpen && canReply}
        pending={mutation.reply.isPending || filesNotReady}
        preferredLanguage={clientLanguagePolicy?.preferredLanguage ?? null}
      />
      {savedReplies ? (
        <SavedReplyPicker
          anchorRect={picker === 'slash' ? slash?.rect ?? null : null}
          anchorRef={picker === 'slash' ? editor : pickerButton}
          keyboardRef={pickerKeys}
          onClose={closePicker}
          onSelect={insertReply}
          open={picker !== null}
          query={picker === 'slash' ? slash?.token.query ?? '' : undefined}
          teamId={savedReplies}
        />
      ) : null}
      {activeMode === 'reply' && replyDraft.draft.submitted ? (
        <div className="comms-compose-status">
          <span className="text-[color:var(--tx3)]">
            {t(`reader.delivery.${replyDraft.draft.submitted.deliveryState ?? 'pending'}`)}
          </span>
          {replyDraft.draft.submitted.deliveryState === 'failed' ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => replyDraft.setDraft(retryFailedReply(replyDraft.draft))}
              type="button"
            >
              {t('reader.retryFailed')}
            </button>
          ) : (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={mutation.reply.isPending} onClick={() => void checkDelivery()} type="button">
              {t('reader.checkDelivery')}
            </button>
          )}
        </div>
      ) : null}
      {error?.billingRecovery ? savedCreditRefusal ? null : <BillingRecoveryNotice sms /> : error ? (
        <p role="alert" className="comms-compose-status text-[color:var(--danger-text)]">
          {error.message}
          {error.endpointId ? (
            <>
              {' '}
              <Link className="underline" to={`/comms/accounts/${encodeURIComponent(error.endpointId)}`}>
                {t('reader.openChannel')}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {notice ? <p role="status" className="comms-compose-status text-[color:var(--tx3)]">{notice}</p> : null}
    </div>
  )
}
