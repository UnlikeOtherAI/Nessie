import AdmZip from 'adm-zip'
import { setImmediate } from 'node:timers/promises'
import { createInflateRaw, crc32 } from 'node:zlib'
import type { ArchiveEntry } from './archive.js'

const LOCAL_FILE_HEADER = 0x04034b50
const LOCAL_HEADER_BYTES = 30
const DESCRIPTOR_SIGNATURE = 0x08074b50
const CENTRAL_DIRECTORY_END = 0x06054b50
const CENTRAL_DIRECTORY_END_BYTES = 22
const ZIP64_END_BYTES = 56
const ZIP64_END_SIGNATURES = new Set([0x06064b50, 0x07064b50])
const MAX_CENTRAL_DIRECTORY_BYTES = 512 * 1024
const MAX_NAME_BYTES = 240
const MAX_FAST_MEMBER_BYTES = 256 * 1024
const DATA_DESCRIPTOR = 0x08
const STANDARD_FLAGS = 0x080e // UTF-8, data descriptor, and DEFLATE compression options.

// AdmZip creates entries for missing ancestors. Limit names and decode count before it builds the index.
export const createBoundedAdmZipDecoder = (options: {
  maxEntries: number
  maxNameBytes?: number
  maxDepth?: number
}) => {
  const maxNameBytes = options.maxNameBytes ?? MAX_NAME_BYTES
  const maxDepth = options.maxDepth ?? 16
  const maxDecodes = options.maxEntries * 3
  let decodes = 0
  return {
    encode: (name: string) => Buffer.from(name),
    decode: (name: Buffer) => {
      decodes += 1
      if (decodes > maxDecodes) throw new Error('ZIP entry limit exceeded')
      const decoded = name.toString('utf8')
      if (name.length > maxNameBytes || decoded.split('/').length > maxDepth) {
        throw new Error('ZIP name exceeds safe path bounds')
      }
      return decoded
    },
  }
}

const compressedMember = (bytes: Buffer, member: AdmZip.IZipEntry): Buffer | undefined => {
  const { offset, flags, method, crc, size, compressedSize } = member.header
  if (offset < 0 || offset + LOCAL_HEADER_BYTES > bytes.length) return undefined
  const header = bytes.subarray(offset, offset + LOCAL_HEADER_BYTES)
  const nameLength = header.readUInt16LE(26)
  const nameOffset = offset + LOCAL_HEADER_BYTES
  if (header.readUInt32LE() !== LOCAL_FILE_HEADER
    || header.readUInt16LE(6) !== flags || header.readUInt16LE(8) !== method
    || !bytes.subarray(nameOffset, nameOffset + nameLength).equals(member.rawEntryName)) return undefined

  const start = nameOffset + nameLength + header.readUInt16LE(28)
  const end = start + compressedSize
  if (end > bytes.length) return undefined
  const usesDescriptor = (flags & DATA_DESCRIPTOR) !== 0
  const localFields = [header.readUInt32LE(14), header.readUInt32LE(18), header.readUInt32LE(22)]
  const expectedFields = [crc, compressedSize, size]
  if (!localFields.every((value, index) => value === expectedFields[index] || (usesDescriptor && value === 0))) {
    return undefined
  }
  if (usesDescriptor) {
    if (end + 12 > bytes.length) return undefined
    const descriptor = bytes.readUInt32LE(end) === DESCRIPTOR_SIGNATURE ? end + 4 : end
    if (descriptor + 12 > bytes.length
      || !expectedFields.every((value, index) => bytes.readUInt32LE(descriptor + index * 4) === value)) return undefined
  }
  return bytes.subarray(start, end)
}

const inflateMember = async (compressed: Buffer, size: number): Promise<Buffer | undefined> => {
  const inflate = createInflateRaw()
  inflate.end(compressed)
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of inflate as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > size) return undefined
    chunks.push(chunk)
  }
  if (inflate.bytesWritten !== compressed.length || length !== size) return undefined
  return Buffer.concat(chunks, length)
}

export const readOrdinaryZipFiles = async (
  bytes: Buffer,
  entries: readonly ArchiveEntry[],
  sourceNames: ReadonlyMap<string, string>,
  onlyEntry?: string,
): Promise<Map<string, Buffer> | undefined> => {
  if (bytes.length < LOCAL_HEADER_BYTES || bytes.readUInt32LE() !== LOCAL_FILE_HEADER) return undefined

  // Use only a bounded, single-disk ZIP index with a standard end record.
  const endOffset = bytes.length - CENTRAL_DIRECTORY_END_BYTES
  const end = bytes.subarray(endOffset)
  if (end.readUInt32LE() !== CENTRAL_DIRECTORY_END || end.readUInt32LE(4) !== 0
    || end.readUInt16LE(8) !== entries.length || end.readUInt16LE(10) !== entries.length
    || end.readUInt16LE(20) !== 0) return undefined
  const centralSize = end.readUInt32LE(12)
  if (centralSize > MAX_CENTRAL_DIRECTORY_BYTES || end.readUInt32LE(16) + centralSize !== endOffset) return undefined

  // AdmZip also scans backwards for a ZIP64 end record. Leave ambiguous records to libarchive.
  for (let offset = Math.max(0, endOffset - ZIP64_END_BYTES); offset < endOffset; offset += 1) {
    const signature = bytes.readUInt32LE(offset)
    if (signature === CENTRAL_DIRECTORY_END || ZIP64_END_SIGNATURES.has(signature)) return undefined
  }

  try {
    const options = { noSort: true, decoder: createBoundedAdmZipDecoder({ maxEntries: 1000 }) }
    const zip = new AdmZip(bytes, options)
    if (zip.getEntryCount() !== entries.length) return undefined
    const members = new Map(zip.getEntries().map((member) => [member.entryName, member]))
    const files = new Map<string, Buffer>()
    for (const entry of entries) {
      if (entry.isDirectory || entry.size > MAX_FAST_MEMBER_BYTES) continue
      if (onlyEntry !== undefined && entry.name !== onlyEntry) continue
      const sourceName = sourceNames.get(entry.name) ?? entry.name
      const member = members.get(sourceName)
      if (!member || member.isDirectory || member.header.size !== entry.size
        || !member.rawEntryName.equals(Buffer.from(sourceName))
        || (member.header.flags & ~STANDARD_FLAGS) !== 0
        || (member.header.method !== 0 && member.header.method !== 8)) return undefined

      if (member.header.compressedSize > MAX_FAST_MEMBER_BYTES) continue
      const compressed = compressedMember(bytes, member)
      if (!compressed) return undefined
      if (member.header.method === 0) await setImmediate()
      const output = member.header.method === 8 ? await inflateMember(compressed, entry.size) : compressed
      if (!output || output.length !== entry.size || crc32(output) !== member.header.crc) return undefined
      files.set(entry.name, member.header.method === 0 ? Buffer.from(output) : output)
    }
    return files
  } catch {
    // Libarchive handles ZIP layouts and methods outside this fast path.
    return undefined
  }
}
