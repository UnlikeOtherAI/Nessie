import AdmZip from 'adm-zip'
import { Readable } from 'node:stream'
import { createInflateRaw, crc32 } from 'node:zlib'
import { createBoundedAdmZipDecoder } from './archive-zip.js'

// Listing reads the whole archive into memory (adm-zip parses the central
// directory from a buffer), so cap how big a zip we will read — larger ones stay
// download-only rather than overwhelming the server.
export const ZIP_LIST_MAX_BYTES = 64 * 1024 * 1024
const ZIP_MAX_ENTRIES = 1000
// Inline-preview a single text entry up to this size (decompressed).
export const ZIP_ENTRY_PEEK_MAX_BYTES = 256 * 1024

const TEXT_ENTRY_EXT = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml', 'log',
  'ts', 'js', 'tsx', 'jsx', 'py', 'go', 'rs', 'sh', 'html', 'css', 'ini',
  'toml', 'cfg', 'conf', 'env', 'sql', 'rb', 'java', 'c', 'h', 'cpp', 'php',
])

export type ZipEntry = {
  name: string
  size: number
  compressedSize: number
  isDirectory: boolean
  isText: boolean
}

const entryIsText = (name: string): boolean => {
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() : undefined
  return ext ? TEXT_ENTRY_EXT.has(ext) : false
}

const openBoundedZip = (buffer: Buffer): AdmZip => {
  if (buffer.length > ZIP_LIST_MAX_BYTES) throw new Error('ZIP exceeds inline limit')
  const zip = new AdmZip(buffer, {
    noSort: true,
    decoder: createBoundedAdmZipDecoder({ maxEntries: ZIP_MAX_ENTRIES, maxNameBytes: 1024, maxDepth: 32 }),
  })
  if (zip.getEntryCount() > ZIP_MAX_ENTRIES) throw new Error('ZIP entry limit exceeded')
  return zip
}

// List a zip's entries from its central directory (no extraction to disk).
export const listZipEntries = (buffer: Buffer): ZipEntry[] =>
  openBoundedZip(buffer).getEntries().map((entry) => ({
    name: entry.entryName,
    size: entry.header.size,
    compressedSize: entry.header.compressedSize,
    isDirectory: entry.isDirectory,
    isText: !entry.isDirectory && entryIsText(entry.entryName),
  }))

// Decompress a single text entry (only that entry, not the whole archive),
// capped. Returns null when the entry is missing or a directory.
export const readZipEntryText = async (
  buffer: Buffer,
  entryPath: string,
): Promise<{ text: string; truncated: boolean } | null> => {
  const entry = openBoundedZip(buffer).getEntry(entryPath)
  if (!entry || entry.isDirectory) return null
  if ((entry.header.flags & 1) !== 0) throw new Error('Encrypted ZIP entries cannot be previewed')
  const compressed = entry.getCompressedData()
  let data: Buffer
  if (entry.header.method === 0) {
    data = compressed.subarray(0, ZIP_ENTRY_PEEK_MAX_BYTES + 1)
  } else if (entry.header.method === 8) {
    // Streaming stops after the prefix: neither declared size nor compression
    // ratio can cause allocation of the whole expanded entry.
    const inflater = createInflateRaw({ chunkSize: 16 * 1024 })
    const source = Readable.from([compressed])
    const chunks: Buffer[] = []
    let size = 0
    source.pipe(inflater)
    try {
      for await (const chunk of inflater) {
        const bytes = chunk as Buffer
        const prefix = bytes.subarray(0, ZIP_ENTRY_PEEK_MAX_BYTES + 1 - size)
        chunks.push(prefix)
        size += prefix.length
        if (size > ZIP_ENTRY_PEEK_MAX_BYTES) break
      }
    } finally {
      source.destroy()
      inflater.destroy()
    }
    data = Buffer.concat(chunks, size)
  } else {
    throw new Error('Unsupported ZIP compression')
  }
  const truncated = data.length > ZIP_ENTRY_PEEK_MAX_BYTES
  if (!truncated && (data.length !== entry.header.size || crc32(data) !== entry.header.crc)) {
    throw new Error('Damaged ZIP entry')
  }
  return { text: data.subarray(0, ZIP_ENTRY_PEEK_MAX_BYTES).toString('utf8'), truncated }
}
