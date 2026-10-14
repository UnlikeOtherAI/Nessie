import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { PERSONAL_INFERENCE_GUARD_VERSION } from '@nessie/schemas'
import { createAdmissionProcessInspector } from './personal-admission-lock.js'
import { PersonalInferenceProtectionError, personalInferenceDirectory } from './personal-inference-paths.js'
import { collectExecutorRuntimeFacts, packagedRuntimeDirectory, verifyExecutorRuntime } from './runtime-integrity.js'
import { acquireNativeControlLease } from './native-control-lease.js'

const RecordSchema = z.object({
  protocolVersion: z.literal(1), guardVersion: z.literal(PERSONAL_INFERENCE_GUARD_VERSION),
  bootId: z.string().uuid(), supervisorPid: z.number().int().positive(),
  supervisorStartedAt: z.string().regex(/^\d+$/u),
  childPid: z.number().int().positive(), childStartedAt: z.string().regex(/^\d+$/u),
  releaseDigest: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
const InventorySchema = z.object({
  status: z.literal('verified'), protocolVersion: z.literal(1), nonce: z.string().regex(/^[a-f0-9]{64}$/u),
  root: z.string(), guardVersion: z.literal(PERSONAL_INFERENCE_GUARD_VERSION),
  releaseDigest: z.string().regex(/^[a-f0-9]{64}$/u), records: z.array(RecordSchema).max(256),
  machineEpoch: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
}).strict()

export type ManagedRuntimeInventory = Readonly<z.infer<typeof InventorySchema>>
const rejected = (): PersonalInferenceProtectionError =>
  new PersonalInferenceProtectionError('personal_inference_managed_inventory_unverified')

/**
 * Actual native Linux creation/probe evidence under its retained kernel launch
 * barriers. A durable public transition claim fences later launches if this
 * helper exits before release. This proves managed Linux launch custody, not
 * credential-inaccessible isolation or Windows service compatibility.
 */
export const withManagedRuntimeInventory = async <T>(
  work: (inventory: ManagedRuntimeInventory) => Promise<T>,
): Promise<T> => {
  if (process.platform !== 'linux' || process.env.NESSIE_EXECUTOR_PACKAGED_CLI !== '1') throw rejected()
  const directory = packagedRuntimeDirectory()
  const facts = await collectExecutorRuntimeFacts(directory, { runningBundlePath: process.argv[1] ?? '' })
  if (!verifyExecutorRuntime(facts).ok || facts.digests['nessie-executor-native'] === undefined) throw rejected()
  const own = await createAdmissionProcessInspector().identify(process.pid)
  if (!own?.startedAt) throw rejected()
  const nonce = randomBytes(32).toString('hex')
  const held = await acquireNativeControlLease({ helper: join(directory, 'nessie-executor-native'),
    command: 'managed-inventory-barrier', nonce,
    parse: value => {
      const parsed = InventorySchema.parse(value)
      const ownRecord = parsed.records.find(record => record.childPid === process.pid
        && record.childStartedAt === own.startedAt)
      if (parsed.nonce !== nonce || parsed.root !== personalInferenceDirectory() || !ownRecord
        || parsed.records.some(record => record.releaseDigest !== parsed.releaseDigest)
        || new Set(parsed.records.map(record => record.childPid)).size !== parsed.records.length) throw rejected()
      return parsed
    },
  })
  try {
    held.assertLive()
    const result = await work(held.value)
    held.assertLive()
    await held.release()
    return result
  } finally { await held.abort() }
}
