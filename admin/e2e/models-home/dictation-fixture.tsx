import { useState } from 'react'
import { VoiceDictationControl } from '../../src/components/features/channels/VoiceDictationControl'
import type { DictationRequest, DictationStatus } from '../../../native/dictation/contract'

/** Fixture-only native boundary. Production never accepts injected model state. */
export const installDictationFixture = () => {
  const params = new URLSearchParams(location.search)
  if (!params.has('dictation') || params.get('dictation') === 'native') return
  let status: DictationStatus = {
    phase: params.get('dictation') === 'unsupported' ? 'unsupported'
      : params.get('dictation') === 'ready' ? 'ready' : 'missing',
    enabled: params.get('dictation') === 'ready', downloadedBytes: 0,
    totalBytes: 663043117, error: null, serviceUrl: 'http://127.0.0.1:17861/v1/audio/transcriptions',
    ...(params.has('systemWide') ? { systemWide: params.get('systemWide') === 'ask' ? null : params.get('systemWide') === 'on' } : {}),
  }
  let started = 0
  let failedOnce = false
  let shortcut = 'Control+Shift+Space'
  let openAttempts = 0
  let session = 0
  let activeSession: string | null = null
  let segments = 0
  let cloudRequests = 0
  const mark = (name: string, value: string | number) => { document.documentElement.dataset[name] = String(value) }
  const fetchOriginal = window.fetch.bind(window)
  window.fetch = (input, init) => {
    if (String(input).includes('/api/v1/messaging/voice/capability')) {
      return Promise.resolve(new Response(JSON.stringify({ data: { available: params.has('serverAvailable') } }), {
        headers: { 'Content-Type': 'application/json' },
      }))
    }
    if (String(input).includes('/api/v1/messaging/voice/transcriptions')) {
      // One configured-model request per closed segment, then one for the tail.
      cloudRequests += 1
      mark('cloudRequests', cloudRequests)
      return Promise.resolve(new Response(JSON.stringify({ data: { transcript: `Cloud ${cloudRequests}.` } }), {
        headers: { 'Content-Type': 'application/json' },
      }))
    }
    return fetchOriginal(input, init)
  }
  const request = async (message: DictationRequest) => {
      if (message.action === 'status') mark('localStatus', 'read')
      if (message.action === 'beginTranscription') {
        mark('sampleCount', message.sampleCount ?? 0)
        activeSession = String(++session)
        return { session: activeSession }
      }
      if (message.action === 'transcribeSegment') {
        segments += 1
        mark('segments', segments)
        return { text: `Part ${segments}.` }
      }
      if (message.action === 'cancelTranscription') {
        if (activeSession === message.session) activeSession = null
        return {}
      }
      if (message.action === 'transcribe') {
        if (params.has('slowRecognition')) await new Promise((resolve) => setTimeout(resolve, 1500))
        document.documentElement.dataset.transcriptionFinished = message.session
        if (message.session !== activeSession) throw new Error('cancelled')
        document.documentElement.dataset.transcriptRetained = message.session
        return { transcript: [message.prefix, 'Meet me tomorrow at ten.'].filter(Boolean).join(' ') }
      }
      if (message.action === 'settings') return { shortcut, retainHistory: true }
      if (message.action === 'shortcut') {
        if (!message.shortcut || message.shortcut === 'Control+Shift') throw new Error('shortcut')
        shortcut = message.shortcut
        return { shortcut, retainHistory: true }
      }
      if (message.action === 'open') {
        openAttempts++
        if (params.has('nativeOpenError') && openAttempts === 1) throw new Error('window')
        document.documentElement.dataset.dictationOpened = String(openAttempts)
        return {}
      }
      if (message.action === 'download') { started = Date.now(); status.phase = 'downloading' }
      // The local API stays on while dictation is off; it answers "not ready" instead.
      if (message.action === 'enable') status.enabled = message.enabled === true
      if (message.action === 'service') status.serviceUrl = message.enabled
        ? 'http://127.0.0.1:17861/v1/audio/transcriptions' : null
      if (message.action === 'token') return { token: 'fixture-token-not-a-credential' }
      if (status.phase === 'downloading') {
        const elapsed = (Date.now() - started) / 30_000
        status.downloadedBytes = Math.min(status.totalBytes, Math.floor(elapsed * status.totalBytes))
        if (params.get('dictation') === 'failed' && !failedOnce && status.downloadedBytes > 0) {
          failedOnce = true
          status = { ...status, phase: 'error', error: 'download' }
        } else if (status.downloadedBytes === status.totalBytes) {
          status = { ...status, phase: 'ready', enabled: true, error: null }
        }
      }
      return { ...status }
  }
  if (params.get('desktop') === '1') Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: DictationRequest) => command === 'desktop_dictation' ? request(args) : null,
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: () => 1, unregisterCallback: () => undefined,
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
  })
  Object.assign(window, {
    __nessieLocalDictation: true,
    __nessieNativeDictationControls: true,
    ReactNativeWebView: { postMessage: (raw: string) => {
      const message = JSON.parse(raw) as DictationRequest & { type: string; id: string }
      if (message.type !== 'nessie:dictation') return
      const dispatch = (detail: unknown) => window.dispatchEvent(new CustomEvent('nessie:dictation-result', { detail }))
      void request(message).then((value) => dispatch({ id: message.id, value }),
        () => dispatch({ id: message.id, error: 'runtime' }))
    } },
  })
}
export const DictationComposerFixture = () => {
  const [text, setText] = useState('')
  return <div className="grid gap-4 p-6">
    <h1>Conversation</h1>
    <label htmlFor="dictation-text">Message</label>
    <textarea id="dictation-text" value={text} onChange={(event) => setText(event.target.value)} />
    <VoiceDictationControl onInsertTranscript={(transcript) => setText((current) => `${current}${transcript}`)} />
  </div>
}
