/** Native-owned state. No account/team identity or audio is persisted here. */
export type DictationStatus = {
  phase: 'missing' | 'downloading' | 'checking' | 'ready' | 'error' | 'unsupported'
  downloadedBytes: number
  totalBytes: number
  enabled: boolean
  error: string | null
  serviceUrl: string | null
}
export type DictationAction = 'status' | 'download' | 'enable' | 'service' | 'serviceKey' | 'token' | 'transcribe' | 'beginTranscription' | 'cancelTranscription' | 'settings' | 'open' | 'shortcut' | 'history' | 'clearHistory' | 'retainHistory'
export type DictationRequest = {
  action: DictationAction
  session?: string
  sampleCount?: number
  shortcut?: string
  audioBase64?: string
  enabled?: boolean
}
export const isDictationStatus = (value: unknown): value is DictationStatus => {
  if (!value || typeof value !== 'object') return false
  const status = value as Record<string, unknown>
  return ['missing', 'downloading', 'checking', 'ready', 'error', 'unsupported'].includes(String(status.phase))
    && typeof status.enabled === 'boolean'
    && typeof status.downloadedBytes === 'number' && Number.isFinite(status.downloadedBytes)
    && typeof status.totalBytes === 'number' && Number.isFinite(status.totalBytes)
    && status.downloadedBytes >= 0 && status.totalBytes > 0 && status.downloadedBytes <= status.totalBytes
    && (status.error === null || typeof status.error === 'string')
    && (status.serviceUrl === null || typeof status.serviceUrl === 'string')
}
