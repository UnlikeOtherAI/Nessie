import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type {
  CommsContactLanguagePolicy,
  CommsConversationDetail,
  CommsEmailDraft,
  CommsMessage,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { outboxBodyLimit } from '@nessie/schemas'
import { usePrepareOutbox } from '../../../facades/comms/prepare-outbox'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { outboxItemPath } from './outbox/outbox-model'
import { Icon } from '../../primitives/icons'
import { TabBar } from '../../primitives/TabBar'
import type { PopoverAnchorRect } from '../../overlays/placePopover'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import { CommsEmailDraftDialog } from './CommsEmailDraftDialog'
import { useCommsEmailDraft } from '../../../facades/comms/email-draft'
import { useCommsEndpoints, useCommsMutation } from '../../../facades/comms/hooks'
import { useCommsMetaStatus } from '../../../facades/comms/meta'
import { textareaCaretRect } from '../../../lib/textarea-caret'
import { CommsComposerSender } from './CommsComposerSender'
import { CommsAttachButton, useCommsReplyFiles } from './CommsComposerFiles'
import { providerSendsFiles } from './reply-files'
import { ComposerAttachments } from '../channels/ComposerAttachments'
import { ComposerSignature } from '../email-signatures/ComposerSignature'
import { SmsReplyUnavailable, SmsSegmentEstimate } from './SmsSegmentEstimate'
import { CommsReplyWindowLine, CommsWindowClosedNotice } from './CommsReplyContext'
import { languageName } from './LanguagePicker'
import { CommsReplyStatus, type ComposerError } from './CommsReplyStatus'
import { useReplyTranslation, type OutgoingReply } from './useReplyTranslation'
import { isMetaProvider } from './provider-names'
import { classifyReplyFailure, type ReplyFailure } from './reply-failure'
import { isReplyWindowClosed, measureReply } from './reply-window'
import { typingAllowed } from './customer-typing'
import { useCustomerTyping } from './useCustomerTyping'
import { SavedReplyPicker, type SavedReplyKeyboard } from './SavedReplyPicker'
import { SaveAsReply } from './SaveAsReply'
import { InsertTemplate } from './outreach-templates/InsertTemplate'
import { contactLanguageOf, outreachChannelOf, unresolvedTemplateFields } from './outreach-templates/template-model'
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
 * The reply card (docs/plans/2026-09-28-comms/inbox.md §5): Reply and Note
 * as tabs on one composer, who the reply goes out as and to, `/` for saved
 * replies, and the delivery of a sent reply on one line beneath it. Notes
 * never enter the outbound queue. On Facebook and Instagram it also says
 * until when Meta allows a reply, counts what the server counts, and offers
 * only a note once every window has closed. While the conversation is being
 * translated, Send translates the reply into the client's language as it goes
 * out (`useReplyTranslation`).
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
  const { t: outbox } = useTranslation('commsOutbox')
  const openRoute = useOpenRoute()
  const prepare = usePrepareOutbox(conversation.id)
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
  const [saveOpen, setSaveOpen] = useState(false)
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
  const attempt = replyDraft.draft.outboxAttempt
  const selectedStream = replyStreams.find((stream) => stream.id === (attempt?.streamId ?? streamChoice))
    ?? [...replyStreams].sort((left, right) => {
      const leftDate = latestInbound(messages, left.id)?.occurredAt ?? ''
      const rightDate = latestInbound(messages, right.id)?.occurredAt ?? ''
      return rightDate.localeCompare(leftDate)
    })[0]
  const displayStream = replyDraft.draft.submitted
    ? conversation.streams.find((stream) => stream.id === replyDraft.draft.submitted?.streamId)
    : selectedStream
  const selectedEndpoint = allEndpoints.find((endpoint) => endpoint.id === selectedStream?.endpointId)
  const preparing = Boolean(attempt) || prepare.isPending
  const anchorId = selectedStream?.outboxReplyAnchorId
  const replyToId = selectedStream && (selectedStream.provider === 'email' || selectedStream.provider === 'sms')
    && anchorId !== undefined ? anchorId : selectedStream ? latestInbound(messages, selectedStream.id)?.id : undefined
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
  const templateFields = unresolvedTemplateFields(replyDraft.draft.body, replyDraft.draft.templateFields)
  // Files go out on email and Facebook only; elsewhere there is no paperclip.
  const sendsFiles = activeMode === 'reply' && providerSendsFiles(displayStream?.provider)
  const replyFiles = sendsFiles ? files.attachmentIds : []
  const filesNotReady = sendsFiles && (files.isUploading || files.staged.some((file) => file.status === 'error'))
  const emailStream = activeMode === 'reply' && selectedStream?.provider === 'email'
  // SMS, email and WhatsApp conversations take a template's wording; Insert template fills the composer with it.
  const templateChannel = outreachChannelOf(selectedStream?.provider)
  const replyTranslation = useReplyTranslation({ conversationId: conversation.id, policy: clientLanguagePolicy,
    replyToId: replyToId ?? undefined, translation })
  const replyLanguage = replyTranslation.language
  const translatesReplies = activeMode === 'reply' && replyLanguage !== null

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
  const insertReply = (reply: string, unresolvedFields: string[] = []) => {
    const current = replyDraft.draft
    if (current.submitted) return
    const templateFields = [...new Set([...(current.templateFields ?? []), ...unresolvedFields])]
    if (picker === 'slash' && slash && current.body.slice(slash.token.start, slash.token.start + 1) === '/') {
      const next = replaceSlashToken(current.body, slash.token, reply)
      replyDraft.setDraft({ ...current, body: next.text, templateFields })
      window.requestAnimationFrame(() => {
        editor.current?.focus()
        editor.current?.setSelectionRange(next.caret, next.caret)
      })
    } else {
      replyDraft.setDraft({ ...current, body: [current.body.trim(), reply].filter(Boolean).join('\n\n'), templateFields })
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

  const submit = async (event?: FormEvent, aiEmail?: CommsEmailDraft) => {
    event?.preventDefault()
    if (activeMode === 'reply' && preparing) return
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
    const written = aiEmail?.body ?? replyDraft.draft.body
    if (unresolvedTemplateFields(written, replyDraft.draft.templateFields).length > 0) return
    if ((!written.trim() && replyFiles.length === 0) || filesNotReady || emailDraft.isPending
      || replyTranslation.translating) return
    if (!selectedStream || !replyToId || replyDraft.draft.submitted) return
    // A translated conversation answers in the client's language: the words are
    // translated as they go out, and the person's own travel with them.
    let outgoing: OutgoingReply = { body: written }
    if (translatesReplies && !aiEmail) {
      closePicker()
      try {
        outgoing = await replyTranslation.outgoing(written)
      } catch {
        setError({ message: t('translation.sendFailed'), endpointId: null })
        return
      }
    }
    if (measureReply(outgoing.body.trim(), selectedStream.replyLimit, i18n.language)?.over) {
      setError({ message: t('composer.tooLong'), endpointId: null })
      return
    }
    const started = beginReply({ ...replyDraft.draft, body: written, aiEmail: undefined }, {
      body: outgoing.body,
      attachmentIds: replyFiles,
      expectedRevision: aiEmail?.expectedRevision ?? conversation.revision,
      expectedSendFenceRevision: aiEmail?.expectedSendFenceRevision ?? conversation.sendFenceRevision,
      streamId: aiEmail?.streamId ?? selectedStream.id,
      inReplyToMessageId: aiEmail?.inReplyToMessageId ?? replyToId,
      ...(outgoing.translationSource ? { translationSource: outgoing.translationSource } : {}),
    })
    replyDraft.setDraft(started)
    setEmailOpen(false)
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

  const outboxChannel = selectedStream?.provider
  const prepareLimit = outboxChannel === 'email' || outboxChannel === 'sms' ? outboxBodyLimit(outboxChannel) : null
  const showPrepare = activeMode === 'reply' && prepareLimit !== null
    && (attempt ? attempt.streamId === selectedStream?.id : Boolean(anchorId))
  const mayPrepare = (written: string) => showPrepare && !submitted && !prepare.isPending && !mutation.reply.isPending
    && !emailDraft.isPending && !replyTranslation.translating && (Boolean(attempt) || (written.trim().length > 0
      && files.staged.length === 0 && unresolvedTemplateFields(written, replyDraft.draft.templateFields).length === 0
      && prepareLimit !== null && written.length <= prepareLimit))
  const prepareOutbox = async (email?: CommsEmailDraft) => {
    const written = email?.body ?? body
    if (!mayPrepare(written)) return
    if (!attempt && email && (email.inReplyToMessageId !== anchorId || email.streamId !== selectedStream?.id)) {
      setError({ message: outbox('followup.changed'), endpointId: null })
      return
    }
    const input = attempt ?? (selectedStream && anchorId ? {
      streamId: email?.streamId ?? selectedStream.id,
      inReplyToMessageId: email?.inReplyToMessageId ?? anchorId,
      expectedRevision: email?.expectedRevision ?? conversation.revision,
      expectedSendFenceRevision: email?.expectedSendFenceRevision ?? conversation.sendFenceRevision,
      message: { body: written, ...(email ? { subject: email.subject } : {}) },
      idempotencyKey: crypto.randomUUID(),
    } : null)
    if (!input) return
    setError(null)
    setNotice('')
    closePicker()
    replyDraft.setDraft(current => ({ ...current, outboxAttempt: input }))
    try {
      await replyDraft.flush({ requireLocal: true })
      prepare.mutate(input, {
        onSuccess: ({ id }) => {
          replyDraft.clear(emptyReplyDraft())
          void openRoute(outboxItemPath(id, { view: 'to_review' }))
        },
        onError: cause => {
          const refused = cause instanceof ApiClientError && cause.status >= 400 && cause.status < 500
          if (refused) replyDraft.setDraft(current => ({ ...current, outboxAttempt: undefined }))
          setError({ message: outbox(refused && cause.status === 409 ? 'followup.changed'
            : refused ? 'followup.refused' : 'followup.unknown'), endpointId: null })
        },
      })
    } catch {
      replyDraft.setDraft(current => ({ ...current, outboxAttempt: undefined }))
      setError({ message: outbox('followup.refused'), endpointId: null })
    }
  }
  const prepareButton = (email?: CommsEmailDraft) => showPrepare ? (
    <button className="admin-button admin-button-secondary admin-button-compact" type="button"
      disabled={!mayPrepare(email?.body ?? body)} onClick={() => void prepareOutbox(email)}>
      {outbox(attempt && !prepare.isPending ? 'followup.retry' : 'followup.prepare')}
    </button>
  ) : null

  const prepareEmail = () => {
    if (!selectedStream || selectedStream.provider !== 'email' || !replyToId || submitted
      || emailDraft.isPending || mutation.reply.isPending || filesNotReady) return
    setError(null)
    setNotice('')
    closePicker()
    if (replyDraft.draft.aiEmail) { setEmailOpen(true); return }
    emailDraft.mutate({ body: replyDraft.draft.body,
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
      streamId: selectedStream.id, inReplyToMessageId: replyToId }, {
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
  const replyBusy = preparing || submitted || mutation.reply.isPending || emailDraft.isPending || replyTranslation.translating
  const sendDisabled = activeMode === 'reply'
    ? (!replyDraft.draft.body.trim() && replyFiles.length === 0) || filesNotReady
      || !replyToId || replyBusy || Boolean(usage?.over)
      || templateFields.length > 0
    : !noteDraft.draft.trim() || mutation.note.isPending
  const hint = activeMode === 'note' ? t('composer.noteHint')
    : templateFields.length > 0 ? t('composer.templateFields', { fields: templateFields.join(', ') })
    : !displayStream ? t('reader.noReplyTarget')
      : replyTranslation.translating ? t('translation.translating')
        : emailDraft.isPending ? t('composer.drafting')
          : translatesReplies && replyLanguage
            ? t('composer.sentIn', { language: languageName(replyLanguage, i18n.language) })
            : ''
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
      <ComposerShell className="comms-compose"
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
              locked={preparing || submitted || emailDraft.isPending}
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
          disabled={activeMode === 'reply' && (preparing || submitted || emailDraft.isPending || replyTranslation.translating)}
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
          placeholder={activeMode === 'note' ? t('reader.notePlaceholder') : t('reader.replyPlaceholder')}
          ref={editor}
          rows={1}
          value={body}
        />
        {sendsFiles ? <ComposerAttachments attachments={files} /> : null}
        <div className="admin-compose-bar gap-1">
          {activeMode === 'reply' ? (
            <>
              {sendsFiles ? <CommsAttachButton disabled={preparing || submitted || mutation.reply.isPending} files={files} /> : null}
              {savedReplies ? (
                <button
                  aria-expanded={picker === 'button'}
                  aria-label={t('composer.savedReplies')}
                  className="comms-icon-button"
                  disabled={preparing || submitted || mutation.reply.isPending}
                  onClick={() => setPicker((current) => current === 'button' ? null : 'button')}
                  ref={pickerButton}
                  title={t('composer.savedReplies')}
                  type="button"
                >
                  <Icon name="savedReplies" />
                </button>
              ) : null}
              {templateChannel ? (
                <InsertTemplate channel={templateChannel}
                  contactLanguage={contactLanguageOf(clientLanguagePolicy)}
                  contactName={selectedStream?.customerDisplayName ?? null}
                  disabled={preparing || submitted || mutation.reply.isPending} onInsert={insertReply} />
              ) : null}
              {!replyDraft.draft.aiEmail || attempt ? prepareButton() : null}
              {emailStream ? (
                <button
                  aria-busy={emailDraft.isPending || undefined}
                  aria-label={t('composer.draftWithAi')}
                  className="comms-icon-button"
                  disabled={replyBusy || !replyToId || filesNotReady}
                  onClick={() => void prepareEmail()}
                  title={t('composer.draftWithAi')}
                  type="button"
                >
                  <Icon name="sparkles" />
                </button>
              ) : null}
            </>
          ) : null}
          {hint ? <span className="comms-compose-hint">{hint}</span> : null}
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
          <button className="admin-compose-send comms-compose-send" disabled={sendDisabled} type="submit">
            {activeMode === 'reply' ? t('composer.send') : t('reader.addNote')}
          </button>
        </div>
      </ComposerShell>
      <CommsEmailDraftDialog draft={replyDraft} open={emailOpen && canReply}
        pending={preparing || mutation.reply.isPending || filesNotReady}
        prepareAction={replyDraft.draft.aiEmail ? prepareButton(replyDraft.draft.aiEmail) : null} error={error?.message ?? null}
        attachments={sendsFiles ? <ComposerAttachments attachments={files} /> : null}
        signature={selectedEndpoint?.mailboxConnectionId ? <ComposerSignature
          accountId={`mailbox:${selectedEndpoint.mailboxConnectionId}`} address={selectedEndpoint.address} /> : null}
        onClose={() => setEmailOpen(false)} onSend={(email) => void submit(undefined, email)} />
      {savedReplies ? (
        <>
          <SavedReplyPicker
            anchorRect={picker === 'slash' ? slash?.rect ?? null : null}
            anchorRef={picker === 'slash' ? editor : pickerButton}
            keyboardRef={pickerKeys}
            onClose={closePicker}
            onSaveDraft={replyDraft.draft.body.trim() && !submitted
              ? () => { setPicker(null); setSaveOpen(true) } : undefined}
            onSelect={insertReply}
            open={picker !== null}
            query={picker === 'slash' ? slash?.token.query ?? '' : undefined}
            teamId={savedReplies}
          />
          <SaveAsReply body={replyDraft.draft.body} onClose={() => setSaveOpen(false)} open={saveOpen}
            teamId={savedReplies} />
        </>
      ) : null}
      <CommsReplyStatus
        checking={mutation.reply.isPending}
        error={error}
        notice={notice}
        onCheck={() => void checkDelivery()}
        onRetry={() => replyDraft.setDraft(retryFailedReply(replyDraft.draft))}
        savedCreditRefusal={savedCreditRefusal}
        submitted={activeMode === 'reply' ? replyDraft.draft.submitted : null}
      />
    </div>
  )
}
