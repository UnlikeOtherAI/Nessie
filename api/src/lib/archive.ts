import { execFile, spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { createGunzip, gunzipSync } from 'node:zlib'
import { readOrdinaryZipFiles } from './archive-zip.js'
import { readZipEntryText, ZIP_ENTRY_PEEK_MAX_BYTES } from './zip.js'

const run = promisify(execFile)
const archiveCommand = process.platform === 'win32' ? 'tar' : 'bsdtar'
export const ARCHIVE_MAX_BYTES = 64 * 1024 * 1024
export const ARCHIVE_ENTRY_PEEK_MAX_BYTES = ZIP_ENTRY_PEEK_MAX_BYTES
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

const gzipEntry = (filename: string, bytes: Buffer): { entries: ArchiveEntry[]; files: Map<string, Buffer> } => {
  const output = gunzipSync(bytes, { maxOutputLength: MAX_FILE_BYTES + 1 })
  if (output.length > MAX_FILE_BYTES) throw new Error('Archive file is too large')
  const name = filename.replace(/\.gz$/i, '') || 'file'
  validateName(name)
  return { entries: [asEntry(name, output.length, false)], files: new Map([[name, output]]) }
}

const gunzipPrefix = async (bytes: Buffer, maxBytes: number): Promise<{ text: string; truncated: boolean }> => {
  const gunzip = createGunzip({ chunkSize: 16 * 1024 })
  const source = Readable.from([bytes])
  const chunks: Buffer[] = []
  let size = 0
  source.pipe(gunzip)
  try {
    for await (const chunk of gunzip) {
      const part = chunk as Buffer
      const prefix = part.subarray(0, maxBytes + 1 - size)
      chunks.push(prefix)
      size += prefix.length
      if (size > maxBytes) break
    }
  } finally {
    source.destroy()
    gunzip.destroy()
  }
  const data = Buffer.concat(chunks, size)
  const truncated = data.length > maxBytes
  return { text: data.subarray(0, maxBytes).toString('utf8'), truncated }
}

const readContainerEntryPrefix = async (
  archivePath: string,
  sourceName: string,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> => new Promise((resolvePromise, rejectPromise) => {
  const child = spawn(archiveCommand, ['-xOf', archivePath, '--', sourceName], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const chunks: Buffer[] = []
  let size = 0
  let truncated = false
  let settled = false
  const finish = (error?: Error) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    if (error) {
      rejectPromise(error)
      return
    }
    const data = Buffer.concat(chunks, size)
    resolvePromise({
      text: data.subarray(0, maxBytes).toString('utf8'),
      truncated: truncated || data.length > maxBytes,
    })
  }
  const timer = setTimeout(() => {
    child.kill()
    finish(new Error('Archive entry extraction timed out'))
  }, 30_000)

  child.stdout.on('data', (chunk: Buffer) => {
    if (truncated || settled) return
    const prefix = chunk.subarray(0, maxBytes + 1 - size)
    chunks.push(prefix)
    size += prefix.length
    if (size > maxBytes) {
      truncated = true
      child.stdout.destroy()
      child.kill()
    }
  })
  child.on('error', (error) => finish(error))
  child.on('close', (code) => {
    if (truncated || code === 0) finish()
    else finish(new Error(`Archive entry extraction failed (${code ?? 'signal'})`))
  })
})

export const readArchiveEntry = async (
  filename: string,
  bytes: Buffer,
  targetPath: string,
  maxBytes = ARCHIVE_ENTRY_PEEK_MAX_BYTES,
): Promise<{ text: string; truncated: boolean } | null> => {
  const kind = archiveKind(filename)
  if (!kind || bytes.length > ARCHIVE_MAX_BYTES) throw new Error('Unsupported or oversized archive')
  if (kind === 'gzip') {
    const name = filename.replace(/\.gz$/i, '') || 'file'
    validateName(name)
    if (name !== targetPath || !asEntry(name, 0, false).isText) return null
    return gunzipPrefix(bytes, maxBytes)
  }
  return withArchiveFile(bytes, async (path) => {
    const { entries, sourceNames } = await listContainer(path)
    const entry = entries.find((row) => row.name === targetPath && row.isText)
    if (!entry) return null
    const sourceName = sourceNames.get(entry.name) ?? entry.name
    if (/\.zip$/i.test(filename) && maxBytes === ZIP_ENTRY_PEEK_MAX_BYTES) {
      try {
        const preview = await readZipEntryText(bytes, sourceName)
        if (preview) return preview
      } catch {
        // Fall back to libarchive for ZIP compression methods outside store/deflate.
      }
    }
    return readContainerEntryPrefix(path, sourceName, maxBytes)
  })
}

const extractSinglePass = async (
  archivePath: string,
  entries: readonly ArchiveEntry[],
  zipFiles: ReadonlyMap<string, Buffer> | undefined,
): Promise<Map<string, Buffer>> => {
  const files = new Map<string, Buffer>()
  const needsDiskExtract = entries.some((entry) => !entry.isDirectory && !zipFiles?.has(entry.name))
  let extractDir: string | null = null
  if (needsDiskExtract) {
    extractDir = join(dirname(archivePath), 'extracted')
    await mkdir(extractDir, { mode: 0o700 })
    await run(archiveCommand, ['-xf', archivePath, '-C', extractDir], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: 30_000,
    })
  }
  let totalRead = 0
  const rootPrefix = extractDir ? `${resolve(extractDir)}${sep}` : ''
  for (const entry of entries) {
    if (entry.isDirectory) continue
    const zipFile = zipFiles?.get(entry.name)
    if (zipFile) {
      totalRead += zipFile.length
      if (totalRead > MAX_OUTPUT_BYTES) throw new Error('Archive expands beyond limit')
      files.set(entry.name, zipFile)
      continue
    }
    if (!extractDir) throw new Error('Archive extraction directory missing')
    const candidate = resolve(extractDir, ...entry.name.split('/'))
    if (!candidate.startsWith(rootPrefix)) throw new Error('Unsafe archive entry')
    const info = await lstat(candidate)
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('Archive contains a non-file entry')
    if (info.size !== entry.size) throw new Error('Archive entry size changed')
    totalRead += info.size
    if (totalRead > MAX_OUTPUT_BYTES) throw new Error('Archive expands beyond limit')
    const content = await readFile(candidate)
    if (content.length !== entry.size) throw new Error('Archive entry size changed')
    files.set(entry.name, content)
  }
  return files
}

export const readArchive = async (
  filename: string,
  bytes: Buffer,
  includeFiles = false,
): Promise<{ entries: ArchiveEntry[]; files: Map<string, Buffer> }> => {
  const kind = archiveKind(filename)
  if (!kind || bytes.length > ARCHIVE_MAX_BYTES) throw new Error('Unsupported or oversized archive')
  if (kind === 'gzip') return gzipEntry(filename, bytes)
  return withArchiveFile(bytes, async (path) => {
    const { entries, sourceNames } = await listContainer(path)
    if (!includeFiles) return { entries, files: new Map<string, Buffer>() }
    const zipFiles = /\.zip$/i.test(filename) ? await readOrdinaryZipFiles(bytes, entries, sourceNames) : undefined
    const files = await extractSinglePass(path, entries, zipFiles)
    return { entries, files }
  })
}
