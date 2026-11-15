import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'

/** Content-free provider evidence. Never carries a browser connection capability. */
export type BrowserbaseSessionReceipt = {
  id: string
  projectId: string
  dispatchId: string | null
  status: string
  terminal: boolean
  startedAt: string | null
  endedAt: string | null
  proxyBytes: number
}

export const TERMINAL_BROWSERBASE_STATUSES = new Set(['COMPLETED', 'ERROR', 'TIMED_OUT'])

const invalidReceipt = (): never => {
  throw new CloudBrowserError(
    CLOUD_BROWSER_ERROR_CODES.UNREACHABLE,
    'Browserbase returned incomplete session usage. The charge is awaiting reconciliation.',
  )
}

const timestamp = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return invalidReceipt()
  return new Date(value).toISOString()
}

export const parseBrowserbaseReceipt = (value: unknown): BrowserbaseSessionReceipt => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalidReceipt()
  const row = value as Record<string, unknown>
  if (
    typeof row.id !== 'string' ||
    !row.id ||
    typeof row.projectId !== 'string' ||
    !row.projectId ||
    typeof row.status !== 'string' ||
    typeof row.proxyBytes !== 'number' ||
    !Number.isSafeInteger(row.proxyBytes) ||
    row.proxyBytes < 0
  )
    return invalidReceipt()
  const metadata = row.userMetadata
  const dispatchId =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).nessieBrowserId
      : null
  const startedAt = timestamp(row.startedAt)
  const endedAt = timestamp(row.endedAt)
  if (startedAt && endedAt && Date.parse(endedAt) < Date.parse(startedAt)) return invalidReceipt()
  return {
    id: row.id,
    projectId: row.projectId,
    dispatchId: typeof dispatchId === 'string' ? dispatchId : null,
    status: row.status,
    terminal: TERMINAL_BROWSERBASE_STATUSES.has(row.status),
    startedAt,
    endedAt,
    proxyBytes: row.proxyBytes,
  }
}
