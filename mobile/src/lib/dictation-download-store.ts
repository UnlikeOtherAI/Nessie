import { type Directory, File } from 'expo-file-system'
import { createDownloadResumable } from 'expo-file-system/legacy'
import { sha256 } from '@noble/hashes/sha2.js'
import { partIdentity, type DownloadStore, type ModelFile } from './dictation-download'

export const verifiedFile = async (file: File, expected: ModelFile): Promise<boolean> => {
  if (!file.exists || file.size !== expected.bytes) return false
  const hash = sha256.create()
  const handle = file.open()
  try {
    while ((handle.offset ?? 0) < expected.bytes) {
      hash.update(handle.readBytes(256 * 1024))
      // Let download progress/bridge messages through between bounded reads.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  } finally { handle.close() }
  return Array.from(hash.digest(), (byte) => byte.toString(16).padStart(2, '0')).join('') === expected.sha256
}

/** Model files, their `.part`, its catalogue identity and the chunk in flight, side by side. */
export const fileStore = (directory: Directory): DownloadStore => {
  const final = (file: ModelFile) => new File(directory, file.name)
  const part = (file: ModelFile) => new File(directory, `${file.name}.part`)
  const identity = (file: ModelFile) => new File(directory, `${file.name}.part.json`)
  const chunk = (file: ModelFile) => new File(directory, `${file.name}.chunk`)
  const remove = (file: File) => { if (file.exists) file.delete() }
  const partBytes = (file: ModelFile) => (part(file).exists ? part(file).size : 0)
  const partIdentityOf = (file: ModelFile) => {
    const record = identity(file)
    // The identity is a few hundred bytes; anything larger is not ours.
    return record.exists && record.size < 4096 ? record.textSync() : null
  }
  return {
    complete: (file) => verifiedFile(final(file), file),
    presentBytes: (file) => {
      if (final(file).exists && final(file).size === file.bytes) return file.bytes
      return partIdentityOf(file) === partIdentity(file) ? partBytes(file) : 0
    },
    partBytes,
    partIdentity: partIdentityOf,
    startPart: (file, value) => {
      remove(part(file)); remove(chunk(file))
      // The previous implementation's restart-only file.
      remove(new File(directory, `${file.name}.partial`))
      identity(file).write(value)
    },
    fetchChunk: async (file, start, end, written) => {
      remove(chunk(file))
      const transfer = createDownloadResumable(file.url, chunk(file).uri,
        { headers: { Range: `bytes=${start}-${end}` } }, (progress) => written(progress.totalBytesWritten))
      const result = await transfer.downloadAsync()
      if (!result) throw new Error('download')
      const headers = Object.fromEntries(Object.entries(result.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]))
      return { status: result.status, contentRange: headers['content-range'] ?? null, bytes: chunk(file).exists ? chunk(file).size : 0 }
    },
    appendChunk: (file) => {
      const target = part(file)
      if (!target.exists) target.create()
      target.write(chunk(file).bytesSync(), { append: true })
      remove(chunk(file))
    },
    replacePartWithChunk: (file) => { remove(part(file)); chunk(file).move(part(file)) },
    discardChunk: (file) => remove(chunk(file)),
    verifyPart: (file) => verifiedFile(part(file), file),
    install: (file) => {
      remove(final(file))
      part(file).move(final(file))
      remove(identity(file))
    },
  }
}
