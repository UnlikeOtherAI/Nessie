/** Native-owned state. No account/team identity or audio is persisted here. */
export type DictationStatus = {
  phase: 'missing' | 'downloading' | 'checking' | 'ready' | 'error' | 'unsupported'
  downloadedBytes: number
  totalBytes: number
  enabled: boolean
  /** Desktop-only first-use choice. Older wrappers and phones omit it. */
  systemWide?: boolean | null
  error: string | null
  serviceUrl: string | null
}
export type DictationAction = 'status' | 'download' | 'remove' | 'enable' | 'service' | 'serviceKey' | 'token' | 'transcribe' | 'transcribeSegment' | 'beginTranscription' | 'cancelTranscription' | 'settings' | 'open' | 'shortcut' | 'history' | 'clearHistory' | 'retainHistory'
export type DictationRequest = {
  action: DictationAction
  session?: string
  sampleCount?: number
  shortcut?: string
  audioBase64?: string
  /** Text of the dictation's earlier segments; `transcribe` completes the session with it joined before the tail. */
  prefix?: string
  enabled?: boolean
}
/** One dictation runs until it is stopped, up to an hour. The engine sees at most 55 s per call. */
export const DICTATION_MAX_SECONDS = 3600
export const DICTATION_SEGMENT_MAX_SECONDS = 55
export const isDictationStatus = (value: unknown): value is DictationStatus => {
  if (!value || typeof value !== 'object') return false
  const status = value as Record<string, unknown>
  return ['missing', 'downloading', 'checking', 'ready', 'error', 'unsupported'].includes(String(status.phase))
    && typeof status.enabled === 'boolean'
    && (status.systemWide === undefined || status.systemWide === null || typeof status.systemWide === 'boolean')
    && typeof status.downloadedBytes === 'number' && Number.isFinite(status.downloadedBytes)
    && typeof status.totalBytes === 'number' && Number.isFinite(status.totalBytes)
    && status.downloadedBytes >= 0 && status.totalBytes > 0 && status.downloadedBytes <= status.totalBytes
    && (status.error === null || typeof status.error === 'string')
    && (status.serviceUrl === null || typeof status.serviceUrl === 'string')
}
