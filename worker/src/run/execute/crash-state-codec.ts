import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

const compress = promisify(gzip)
const decompress = promisify(gunzip)
export const INLINE_CRASH_STATE_BYTES = 4_000_000
export const MAX_CRASH_STATE_BYTES = 64_000_000

export const encodeCrashState = async (state: object): Promise<{
  json: string | null; archive: Uint8Array | null
}> => {
  const bytes = Buffer.from(JSON.stringify(state), 'utf8')
  if (bytes.byteLength > MAX_CRASH_STATE_BYTES) {
    throw new Error(`Crash state exceeds the ${MAX_CRASH_STATE_BYTES} byte durable-state budget`)
  }
  return bytes.byteLength <= INLINE_CRASH_STATE_BYTES
    ? { json: bytes.toString('utf8'), archive: null }
    : { json: null, archive: await compress(bytes) }
}

export const decodeCrashArchive = async (archive: Uint8Array): Promise<unknown> =>
  JSON.parse((await decompress(archive, { maxOutputLength: MAX_CRASH_STATE_BYTES })).toString('utf8')) as unknown
