import { ChannelActionButton } from '../../shared/interface/ChannelActionButton'
import { Suspense, useEffect, useState, useRef, type FormEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'
import {
  MentionInput,
  type AgentMention,
  type MentionEntity,
  type MentionInputHandle,
} from '../../shared/MentionInput'
import type { ChannelPendingAgentInvite } from '../../../facades/messages/hooks'
import type { ResearchComposerButton } from '../deep-water/useResearchComposerButton'
import type { SecretRecord } from '../../../facades/secrets/hooks'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { toolbarButtonClass } from './channel-presentation'
import { ComposerAttachments } from './ComposerAttachments'
import { ComposerEmojiButton } from './ComposerEmojiButton'
import type { SecretCapture } from './useSecretCapture'
import type { MentionInviteController } from './useMentionInviteGate'
import type { ComposerAttachments as ComposerAttachmentsState } from './useComposerAttachments'
import { VoiceDictationControl } from './VoiceDictationControl'
import { ComposerShell, useSendSlotWidth } from '../../shared/ComposerShell'
import { useComposerPolicy } from './composer-policy'
import { type VoiceDictationState, voiceDictationBlocksSubmit } from './voice-dictation-state'

// Neither has a press of its own: a send opens the credential form when the
// text carries one, and the audience question when a mention reaches somebody
// outside the room. Their code starts loading when the composer is first
// entered, so the send that is held for an answer never also waits for a file.
const SecretCaptureDialog = lazyDoorway(() => import('./SecretCaptureDialog')
  .then(module => module.SecretCaptureDialog))
const MentionInviteDialog = lazyDoorway(() => import('./MentionInviteDialog')
  .then(module => module.MentionInviteDialog))
const preloadSendDialogs = () => {
  SecretCaptureDialog.preload()
  MentionInviteDialog.preload()
}

interface ChannelComposerProps {
  /** The editor and Send only — the thought-process dialog's way to steer a run. */
  bare?: boolean
  /**
   * Stands open at rest. For a box in the middle of a page, where opening on
   * focus would move what is under it; a bottom-anchored one grows upward.
   */
  alwaysOpen?: boolean
  /** What the toolbar says, in place of its tools, while a send is on its way. */
  pendingLabel?: string
  allowAttachments?: boolean
  canSetGoal?: boolean
  mentionRef: RefObject<MentionInputHandle | null>
  mentionRanges?: ReturnType<MentionInputHandle['getMentionRanges']>
  mentionEntities: MentionEntity[]
  placeholder: string
  message: string
  isSendPending: boolean
  hasUnresolvedAttempt: boolean
  sendError: string | null
  attachments: ComposerAttachmentsState
  onChangeMessage: (value: string) => void
  onOversizePaste: (paste: string) => void
  onSubmitText: (text: string, agentMentions: AgentMention[], options?: { explicitGoalIntent?: true }) => void
  onSubmitForm: (event?: FormEvent<HTMLFormElement>) => void
  onInsertHashSign: () => void
  onInsertAtSign: () => void
  onInsertEmoji: (emoji: string) => void
  pendingAgentInvites: ChannelPendingAgentInvite[]
  invitingAgentId: string | null
  inviteErrors: Record<string, string>
  onInvitePendingAgent: (agentId: string) => void
  onDismissPendingAgent: (agentId: string) => void
  secretCapture: SecretCapture | null
  onConfirmSecretCapture: (secret: SecretRecord) => Promise<void>
  onDismissSecretCapture: () => void
  // Required so no composer can hold a draft for a question it never shows.
  mentionInvite: MentionInviteController
  /** DeepWater research: always shown where a brief can open, with its reason. */
  researchButton?: ResearchComposerButton
  onOpenExecutorRun?: () => void
  kelpieControl?: ReactNode
  /**
   * The holder's live executor lease, drawn beside Run on a computer. In the
   * toolbar, so it can never add a line to the composer at rest.
   */
  executorLeaseIndicator?: ReactNode
}

export const ChannelComposer = ({
  bare = false,
  alwaysOpen = false,
  pendingLabel,
  allowAttachments = true,
  canSetGoal = false,
  mentionRef,
  mentionRanges,
  mentionEntities,
  placeholder,
  message,
  isSendPending,
  hasUnresolvedAttempt,
  sendError,
  attachments,
  onChangeMessage,
  onOversizePaste,
  onSubmitText,
  onSubmitForm,
  onInsertHashSign,
  onInsertAtSign,
  onInsertEmoji,
  pendingAgentInvites,
  invitingAgentId,
  inviteErrors,
  onInvitePendingAgent,
  onDismissPendingAgent,
  secretCapture,
  onConfirmSecretCapture,
  onDismissSecretCapture,
  mentionInvite,
  researchButton,
  onOpenExecutorRun,
  executorLeaseIndicator,
  kelpieControl,
}: ChannelComposerProps) => {
  const { t } = useTranslation('channels')
  const { t: tCommon } = useTranslation('common')
  // A surface that asks for a plain box offers no `#` room mention (`composer-policy.ts`).
  const { holdSend = false, open = false, plain, subject, takeFiles, tools } = useComposerPolicy()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [sendSlotRef, sendWidth] = useSendSlotWidth()
  const initialMessageRef = useRef({ message, mentionRanges })
  // A tab can remount this editor while the conversation's draft hook stays
  // alive. Restore that draft on mount too, without repainting each keystroke.
  useEffect(() => {
    const initial = initialMessageRef.current
    mentionRef.current?.setText(initial.message, initial.mentionRanges)
  }, [mentionRef])
  const [voiceState, setVoiceState] = useState<VoiceDictationState>('idle')
  // Text or at least one finished upload, and never mid-upload.
  const canSend =
    (message.trim().length > 0 || attachments.attachmentIds.length > 0)
    && !attachments.isUploading
    && !holdSend
    && !isSendPending && !mentionInvite.prompt
    && !voiceDictationBlocksSubmit(voiceState)

  // At rest the composer is a single line: just the placeholder and Send. It
  // opens while focus is anywhere inside it, and stays open while anything is
  // staged, so nothing a person has written or attached is ever folded away.
  const expandedByContent =
    alwaysOpen
    || open
    || message.trim().length > 0
    || attachments.staged.length > 0
    || attachments.error !== null
    || Boolean(subject)
  const composerLocked = isSendPending || hasUnresolvedAttempt || Boolean(mentionInvite.prompt)
  const sendingLabel = isSendPending ? pendingLabel : undefined

  return (
    // The shell fits the visual viewport, so the composer needs no keyboard
    // spacer. The second term is the installed Android shell's
    // floating dock, which overlays the page's own floor; it is zero in every
    // other shell and on the web, and it closes itself as that keyboard opens
    // (admin/src/styles.css, `--nessie-native-dock-clearance`). The installed
    // iPad shell lets the page reach the window floor, so the base padding
    // grows to the home indicator's inset there when that is larger
    // (`--nessie-native-home-clearance`); it is unset everywhere else.
    <div
      className={bare ? 'flex-shrink-0' : 'flex-shrink-0 px-5'}
      onFocus={preloadSendDialogs}
      onPointerEnter={preloadSendDialogs}
      style={bare ? undefined : {
        paddingBottom:
          'calc(max(14px, var(--nessie-native-home-clearance, 0px)) + var(--nessie-native-dock-clearance, 0px))',
      }}
    >
      {pendingAgentInvites.length > 0 && (
        <div className="admin-card mb-2 flex flex-col gap-2 p-3">
          {pendingAgentInvites.map((agent) => (
            <div className="flex flex-col gap-1" key={agent.id}>
              <div className="flex flex-col gap-2">
                <span className="min-w-0 text-sm text-[color:var(--tx)]">
                  <span className="font-semibold text-[color:var(--accent)]">
                    @{agent.name}
                  </span>{' '}
                  {t('composer.inviteAgent', { channel: agent.channelLabel })}
                </span>
                {!agent.canBind && (
                  <span className="text-xs text-[color:var(--tx-muted)]">
                    {t('composer.askAdminToAddAgent', {
                      channel: agent.channelLabel, name: agent.name,
                    })}
                  </span>
                )}
                <span className="flex flex-wrap items-center gap-2">
                  {agent.canBind && (
                    <button
                      className="admin-button admin-button-primary"
                      disabled={invitingAgentId === agent.id}
                      onClick={() => onInvitePendingAgent(agent.id)}
                      type="button"
                    >
                      {invitingAgentId === agent.id
                        ? t('composer.inviting')
                        : t('composer.inviteAndReply', { channel: agent.channelLabel })}
                    </button>
                  )}
                  <button
                    className="admin-button admin-button-secondary"
                    onClick={() => onDismissPendingAgent(agent.id)}
                    type="button"
                  >
                    {t('composer.dismiss')}
                  </button>
                </span>
              </div>
              {inviteErrors[agent.id] && (
                <span
                  className="text-xs text-[color:var(--danger-text)]"
                  role="alert"
                >
                  {inviteErrors[agent.id]}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {sendError || hasUnresolvedAttempt ? (
        <p className="mb-2 text-sm text-[color:var(--danger-text)]" role="alert">
          {sendError ?? t('composer.sendOutcomeUnknown')}
        </p>
      ) : null}
      {hasUnresolvedAttempt && mentionInvite.onStopRetryingDirect ? (
        <button className="admin-button admin-button-secondary" type="button"
          onClick={mentionInvite.onStopRetryingDirect}>{t('child.mentionInvite.stopRetrying')}</button>
      ) : null}
      <ComposerShell
        className={bare ? 'admin-compose-bare' : undefined}
        expandedByContent={expandedByContent}
        sendWidth={bare || hasUnresolvedAttempt ? sendWidth : null}
        onSubmit={(event) => {
          if (voiceDictationBlocksSubmit(voiceState)) {
            event.preventDefault()
            return
          }
          onSubmitForm(event)
        }}
      >
        {/* A pasted screenshot is staged exactly like a picked file. Enter
            then sends it with no text, as Send does — but never while an
            upload is in flight, which would post without that file and drop
            it from the strip. */}
        <div inert={composerLocked || undefined}>
          <MentionInput
            ref={mentionRef}
            canSubmitEmpty={attachments.attachmentIds.length > 0}
            clearOnSubmit={false}
            entities={mentionEntities}
            maxLength={CHAT_MESSAGE_MAX_CHARS}
            onChange={onChangeMessage}
            onOversizePaste={onOversizePaste}
            onPasteFiles={allowAttachments ? attachments.addFiles : takeFiles}
            onSubmit={onSubmitText}
            submitDisabled={voiceDictationBlocksSubmit(voiceState) || attachments.isUploading || holdSend}
            placeholder={placeholder}
          />
          <ComposerAttachments attachments={attachments} />
          {subject}
          {bare ? null : <div className="admin-compose-bar">
          {sendingLabel ? (
            <p className="truncate text-sm text-[color:var(--tx2)]" role="status">{sendingLabel}</p>
          ) : null}
          <div className={`admin-compose-actions items-center gap-1 ${sendingLabel ? 'hidden' : 'flex'} ${hasUnresolvedAttempt ? 'invisible' : ''}`}>
            <button
              className={toolbarButtonClass}
              onClick={onInsertAtSign}
              title={t('composer.mentionPersonAgent')}
              type="button"
            >
              @
            </button>
            {plain ? null : <button
              className={toolbarButtonClass}
              onClick={onInsertHashSign}
              title={t('composer.mentionChannel')}
              type="button"
            >
              #
            </button>}
            {canSetGoal ? <button className={toolbarButtonClass} disabled={!canSend || composerLocked} type="button"
              data-testid="set-goal" onClick={() => onSubmitText(t('composer.goalRequest', { objective: message }),
                mentionRef.current?.getAgentMentions() ?? [], { explicitGoalIntent: true })}
              title={t('composer.setGoal')} aria-label={t('composer.setGoal')}><Icon name="target" size="md" /></button> : null}
            {researchButton ? (
              <button
                aria-label={researchButton.title}
                className={toolbarButtonClass}
                data-testid="composer-research-button"
                onClick={researchButton.onOpen}
                title={researchButton.title}
                type="button"
              >
                <svg
                  className="admin-compose-action-icon h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <circle cx="11" cy="11" r="6" />
                  <path d="m16 16 4 4M11 8v6M8 11h6" strokeLinecap="round" />
                </svg>
              </button>
            ) : null}
            {onOpenExecutorRun ? (
              <button
                aria-label={t('overhaul.runOnComputer')}
                className={`${toolbarButtonClass} admin-compose-executor`}
                onClick={onOpenExecutorRun}
                title={t('overhaul.runOnComputer')}
                type="button"
              >
                <svg
                  className="admin-compose-action-icon h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M4 17V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
                  <path d="m8 8 3 3-3 3M13 14h3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}
            {executorLeaseIndicator}
            {kelpieControl}
            {tools}
            <ComposerEmojiButton onSelect={onInsertEmoji} />
            {allowAttachments ? <><button
              aria-label={t('composer.attachFiles')}
              className={toolbarButtonClass}
              onClick={() => fileInputRef.current?.click()}
              title={t('composer.attachFiles')}
              type="button"
            >
              <Icon className="admin-compose-action-icon" name="paperclip" size="md" />
            </button>
            <input
              className="hidden"
              data-testid="composer-file-input"
              disabled={composerLocked}
              multiple
              onChange={(event) => {
                attachments.addFiles(Array.from(event.target.files ?? []))
                // Reset so picking the same file twice still fires a change.
                event.target.value = ''
              }}
              ref={fileInputRef}
              type="file"
            /></> : null}
          </div>
          </div>}
        </div>
        {/* Pinned to the composer's bottom line rather than sitting in the
            toolbar, so Send holds its place on screen while the editor grows
            upward past it. */}
        <div className="admin-compose-send-slot" ref={sendSlotRef}>
          {bare ? null : <VoiceDictationControl
            disabled={composerLocked}
            onInsertTranscript={(text) => {
              mentionRef.current?.insertDictationText(text)
              mentionRef.current?.focus()
            }}
            onStateChange={setVoiceState}
          />}
          <ChannelActionButton nativeIcon={hasUnresolvedAttempt ? 'retry' : 'send'}
            aria-label={t(hasUnresolvedAttempt ? 'composer.retrySend' : 'composer.sendMessage')}
            title={t(hasUnresolvedAttempt ? 'composer.retrySend' : 'composer.sendMessage')}
            className={[
              'admin-compose-send flex h-[30px] items-center justify-center rounded-lg',
              'bg-[color:var(--accent)] px-3 text-[var(--on-accent)] disabled:opacity-50',
              hasUnresolvedAttempt ? 'admin-compose-send-text' : '',
            ].join(' ')}
            disabled={!canSend}
            type="submit"
          >
            {hasUnresolvedAttempt ? (
              <span>{tCommon('retry')}</span>
            ) : (
              <svg
                className="admin-compose-action-icon h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                viewBox="0 0 24 24"
              >
                <path
                  d="m12 19 9 2-9-18-9 18 9-2Zm0 0v-8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </ChannelActionButton>
        </div>
      </ComposerShell>
      {secretCapture ? (
        <Suspense fallback={null}>
          <SecretCaptureDialog
            capture={secretCapture}
            onClose={onDismissSecretCapture}
            onSaved={onConfirmSecretCapture}
          />
        </Suspense>
      ) : null}
      {mentionInvite.prompt ? (
        <Suspense fallback={null}><MentionInviteDialog controller={mentionInvite} /></Suspense>
      ) : null}
    </div>
  )
}
