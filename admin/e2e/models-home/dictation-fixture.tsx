import { useState } from 'react'
import { VoiceDictationControl } from '../../src/components/features/channels/VoiceDictationControl'
import type { DictationStatus } from '../../../native/dictation/contract'

/** Fixture-only native boundary. Production never accepts injected model state. */
export const installDictationFixture = () => {
  const params = new URLSearchParams(location.search)
  if (!params.has('dictation')) return
  let status: DictationStatus = {
    phase: params.get('dictation') === 'unsupported' ? 'unsupported'
      : params.get('dictation') === 'ready' ? 'ready' : 'missing',
    enabled: params.get('dictation') === 'ready', downloadedBytes: 0,
    totalBytes: 663043117, error: null, serviceUrl: null,
  }
  let started = 0
  const fetchOriginal = window.fetch.bind(window)
  window.fetch = (input, init) => {
    if (String(input).includes('/api/voice/capability')) {
      return Promise.resolve(new Response(JSON.stringify({ data: { available: false } }), {
        headers: { 'Content-Type': 'application/json' },
      }))
    }
    return fetchOriginal(input, init)
  }
  Object.assign(window, {
    __nessieLocalDictation: true,
    ReactNativeWebView: { postMessage: (raw: string) => {
      const message = JSON.parse(raw) as { type: string; id: string; action: string; enabled?: boolean }
      if (message.type !== 'nessie:dictation') return
      if (message.action === 'download') { started = Date.now(); status.phase = 'downloading' }
      if (message.action === 'enable') status.enabled = message.enabled === true
      if (status.phase === 'downloading') {
        const elapsed = (Date.now() - started) / 30_000
        status.downloadedBytes = Math.min(status.totalBytes, Math.floor(elapsed * status.totalBytes))
        if (params.get('dictation') === 'failed' && status.downloadedBytes > 0) {
          status = { ...status, phase: 'error', error: 'download' }
        } else if (status.downloadedBytes === status.totalBytes) status = { ...status, phase: 'ready', enabled: true }
      }
      const value = message.action === 'transcribe' ? { transcript: 'Meet me tomorrow at ten.' } : { ...status }
      window.dispatchEvent(new CustomEvent('nessie:dictation-result', { detail: { id: message.id, value } }))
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
