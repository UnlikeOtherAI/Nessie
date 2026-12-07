import { getBaseUrl } from '../../lib/api-client'
import { NATIVE_FILE_MAX_BYTES, usesNativeFileDownload } from '../../lib/native-file-download'
import { assertCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { saveDownloadBlob } from '../../lib/uploads'

/** One piece of lookahead preserves a single ZIP at the exact bridge limit, even without Content-Length. */
export async function* nativeArchiveParts(response: Response, limit: number) {
  if (!response.body) throw new Error('Report unavailable')
  const reader = response.body.getReader()
  let chunks: BlobPart[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      for (let offset = 0; offset < value.length;) {
        if (size === limit) {
          const blob = new Blob(chunks, { type: 'application/octet-stream' })
          chunks = []
          size = 0
          yield { blob, last: false }
        }
        const length = Math.min(value.length - offset, limit - size)
        chunks.push(value.slice(offset, offset + length))
        offset += length
        size += length
      }
    }
    const type = response.headers.get('content-type')?.split(';')[0] || 'application/zip'
    yield { blob: new Blob(chunks, { type }), last: true }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

class ArchiveAccessError extends Error {
  constructor(readonly code: unknown) { super('Archive access denied') }
}

export function archiveErrorKey(error: unknown) {
  if (error instanceof ArchiveAccessError) {
    if (error.code === 'FINANCE_PAYROLL_CONFIRMATION_REQUIRED') return 'cashReports.confirmPayrollDownload'
    if (error.code === 'FINANCE_PAYROLL_RECIPIENT_CHANGED') return 'cashReports.payrollRecipientChanged'
    if (error.code === 'FINANCE_NATIVE_APPROVAL_REQUIRED') return 'cashReports.payrollApproval'
    return 'cash.denied'
  }
  return 'cashReports.exportFailed'
}

export async function saveMonthlyArchive(path: string, filename: string, token: string | null,
  context: TeamContentContext, canUse: () => boolean, onSplit: () => void) {
  const check = () => {
    assertCurrentTeamContent(context)
    if (!canUse()) throw new Error('Report unavailable')
  }
  check()
  const native = usesNativeFileDownload()
  const headers = new Headers()
  if (token) headers.set('authorization', 'Bearer ' + token)
  const response = await fetch(getBaseUrl() + path, { headers, signal: context.signal })
  if (response.status === 401 || response.status === 403) {
    const failure = await response.json().catch(() => null)
    throw new ArchiveAccessError(failure?.error?.code)
  }
  if (!response.ok) throw new Error(response.status + ' ' + response.statusText)
  if (!native) {
    const archive = await response.blob()
    check()
    await saveDownloadBlob(archive, filename, context)
    return
  }
  const parts: { filename: string; size: number; sha256: string }[] = []
  let size = 0
  for await (const { blob, last } of nativeArchiveParts(response, NATIVE_FILE_MAX_BYTES)) {
    check()
    if (!parts.length && last) {
      await saveDownloadBlob(blob, filename, context)
      return
    }
    if (!parts.length) onSplit()
    const name = filename + '.' + String(parts.length + 1).padStart(3, '0')
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    check()
    await saveDownloadBlob(blob.slice(0, blob.size, 'application/octet-stream'), name, context)
    parts.push({ filename: name, size: blob.size, sha256 })
    size += blob.size
  }
  check()
  const format = filename.endsWith('.zip') ? 'split-zip' : 'split-file'
  const index = JSON.stringify({ format, filename, size, parts }, null, 2) + '\n'
  await saveDownloadBlob(new Blob([index], { type: 'application/json' }), filename + '.index.json', context)
}
