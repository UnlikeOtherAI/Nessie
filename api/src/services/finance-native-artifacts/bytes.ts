import { createHash } from 'node:crypto'
import type { FileService } from '@nessie/runtime'
import { refuseArtifact, type ArtifactOutputRow } from './contract.js'

export const artifactSha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
/** Bounded frozen outputs are verified in full before any range or preview leaves this service. */
export async function readFrozenArtifactBytes(files: FileService, organizationId: string, row: ArtifactOutputRow) {
  const opened = await files.openStream(row.attachmentId, organizationId)
  if (!opened) return refuseArtifact('storage_unavailable')
  try {
    const mime = row.format === 'pdf' ? 'application/pdf' : 'text/html; charset=utf-8'
    if (opened.attachment.id !== row.attachmentId || opened.attachment.organizationId !== organizationId
      || opened.attachment.sizeBytes !== BigInt(row.byteLength) || opened.attachment.mime !== mime)
      return refuseArtifact('integrity_failed')
    const parts: Buffer[] = []; let length = 0
    for await (const part of opened.stream) {
      const bytes = Buffer.isBuffer(part) ? part : Buffer.from(part)
      length += bytes.length
      if (length > row.byteLength || length > 16 * 1024 * 1024) return refuseArtifact('integrity_failed')
      parts.push(bytes)
    }
    const bytes = Buffer.concat(parts)
    if (length !== row.byteLength || artifactSha256(bytes) !== row.sha256) return refuseArtifact('integrity_failed')
    return bytes
  } finally { opened.stream.destroy() }
}
export function financeNativeArtifactRange(value: string | undefined, size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) return refuseArtifact('range_not_satisfiable')
  if (value === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$(?![\s\S])/.exec(value)
  if (!match || !match[1] && !match[2]) return refuseArtifact('range_not_satisfiable')
  const first = match[1] ? Number(match[1]) : null
  const last = match[2] ? Number(match[2]) : null
  if (first !== null && !Number.isSafeInteger(first) || last !== null && !Number.isSafeInteger(last))
    return refuseArtifact('range_not_satisfiable')
  const start = first ?? Math.max(0, size - (last ?? 0))
  const end = first === null || last === null ? size - 1 : Math.min(last, size - 1)
  if (start >= size || end < start) return refuseArtifact('range_not_satisfiable')
  return { start, end }
}
/** Human document number stays in the named download, with a header-safe ASCII fallback. */
export function financeNativeArtifactFilename(number: string, format: 'pdf' | 'html') {
  const safe = number.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '-').slice(0, 100)
  const filename = (safe || 'Finance-document') + '.' + format
  const ascii = filename.replace(/[^a-zA-Z0-9._-]/g, '-')
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))
  return { filename, disposition: 'filename="' + ascii + '"; filename*=UTF-8\'\'' + encoded }
}
