import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'
import { PERSONAL_INFERENCE_GUARD_VERSION } from '@nessie/schemas'
import { createCodingProcessControl } from './coding-session/process-control.js'
import { PersonalInferenceProtectionError, personalInferenceDirectory } from './personal-inference-paths.js'
import { collectExecutorRuntimeFacts, packagedRuntimeDirectory, verifyExecutorRuntime } from './runtime-integrity.js'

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
}).strict()

export type ManagedLinuxInventory = Readonly<z.infer<typeof InventorySchema>>
const rejected = (): PersonalInferenceProtectionError =>
  new PersonalInferenceProtectionError('personal_inference_managed_inventory_unverified')

const helperEnvironment = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith('NODE_') && !key.startsWith('LD_') && !key.startsWith('DYLD_')
  && !key.startsWith('NESSIE_TEST_') && !key.startsWith('NESSIE_EXECUTOR_NATIVE_')
  && !key.startsWith('NESSIE_MANAGED_')
  && !['GCONV_PATH', 'LOCPATH', 'GLIBC_TUNABLES', 'OPENSSL_CONF', 'OPENSSL_MODULES'].includes(key)))

/**
 * Actual native Linux creation/probe evidence under its retained kernel launch
 * barriers. A durable public transition claim fences later launches if this
 * helper exits before release. This proves managed Linux launch custody, not
 * credential-inaccessible isolation or Windows service compatibility.
 */
export const withManagedLinuxInventory = async <T>(
  work: (inventory: ManagedLinuxInventory) => Promise<T>,
): Promise<T> => {
  if (process.platform !== 'linux' || process.env.NESSIE_EXECUTOR_PACKAGED_CLI !== '1') throw rejected()
  const directory = packagedRuntimeDirectory()
  const facts = await collectExecutorRuntimeFacts(directory, { runningBundlePath: process.argv[1] ?? '' })
  if (!verifyExecutorRuntime(facts).ok || facts.digests['nessie-executor-native'] === undefined) throw rejected()
  const own = await createCodingProcessControl().identify(process.pid)
  if (!own?.startedAt) throw rejected()
  const nonce = randomBytes(32).toString('hex')
  const child = spawn(join(directory, 'nessie-executor-native'), ['managed-inventory-barrier', nonce], {
    env: helperEnvironment(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  })
  let closed = false
  const stopped = new Promise<void>((resolve) => { child.once('close', () => { closed = true; resolve() }) })
  const awaitStop = async (): Promise<void> => {
    if (closed) return
    let timeout: NodeJS.Timeout | undefined
    try {
      await Promise.race([stopped, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(rejected()), 3_000)
      })])
    } finally { if (timeout) clearTimeout(timeout) }
  }
  const stop = async (): Promise<void> => {
    child.stdin.destroy()
    if (!closed) child.kill('SIGKILL')
    try { await awaitStop() } catch (error: unknown) {
      // The native transition claim survives an unknown stop. Never report
      // lock clearance; a later managed launch independently reconciles it.
      child.stdout.destroy()
      child.unref()
      throw error
    }
  }
  const inventory = await new Promise<ManagedLinuxInventory>((resolve, reject) => {
    let output = Buffer.alloc(0)
    const timer = setTimeout(() => reject(rejected()), 15_000)
    const fail = () => { clearTimeout(timer); reject(rejected()) }
    child.once('error', fail)
    child.once('close', fail)
    child.stdin.once('error', fail)
    child.stdout.on('data', (chunk: Buffer) => {
      output = Buffer.concat([output, chunk])
      if (output.length > 512 * 1024) { fail(); return }
      const newline = output.indexOf(10)
      if (newline < 0) return
      try {
        const parsed = InventorySchema.parse(JSON.parse(output.subarray(0, newline).toString('utf8')))
        const ownRecord = parsed.records.find((record) => record.childPid === process.pid
          && record.childStartedAt === own.startedAt)
        if (parsed.nonce !== nonce || parsed.root !== personalInferenceDirectory() || !ownRecord
          || parsed.records.some((record) => record.releaseDigest !== parsed.releaseDigest)
          || new Set(parsed.records.map((record) => record.childPid)).size !== parsed.records.length) {
          throw rejected()
        }
        clearTimeout(timer)
        resolve(parsed)
      } catch { fail() }
    })
  }).catch(async (error: unknown) => {
    await stop()
    throw error
  })
  try {
    if (closed) throw rejected()
    const result = await work(inventory)
    if (closed) throw rejected()
    child.stdin.end('release\n')
    await awaitStop()
    if (child.exitCode !== 0) throw rejected()
    return result
  } finally {
    // EOF/exit releases only the kernel lock. Persistent credential fences,
    // outboxes and usage uncertainty are never cleared by this adapter.
    if (!closed) await stop()
  }
}
