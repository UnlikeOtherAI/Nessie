import type AdmZip from 'adm-zip'
import { inflateRawSync } from 'node:zlib'

export class ZipEntryError extends Error {}

/** Bound inflation before the library's CRC-checked read allocates its output. */
export const readZipEntry = (entry: AdmZip.IZipEntry, limit: number): Buffer => {
  if ((entry.header.flags & 1) !== 0) throw new ZipEntryError('Encrypted ZIP files are not supported.')
  if (entry.header.size > limit) throw new ZipEntryError(`${entry.entryName} must be at most ${limit / 1024} KiB.`)
  const compressed = entry.getCompressedData()
  const bytes = entry.header.method === 0 ? compressed
    : entry.header.method === 8 ? inflateRawSync(compressed, { maxOutputLength: limit }) : null
  if (!bytes) throw new ZipEntryError('Use a ZIP with stored or deflated compression.')
  if (bytes.length > limit || bytes.length !== entry.header.size) throw new ZipEntryError('The ZIP has an invalid size.')
  if (!entry.getData().equals(bytes)) throw new ZipEntryError('The ZIP is damaged.')
  return bytes
}
