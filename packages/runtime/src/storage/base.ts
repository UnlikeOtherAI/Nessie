import { Readable, Transform } from 'node:stream'

import type { GcsStorageClient } from '../gcs-storage.js'

/**
 * Blob storage abstraction for the file-upload / attachments slice.
 *
 * The streaming methods (`putStream`/`getStream`) are the load-bearing API —
 * uploads can be up to 5 GB, so callers must never buffer a whole file in
 * memory. `put`/`get` (Buffer) remain as thin convenience wrappers for the few
 * small callers (avatars, brand logo, the worker base64 tool); they are
 * implemented in terms of the streaming methods by {@link StreamingStorage}.
 *
 * Backends are selected from `NessieConfig.storage.provider`:
 *   - `filesystem` (default) — writes under a configured base directory.
 *   - `s3` — S3-compatible object storage (production uses self-hosted MinIO).
 *   - `gcs` — legacy buffered path; retained but not used in production.
 */
/**
 * How an object is written. `cacheControl` is stored with the object and is
 * what the store answers an anonymous reader with — only a public object
 * (`FileService.publishPublicObject`) sets it; a backend that serves nothing
 * directly (`filesystem`, `gcs`) ignores it.
 */
export type PutStreamOptions = { mime: string; abortSignal?: AbortSignal; cacheControl?: string }
/** Inclusive byte bounds; implementations must request only this range from the store. */
export type StorageByteRange = { start: number; end: number }

export type Storage = {
  putStream(
    key: string,
    body: Readable,
    opts: PutStreamOptions,
  ): Promise<{ bytesWritten: number }>
  getStream(key: string, range?: StorageByteRange): Promise<Readable | null>
  put(key: string, bytes: Buffer, mime: string): Promise<void>
  get(key: string): Promise<Buffer | null>
  delete(key: string): Promise<void>
  /**
   * A URL that fetches this one object directly from the store, bypassing the
   * API for the life of the signature.
   *
   * **Optional on purpose.** A backend that cannot mint one — `filesystem`,
   * which has no addressable object at all, and `s3` on a deployment that has
   * not declared a client-reachable `publicEndpoint` — simply does not
   * implement it, and every caller falls back to proxying the bytes. There is
   * no failure mode here: an absent method is the same download over a
   * different route, so the capability can never be a precondition.
   */
  signedDownloadUrl?(key: string, request: SignedDownloadRequest): Promise<string>
}

/**
 * What the signature is allowed to fetch and how the store must answer it.
 * `mime` and `disposition` are pinned INTO the signature so the object cannot
 * be re-served under a type or a filename the API did not choose — the proxy
 * path sets exactly the same two headers.
 */
export type SignedDownloadRequest = {
  expiresInSeconds: number
  filename: string
  mime: string
  disposition: 'attachment' | 'inline'
}

export type StorageConfig = {
  provider: 'filesystem' | 'gcs' | 's3'
  bucket?: string
  localPath?: string
  gcsClient?: GcsStorageClient
  endpoint?: string
  region?: string
  forcePathStyle?: boolean
  accessKeyId?: string
  secretAccessKey?: string
  /**
   * The store's address as a *client* sees it. Separate from `endpoint`, which
   * is the address this process reaches the store on, and the switch that
   * decides whether `signedDownloadUrl` exists at all. See the field's comment
   * in `packages/config/src/index.ts` for what setting it asserts.
   */
  publicEndpoint?: string
}

/** A pass-through Transform that tallies the bytes flowing through it. */
export const byteCounter = (): { stream: Transform; readonly bytes: number } => {
  let bytes = 0
  const stream = new Transform({
    transform(chunk: Buffer, _enc, cb): void {
      bytes += chunk.length
      cb(null, chunk)
    },
  })
  return {
    stream,
    get bytes(): number {
      return bytes
    },
  }
}

/** Drain a Readable into a single Buffer (only for known-small objects). */
export const collectStream = async (readable: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of readable) {
    if (typeof chunk === 'string') {
      chunks.push(Buffer.from(chunk))
    } else {
      chunks.push(Buffer.from(chunk as Uint8Array))
    }
  }
  return Buffer.concat(chunks)
}

/**
 * Base class wiring the Buffer `put`/`get` convenience methods to the streaming
 * primitives so each backend only implements `putStream`/`getStream`/`delete`.
 */
export abstract class StreamingStorage implements Storage {
  abstract putStream(
    key: string,
    body: Readable,
    opts: PutStreamOptions,
  ): Promise<{ bytesWritten: number }>

  abstract getStream(key: string, range?: StorageByteRange): Promise<Readable | null>

  abstract delete(key: string): Promise<void>

  async put(key: string, bytes: Buffer, mime: string): Promise<void> {
    await this.putStream(key, Readable.from(bytes), { mime })
  }

  async get(key: string): Promise<Buffer | null> {
    const stream = await this.getStream(key)
    return stream ? collectStream(stream) : null
  }
}
