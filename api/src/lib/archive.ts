import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { createGunzip } from 'node:zlib'
import { readOrdinaryZipFiles } from './archive-zip.js'

const run = promisify(execFile)
const archiveCommand = process.platform === 'win32' ? 'tar' : 'bsdtar'
export const ARCHIVE_MAX_BYTES = 64 * 1024 * 1024
const MAX_ENTRIES = 1000
const MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_OUTPUT_BYTES = 128 * 1024 * 1024

export type ArchiveEntry = {
  name: string
  size: number
  compressedSize: number
  isDirectory: boolean
  isText: boolean
}

/** Only materialize directory ancestors of files, never empty archive scaffolding. */
export const archiveExtractionPlan = (entries: readonly ArchiveEntry[]) => {
  const files = entries.filter((entry) => !entry.isDirectory)
  const folders = new Set<string>()
  for (const file of files) {
    const parts = file.name.split('/')
    for (let depth = 1; depth < parts.length; depth += 1) folders.add(parts.slice(0, depth).join('/'))
  }
  return { files, folders: [...folders].sort((left, right) => left.split('/').length - right.split('/').length) }
}

const textExtensions = new Set([
  'txt', 'md', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml', 'log', 'js', 'ts', 'py', 'html', 'css', 'sql',
])

export const archiveKind = (filename: string): 'gzip' | 'container' | null => {
  const name = filename.toLowerCase()
  if (/\.(tar\.(gz|bz2|xz)|tgz|tbz2?|txz)$/.test(name)) return 'container'
  if (name.endsWith('.gz')) return 'gzip'
  return /\.(zip|rar|tar|7z)$/.test(name) ? 'container' : null
}

const validateName = (name: string): void => {
  const parts = name.replace(/\/$/, '').split('/')
  if (!name || name.startsWith('/') || name.includes('\\') || /[\x00-\x1f\x7f*?\[\]]/.test(name)
    || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('Unsafe archive entry')
  }
}

const asEntry = (name: string, size: number, isDirectory: boolean): ArchiveEntry => ({
  name, size, compressedSize: 0, isDirectory,
  isText: !isDirectory && textExtensions.has(name.split('.').pop()?.toLowerCase() ?? ''),
})

const withArchiveFile = async <T>(bytes: Buffer, task: (path: string) => Promise<T>): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-archive-'))
  try {
    const path = join(directory, 'upload')
    await writeFile(path, bytes, { mode: 0o600 })
    return await task(path)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const listContainer = async (path: string): Promise<{
  entries: ArchiveEntry[]; sourceNames: Map<string, string>
}> => {
  const options = { encoding: 'utf8' as const, maxBuffer: 4 * 1024 * 1024, timeout: 30_000 }
  const [names, verbose] = await Promise.all([
    run(archiveCommand, ['-tf', path], options),
    run(archiveCommand, ['-tvf', path], options),
  ])
  const lines = (output: string): string[] => output.replace(/\r?\n$/, '').split(/\r?\n/)
  const paths = lines(names.stdout)
  const details = lines(verbose.stdout)
  if (paths.length !== details.length || paths.length > MAX_ENTRIES) throw new Error('Archive entry limit exceeded')
  const seen = new Set<string>()
  const files = new Set<string>()
  const folders = new Set<string>()
  const sourceNames = new Map<string, string>()
  let total = 0
  const entries = paths.flatMap((sourceName, index) => {
    // Common tar writers prefix every member with ./ and include that root.
    const name = sourceName.replace(/^(?:\.\/)+/, '')
    if (!name && sourceName === './' && details[index]?.[0] === 'd') return []
    validateName(name)
    const kind = details[index]?.[0]
    if (kind !== '-' && kind !== 'd') throw new Error('Archive contains a non-file entry')
    const isDirectory = kind === 'd'
    const key = name.replace(/\/$/, '')
    if (seen.has(key)) throw new Error('Archive contains duplicate entries')
    seen.add(key)
    sourceNames.set(name, sourceName)
    if (isDirectory) folders.add(key)
    else files.add(key)
    // libarchive's verbose output places the byte size after owner/group.
    const match = details[index]?.match(/^\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+/)
    if (!match) throw new Error('Archive entry metadata is unreadable')
    const size = Number(match[1])
    if (!Number.isSafeInteger(size) || size > MAX_FILE_BYTES) throw new Error('Archive file is too large')
    total += size
    if (total > MAX_OUTPUT_BYTES) throw new Error('Archive expands beyond limit')
    return [asEntry(name, size, isDirectory)]
  })
  for (const file of files) {
    if (folders.has(file) || [...folders].some((folder) => folder.startsWith(`${file}/`))
      || [...files].some((other) => other.startsWith(`${file}/`))) {
      throw new Error('Archive has a file where a folder belongs')
    }
  }
  return { entries, sourceNames }
}

const gunzipCapped = async (bytes: Buffer, maxBytes: number): Promise<Buffer> => {
  const source = Readable.from([bytes])
  const gunzip = createGunzip({ chunkSize: 16 * 1024 })
  source.pipe(gunzip)
  const chunks: Buffer[] = []
  let length = 0
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      length += chunk.length
      if (length > maxBytes) throw new Error('Archive file is too large')
      chunks.push(chunk)
    }
  } finally {
    source.destroy()
    gunzip.destroy()
  }
  return Buffer.concat(chunks, length)
}

const gzipEntry = async (
  filename: string,
  bytes: Buffer,
  includeFiles: boolean,
): Promise<{ entries: ArchiveEntry[]; files: Map<string, Buffer> }> => {
  const output = await gunzipCapped(bytes, MAX_FILE_BYTES)
  const name = filename.replace(/\.gz$/i, '') || 'file'
  validateName(name)
  return {
    entries: [asEntry(name, output.length, false)],
    files: includeFiles ? new Map([[name, output]]) : new Map(),
  }
}

export const readArchive = async (
  filename: string,
  bytes: Buffer,
  includeFiles = false,
  onlyEntry?: string,
): Promise<{ entries: ArchiveEntry[]; files: Map<string, Buffer> }> => {
  const kind = archiveKind(filename)
  if (!kind || bytes.length > ARCHIVE_MAX_BYTES) throw new Error('Unsupported or oversized archive')
  if (kind === 'gzip') return gzipEntry(filename, bytes, includeFiles)
  return withArchiveFile(bytes, async (path) => {
    const { entries, sourceNames } = await listContainer(path)
    const files = new Map<string, Buffer>()
    if (includeFiles) {
      const zipFiles = /\.zip$/i.test(filename)
        ? await readOrdinaryZipFiles(bytes, entries, sourceNames, onlyEntry)
        : undefined
      for (const entry of entries) {
        if (entry.isDirectory) continue
        if (onlyEntry !== undefined && entry.name !== onlyEntry) continue
        const zipFile = zipFiles?.get(entry.name)
        if (zipFile) {
          files.set(entry.name, zipFile)
          continue
        }
        const { stdout } = await run(archiveCommand, ['-xOf', path, '--', sourceNames.get(entry.name) ?? entry.name], {
          encoding: 'buffer', maxBuffer: MAX_FILE_BYTES + 1, timeout: 30_000,
        })
        if (stdout.length !== entry.size) throw new Error('Archive entry size changed')
        files.set(entry.name, stdout)
      }
    }
    return { entries, files }
  })
}
