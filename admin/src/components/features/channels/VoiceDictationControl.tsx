import './voice-dictation.css'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { VoiceDictationResponse } from '@nessie/schemas'

import {
  encodePcmFrame, isExpectedVoiceCaptureError, startVoiceCapture, type VoiceCapture,
} from '../../../facades/voice/voice-audio'
import { reportAdminFault } from '../../../lib/error-reporting-client'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useApiClient } from '../../../providers/ApiClientProvider'
import {
  appendBoundedVoiceFrame,
  VOICE_DICTATION_SAMPLE_RATE,
  voiceDictationElapsed,
  type VoiceDictationState,
} from './voice-dictation-state'
import type { VoiceSegmenter } from './voice-dictation-segmenter'

import { hasLocalDictation, localDictationRequest, readLocalDictation } from '../../../facades/voice/local-dictation'

// Shown only when dictation still has to be set up on this device. A press on
// the microphone asks the device and the server first, so the dialog's code
// loads beside those questions rather than with every composer.
const LocalDictationSetup = lazyDoorway(() =>
  import('./LocalDictationSetup').then((module) => module.LocalDictationSetup))

let activeOwner: symbol | null = null

/** One running dictation: closed segments are recognized while the person talks. */
type DictationSession = {
  add: (audioBase64: string) => void
  readonly failed: boolean
  finish: (tailBase64: string, signal: AbortSignal) => Promise<{ transcript: string }>
  cancel: () => void
}

type Props = {
  disabled?: boolean
  onInsertTranscript: (text: string) => void
  onStateChange?: (state: VoiceDictationState) => void
}

/**
 * The one shared text-dictation control for every chat composer. A dictation
 * runs until Stop (bounded at an hour): the recording is cut into short
 * segments that the selected native model or Ledger recognizes in order while
 * the person keeps talking, and Stop inserts the joined transcript once. Only
 * the open segment stays in memory. A module lock keeps two mounted composers
 * from recording simultaneously and competing for a microphone.
 */
