import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { isDesktopApp } from '../../lib/desktop'
import { isDictationStatus, type DictationRequest, type DictationStatus } from '../../../../native/dictation/contract'

export type { DictationStatus } from '../../../../native/dictation/contract'
const EVENT = 'nessie:dictation-result'
type BridgeWindow = Window & {
  __nessieLocalDictation?: boolean
  __nessieNativeDictationControls?: boolean
  ReactNativeWebView?: { postMessage: (message: string) => void }
}
export const hasNativeDictationControls = (): boolean =>
  (window as BridgeWindow).__nessieNativeDictationControls === true

export const hasLocalDictation = (): boolean => (window as BridgeWindow).__nessieLocalDictation === true

export const localDictationRequest = async (request: DictationRequest): Promise<unknown> => {
  if (!hasLocalDictation()) throw new Error('unsupported')
  if (isDesktopApp()) return invoke('desktop_dictation', request)
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const finish = () => { clearTimeout(timer); window.removeEventListener(EVENT, listener) }
    const listener = (event: Event) => {
      const result: unknown = (event as CustomEvent<unknown>).detail
      if (!result || typeof result !== 'object' || !('id' in result) || result.id !== id) return
      finish()
      if ('error' in result) reject(new Error(String(result.error)))
      else if ('value' in result) resolve(result.value)
      else reject(new Error('runtime'))
    }
    const timer = window.setTimeout(() => { finish(); reject(new Error('timeout')) }, 90_000)
    window.addEventListener(EVENT, listener)
    ;(window as BridgeWindow).ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:dictation', id, ...request }))
  })
}
export const readLocalDictation = async (): Promise<DictationStatus> => {
  const value = await localDictationRequest({ action: 'status' })
  if (!isDictationStatus(value)) throw new Error('runtime')
  return value
}
export const transcribeLocally = async (audioBase64: string): Promise<{ transcript: string }> => {
  const value = await localDictationRequest({ action: 'transcribe', audioBase64 })
  if (!value || typeof value !== 'object' || !('transcript' in value) || typeof value.transcript !== 'string') {
    throw new Error('transcription')
  }
  return { transcript: value.transcript }
}

/** Poll only while a surface is visible. The native owner keeps downloading
 * when this hook unmounts; every mount reads the actual installation again. */
export const useLocalDictation = (active: boolean) => {
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!active || !hasLocalDictation()) return undefined
    let current = true
    let timer: number | undefined
    const refresh = async () => {
      try { const value = await readLocalDictation(); if (current) { setStatus(value); setError(false) } }
      catch { if (current) setError(true) }
      if (current) timer = window.setTimeout(() => void refresh(), 700)
    }
    void refresh()
    return () => { current = false; clearTimeout(timer) }
  }, [active])
  return { status, error }
}
