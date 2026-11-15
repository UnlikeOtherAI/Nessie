/**
 * Resumable model download, independent of React Native so it can be tested.
 * Each file grows a `.part` in bounded HTTP `Range` chunks: a dropped network,
 * a killed app or a restarted phone loses at most the chunk in flight. The size
 * and SHA-256 are checked only on the completed file.
 */
export type ModelFile = { name: string; url: string; bytes: number; sha256: string }
export type ChunkResult = { status: number; contentRange: string | null; bytes: number }
export type DownloadStore = {
  /** The installed file exists with this size and hash. */
  complete(file: ModelFile): Promise<boolean>
  /** Bytes the installed file or the `.part` holds, without hashing; for progress. */
  presentBytes(file: ModelFile): number
  partBytes(file: ModelFile): number
  /** The catalogue identity the `.part` was started for, if any. */
  partIdentity(file: ModelFile): string | null
  /** Discard any `.part` and record the identity of the one that follows. */
  startPart(file: ModelFile, identity: string): void
  /** GET `bytes=start-end` into a chunk file, replacing any earlier one. */
  fetchChunk(file: ModelFile, start: number, end: number, written: (bytes: number) => void): Promise<ChunkResult>
  appendChunk(file: ModelFile): void
  /** The server ignored `Range`: the chunk file holds the whole file. */
  replacePartWithChunk(file: ModelFile): void
  discardChunk(file: ModelFile): void
  verifyPart(file: ModelFile): Promise<boolean>
  /** Move the verified `.part` into place and forget its identity. */
  install(file: ModelFile): void
}
export const CHUNK_BYTES = 8 * 2 ** 20

/** A republished file changes its hash, so the old `.part` can never continue. */
export const partIdentity = (file: ModelFile) =>
  JSON.stringify({ url: file.url, bytes: file.bytes, sha256: file.sha256 })

/** Bytes already on disk, reported before anything is hashed or fetched. */
export const resumedBytes = (files: readonly ModelFile[], store: DownloadStore) =>
  files.reduce((sum, file) => sum + Math.min(file.bytes, store.presentBytes(file)), 0)

const downloadFile = async (
  file: ModelFile, store: DownloadStore, report: (bytes: number) => void, chunkBytes: number,
) => {
  const identity = partIdentity(file)
  if (store.partIdentity(file) !== identity || store.partBytes(file) > file.bytes) store.startPart(file, identity)
  let offset = store.partBytes(file)
  report(offset)
  while (offset < file.bytes) {
    const end = Math.min(offset + chunkBytes, file.bytes) - 1
    const start = offset
    const result = await store.fetchChunk(file, start, end, (bytes) => report(start + Math.min(bytes, end - start + 1)))
    if (result.status === 206) {
      if (result.contentRange !== `bytes ${start}-${end}/${file.bytes}` || result.bytes !== end - start + 1) {
        // The server no longer serves these bytes; start the file again next time.
        store.discardChunk(file)
        store.startPart(file, identity)
        throw new Error('integrity')
      }
      store.appendChunk(file)
      offset = end + 1
    } else if (result.status === 200) {
      // No Range support: the whole file arrived, so it restarts from zero.
      if (result.bytes !== file.bytes) { store.discardChunk(file); throw new Error('download') }
      store.replacePartWithChunk(file)
      offset = file.bytes
    } else {
      store.discardChunk(file)
      throw new Error('download')
    }
    report(offset)
  }
  if (!await store.verifyPart(file)) {
    store.startPart(file, identity)
    throw new Error('integrity')
  }
  store.install(file)
}

/** Downloads every missing file; already verified files are skipped. */
export const downloadModelFiles = async (
  files: readonly ModelFile[], store: DownloadStore, progress: (bytes: number) => void, chunkBytes = CHUNK_BYTES,
) => {
  const present = files.map(file => Math.min(file.bytes, store.presentBytes(file)))
  const reportAll = (index: number, bytes: number) => {
    present[index] = bytes
    progress(present.reduce((sum, value) => sum + value, 0))
  }
  progress(present.reduce((sum, value) => sum + value, 0))
  for (const [index, file] of files.entries()) {
    if (await store.complete(file)) { reportAll(index, file.bytes); continue }
    await downloadFile(file, store, bytes => reportAll(index, bytes), chunkBytes)
  }
}