export const VoiceDictationControl = ({ disabled = false, onInsertTranscript, onStateChange }: Props) => {
  const { t } = useTranslation('channels')
  const apiClient = useApiClient()
  const [setupOpen, setSetupOpen] = useState(false)
  const [configuredAvailable, setConfiguredAvailable] = useState(false)
  const configuredChosen = useRef(false)
  const localRecording = useRef(false)
  const starting = useRef(false)
  const mounted = useRef(true)
  const owner = useRef(Symbol('voice-dictation'))
  const capture = useRef<VoiceCapture | null>(null)
  const segmenter = useRef<VoiceSegmenter | null>(null)
  const session = useRef<DictationSession | null>(null)
  const capturedSamples = useRef(0)
  const transcriptionAbort = useRef<AbortController | null>(null)
  const transcriptionGeneration = useRef(0)
  const stopped = useRef(false)
  const captureAttempt = useRef(0)
  const levelAt = useRef(0)
  const [state, setState] = useState<VoiceDictationState>('idle')
  const [level, setLevel] = useState(0)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const setVoiceState = useCallback((next: VoiceDictationState) => {
    setState(next)
    onStateChange?.(next)
  }, [onStateChange])

  const recognizeInCloud = useCallback((audioBase64: string, signal: AbortSignal) =>
    apiClient.post<VoiceDictationResponse>('/api/v1/messaging/voice/transcriptions', {
      audioBase64,
      idempotencyKey: crypto.randomUUID(),
      locale: Intl.getCanonicalLocales(navigator.language)[0] ?? 'en-GB',
    }, undefined, undefined, { signal }), [apiClient])

  const releaseCapture = useCallback(async () => {
    const current = capture.current
    capture.current = null
    if (activeOwner === owner.current) activeOwner = null
    await current?.stop()
  }, [])

  const discardDictation = useCallback(() => {
    session.current?.cancel()
    session.current = null
    segmenter.current = null
    capturedSamples.current = 0
  }, [])

  const cancel = useCallback(async () => {
    stopped.current = true
    captureAttempt.current += 1
    transcriptionGeneration.current += 1
    transcriptionAbort.current?.abort()
    transcriptionAbort.current = null
    discardDictation()
    await releaseCapture()
    setElapsedSeconds(0)
    setLevel(0)
    setError(null)
    setVoiceState('idle')
  }, [discardDictation, releaseCapture, setVoiceState])

  const stopAndTranscribe = useCallback(async () => {
    if (stopped.current || !capture.current) return
    stopped.current = true
    const generation = transcriptionGeneration.current
    const controller = new AbortController()
    transcriptionAbort.current = controller
    await releaseCapture()
    if (controller.signal.aborted) return
    const dictation = session.current
    session.current = null
    const tail = segmenter.current?.take() ?? new Int16Array(0)
    segmenter.current = null
    const samples = capturedSamples.current
    capturedSamples.current = 0
    if (samples === 0 || !dictation) {
      dictation?.cancel()
      setError(t('child.voice.noAudio'))
      setVoiceState('error')
      return
    }
    setVoiceState('transcribing')
    try {
      const response = await dictation.finish(tail.length ? encodePcmFrame(tail) : '', controller.signal)
      if (transcriptionGeneration.current !== generation) return
      if (!response.transcript.trim()) {
        setError(t('child.voice.noSpeech'))
        setVoiceState('error')
        return
      }
      onInsertTranscript(response.transcript)
      setElapsedSeconds(0)
      setLevel(0)
      setVoiceState('idle')
    } catch (caught) {
      if (transcriptionGeneration.current !== generation) return
      setError(formErrorMessage(caught, t('child.voice.transcriptionFailed')))
      setVoiceState('error')
    } finally {
      if (transcriptionGeneration.current === generation) transcriptionAbort.current = null
    }
  }, [onInsertTranscript, releaseCapture, setVoiceState, t])

  const start = useCallback(async (useConfigured = false) => {
    if (disabled || (state !== 'idle' && state !== 'error')) return
    if (starting.current) return
    starting.current = true
    setError(null)
    LocalDictationSetup.preload()
    let continuous: typeof import('./voice-dictation-session')
    try {
      if (useConfigured) configuredChosen.current = true
      localRecording.current = false
      if (hasLocalDictation() && !configuredChosen.current) {
        const local = await readLocalDictation()
        if (local.phase === 'ready' && local.enabled) {
          if (local.systemWide === null) {
            await localDictationRequest({ action: 'open' })
            return
          }
          localRecording.current = true
        }
        else if (local.phase !== 'ready') {
          const capability = await apiClient.get<{ available: boolean }>('/api/v1/messaging/voice/capability').catch(() => ({ available: false }))
          setConfiguredAvailable(capability.available)
          setSetupOpen(true)
          return
        }
      }
      if (!localRecording.current) {
        const capability = await apiClient.get<{ available: boolean }>('/api/v1/messaging/voice/capability')
        if (!capability.available) {
          configuredChosen.current = false; setConfiguredAvailable(false); setSetupOpen(true); return
        }
      }
      continuous = await import('./voice-dictation-session')
    } catch {
      setError(t('child.voice.local.failed'))
      return
    } finally { starting.current = false }
    if (!mounted.current) return
    if (activeOwner && activeOwner !== owner.current) {
      setError(t('child.voice.alreadyRecording'))
      setVoiceState('error')
      return
    }
    activeOwner = owner.current
    stopped.current = false
    transcriptionGeneration.current += 1
    const attempt = captureAttempt.current + 1
    captureAttempt.current = attempt
    discardDictation()
    const dictation: DictationSession = continuous.createDictationSession(localRecording.current, recognizeInCloud)
    session.current = dictation
    const cutter = new continuous.VoiceSegmenter()
    segmenter.current = cutter
    setError(null)
    setElapsedSeconds(0)
    setVoiceState('requestingPermission')
    try {
      const openedCapture = await startVoiceCapture({
        onFrame: (frame) => {
          if (stopped.current || session.current !== dictation) return
          const bounded = appendBoundedVoiceFrame(frame, capturedSamples.current)
          if (!bounded.frame) {
            void stopAndTranscribe()
            return
          }
          const accepted = bounded.frame
          capturedSamples.current = bounded.collectedSamples
          try {
            for (const segment of cutter.push(accepted)) dictation.add(encodePcmFrame(segment))
          } catch {
            // The session keeps the failure; Stop reports it through the error UI.
          }
          // Recognition failed or fell behind: stop now rather than record audio that cannot be transcribed.
          if (dictation.failed) {
            void stopAndTranscribe()
            return
          }
          const magnitude = accepted.reduce((sum, sample) => sum + Math.abs(sample), 0) / accepted.length / 0x7fff
          const now = performance.now()
          if (now - levelAt.current > 80) {
            levelAt.current = now
            setLevel(Math.min(1, magnitude * 3))
            setElapsedSeconds(Math.floor(capturedSamples.current / VOICE_DICTATION_SAMPLE_RATE))
          }
          if (bounded.reachedCap) void stopAndTranscribe()
        },
      })
      if (stopped.current || captureAttempt.current !== attempt || activeOwner !== owner.current) {
        await openedCapture.stop()
        return
      }
      capture.current = openedCapture
      setVoiceState('recording')
    } catch (caught) {
      if (captureAttempt.current !== attempt || activeOwner !== owner.current) return
      if (!isExpectedVoiceCaptureError(caught)) {
        reportAdminFault(caught, 'voice', { faultCode: 'voice_dictation_capture' })
      }
      if (activeOwner === owner.current) activeOwner = null
      discardDictation()
      setError(formErrorMessage(caught, t('child.voice.micPermission')))
      setVoiceState('error')
    }
  }, [apiClient, disabled, discardDictation, recognizeInCloud, setVoiceState, state, stopAndTranscribe, t])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopped.current = true
      captureAttempt.current += 1
      transcriptionGeneration.current += 1
      transcriptionAbort.current?.abort()
      transcriptionAbort.current = null
      discardDictation()
      void releaseCapture()
    }
  }, [discardDictation, releaseCapture])

  useEffect(() => {
    if (!['recording', 'requestingPermission', 'transcribing'].includes(state)) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void cancel()
    }
    const onHidden = () => { if (document.hidden) void cancel() }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [cancel, state])

  if (state === 'recording' || state === 'requestingPermission' || state === 'transcribing') {
    const elapsed = voiceDictationElapsed(elapsedSeconds)
    const recordingLabel = elapsed.minutes
      ? t('child.voice.recordingMinutes', elapsed)
      : t('child.voice.recordingSeconds', { count: elapsedSeconds })
    return (
      <div aria-live="polite" className="voice-dictation-active">
        <button aria-label={t('child.voice.cancelRecording')} className="voice-dictation-button" onClick={() => void cancel()} type="button">×</button>
        <div aria-label={state === 'transcribing' ? t('child.voice.transcribing') : recordingLabel} className="voice-dictation-wave" role="status" style={{ '--voice-level': level } as CSSProperties}>
          {Array.from({ length: 26 }, (_, index) => <span aria-hidden="true" key={index} />)}
        </div>
        <button aria-label={state === 'transcribing' ? t('child.voice.transcribing') : t('child.voice.stopTranscribe')} className="voice-dictation-button" disabled={state === 'transcribing'} onClick={() => void stopAndTranscribe()} type="button">
          {state === 'transcribing' ? <span className="voice-dictation-spinner" /> : <span aria-hidden="true" className="voice-dictation-stop" />}
        </button>
      </div>
    )
  }

  return (
    <span className="voice-dictation-control">
      <button aria-label={t('child.voice.recordMessage')} className="voice-dictation-button" disabled={disabled} onClick={() => void start()} title={t('child.voice.recordMessage')} type="button">
        <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect height="11" rx="5.5" width="7" x="8.5" y="2" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" strokeLinecap="round" /></svg>
      </button>
      {setupOpen ? (
        <Suspense fallback={null}>
          <LocalDictationSetup open onClose={() => setSetupOpen(false)}
            onUseConfigured={configuredAvailable ? () => { setSetupOpen(false); void start(true) } : undefined} />
        </Suspense>
      ) : null}
      {error ? <span className="voice-dictation-error" role="alert">{error}</span> : null}
    </span>
  )
}
