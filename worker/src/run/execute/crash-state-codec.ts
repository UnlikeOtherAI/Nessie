import { decodeCheckpointState, encodeCheckpointState, type EncryptionKeyRingInput } from '@nessie/runtime'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

export { checkpointPurpose, MAX_CRASH_STATE_BYTES } from '@nessie/runtime'

export const encodeCrashState = (state: object, purpose: string, ring?: EncryptionKeyRingInput) =>
  encodeCheckpointState(state, purpose, ring ?? resolveWorkerAtRestKeyRing())

export const decodeCrashState = (json: unknown, archive: Uint8Array | null | undefined,
  purpose: string, ring?: EncryptionKeyRingInput) =>
  decodeCheckpointState(json, archive, purpose, ring ?? resolveWorkerAtRestKeyRing)
