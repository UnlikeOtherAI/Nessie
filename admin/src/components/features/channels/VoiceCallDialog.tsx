import { VirtualTranscript } from '../../primitives/VirtualTranscript'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faMicrophone,
  faMicrophoneSlash,
  faPhoneSlash,
} from '@fortawesome/free-solid-svg-icons'

import { Dialog } from '../../shared/Dialog'
import type { VoiceCallState } from '../../../facades/voice/voice-call-client'

/**
 * The in-call surface: who you are talking to, what is being said, and the two
 * controls a call needs.
 *
 * Everything here reflects state the call controller owns. The dialog does not
 * hold the call — closing it would otherwise hang up by accident — so
 * dismissal is disabled while a call is live, and hanging up is an explicit
 * button.
 */

const formatElapsed = (startedAt: number | null, now: number): string => {
  if (!startedAt) return '0:00'
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  return `${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`
}

const statusLabel = (state: VoiceCallState, t: (key: string) => string): string => {
  switch (state.phase) {
    case 'connecting':
      return t('child.voice.statusConnecting')
    case 'live':
      return state.assistantSpeaking ? t('child.voice.speaking') : t('child.voice.listening')
    case 'held':
      return t('child.voice.onHold')
    case 'ending':
      return t('child.voice.ending')
    case 'failed':
      return t('child.voice.failed')
    default:
      return t('child.voice.ready')
  }
}

export type VoiceCallDialogProps = {
  onClose: () => void
  onEnd: () => void
  onRetry: () => void
  onToggleMute: () => void
  open: boolean
  state: VoiceCallState
}

const VoiceCallDialog = ({
  onClose,
  onEnd,
  onRetry,
  onToggleMute,
  open,
  state,
}: VoiceCallDialogProps) => {
  const { t } = useTranslation('channels')
  const [now, setNow] = useState(() => Date.now())

  // One timer for the call clock, running only while a call is up.
  useEffect(() => {
    if (state.phase !== 'live' && state.phase !== 'held') return undefined
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [state.phase])

  const live = state.phase === 'live' || state.phase === 'connecting' || state.phase === 'held'
  const agentName = state.agentName ?? t('child.voice.personalAssistant')

  return (
    <Dialog
      description={live ? `${statusLabel(state, t)} · ${formatElapsed(state.startedAt, now)}` : statusLabel(state, t)}
      dismissDisabled={live}
      onClose={onClose}
      open={open}
      title={t('child.voice.callWith', { name: agentName })}
    >
      <div className="grid gap-5">
        <p className="text-xs" style={{ color: 'var(--tx3)' }}>
          {t('child.voice.privacyNotice')}
        </p>

        {state.error ? (
          <p className="text-sm" style={{ color: 'var(--danger-text)' }}>
            {t('child.voice.callError')}
          </p>
        ) : null}
        {state.endedFor === 'credits_exhausted' ? (
          <p className="text-sm" role="status" style={{ color: 'var(--tx2)' }}>
            {t('child.voice.endedForCredits')}
          </p>
        ) : null}

        <div
          aria-label={t('child.voice.transcript')}
          className="grid gap-3 overflow-y-auto"
          style={{ maxHeight: '18rem', minHeight: '6rem' }}
        >
          {/* The prompt to speak belongs to a call that is actually up; on a
              failed call the error is the whole message. */}
          {live
          && state.transcript.length === 0
          && !state.liveUserText
          && !state.liveAssistantText ? (
            <p className="text-sm" style={{ color: 'var(--tx3)' }}>
              {state.phase === 'connecting'
                ? t('child.voice.settingLine')
                : t('child.voice.saySomething')}
            </p>
          ) : null}

          <VirtualTranscript items={state.transcript} scopeKey={`voice:${state.startedAt}`} gap={12}
            itemKey={(line, index) => `${line.atMs}:${index}`} renderItem={(line, index) => (
            <div className="grid gap-1" key={`${line.atMs}-${index}`}>
              <span className="text-xs uppercase tracking-wide" style={{ color: 'var(--tx3)' }}>
                {line.speaker === 'user' ? t('child.voice.you') : agentName}
              </span>
              <span className="text-sm" style={{ color: 'var(--tx)' }}>
                {line.text}
              </span>
            </div>
          )} footer={<>
          {/* In-flight speech, shown dimmed so it reads as not-yet-final. */}
          {state.liveUserText ? (
            <div className="grid gap-1">
              <span className="text-xs uppercase tracking-wide" style={{ color: 'var(--tx3)' }}>
                {t('child.voice.you')}
              </span>
              <span className="text-sm" style={{ color: 'var(--tx2)' }}>
                {state.liveUserText}
              </span>
            </div>
          ) : null}
          {state.liveAssistantText ? (
            <div className="grid gap-1">
              <span className="text-xs uppercase tracking-wide" style={{ color: 'var(--tx3)' }}>
                {agentName}
              </span>
              <span className="text-sm" style={{ color: 'var(--tx2)' }}>
                {state.liveAssistantText}
              </span>
            </div>
          ) : null}
          </>} />
        </div>

        <div aria-live="polite" className="sr-only">
          {state.liveAssistantText || state.liveUserText || state.transcript.at(-1)?.text || ''}
        </div>
        <div className="flex items-center justify-end gap-2">
          {state.phase === 'failed' ? (
            <button className="admin-button" onClick={onRetry} type="button">
              {t('child.voice.tryAgain')}
            </button>
          ) : null}
          {live ? (
            <>
              <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
                {t('child.voice.backToChat')}
              </button>
              <button
                aria-pressed={state.muted}
                className="admin-button admin-button-secondary"
                onClick={onToggleMute}
                type="button"
              >
                <FontAwesomeIcon icon={state.muted ? faMicrophoneSlash : faMicrophone} />
                <span className="ml-2">{state.muted ? t('child.voice.unmute') : t('child.voice.mute')}</span>
              </button>
              <button className="admin-button admin-button-danger" onClick={onEnd} type="button">
                <FontAwesomeIcon icon={faPhoneSlash} />
                <span className="ml-2">{t('child.voice.endCall')}</span>
              </button>
            </>
          ) : (
            <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
              {t('child.voice.close')}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  )
}

export default VoiceCallDialog
