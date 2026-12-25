import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { openSecret, sealSecret } from './sealed-secret.js'
import type { EncryptionKeyRingInput } from './secret-crypto.js'

const compress = promisify(gzip)
const decompress = promisify(gunzip)
const marker = Buffer.from('NessieCheckpoint1\n')
export const MAX_CRASH_STATE_BYTES = 64_000_000

// Bind custody to the exact run and, for inline workers, the worker within it.
export const checkpointPurpose = (runId: string, workerKey?: string): string =>
  'run.checkpoint.' + createHash('sha256').update(JSON.stringify([runId, workerKey ?? null])).digest('hex')

export class CheckpointSerializationError extends Error {
  constructor() { super('Checkpoint cannot be serialized') }
}

export const encodeCheckpointState = async (
  state: object, purpose: string, ring: EncryptionKeyRingInput,
): Promise<Buffer<ArrayBuffer>> => {
  let bytes: Buffer
  try { bytes = Buffer.from(JSON.stringify(state), 'utf8') }
  catch { throw new CheckpointSerializationError() }
  if (bytes.byteLength > MAX_CRASH_STATE_BYTES) {
    throw new Error(`Crash state exceeds the ${MAX_CRASH_STATE_BYTES} byte durable-state budget`)
  }
  // Compress before sealing. Pending arguments and counter keys must resume
  // exactly, including when an argument is a credential.
  const packed = await compress(bytes)
  const sealed = sealSecret(ring, packed.toString('base64'), purpose)
  return Buffer.concat([marker, Buffer.from(sealed)])
}

export const decodeCheckpointState = async (json: unknown, archive: Uint8Array | null | undefined,
  purpose: string, ring: EncryptionKeyRingInput | (() => EncryptionKeyRingInput)): Promise<unknown> => {
  if (!archive) return json
  let bytes = Buffer.from(archive)
  if (bytes.subarray(0, marker.length).equals(marker)) {
    const ciphertext = bytes.toString('utf8', marker.length)
    const packed = openSecret(typeof ring === 'function' ? ring() : ring, ciphertext, purpose)
    bytes = Buffer.from(packed, 'base64')
  }
  // Legacy archive rows are gzip, and legacy small rows used the JSON column.
  return JSON.parse((await decompress(bytes, { maxOutputLength: MAX_CRASH_STATE_BYTES })).toString('utf8')) as unknown
}
