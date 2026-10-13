import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, open, readFile, realpath, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { createCodingProcessControl } from './coding-session/process-control.js'
import { PersonalInferenceProtectionError } from './personal-inference-paths.js'
import { assertOwnerOnlyStatePath, secureOwnerOnlyStateFile, type StateSecurityDeps } from './state-security.js'

export type AdmissionProcessIdentity = { pid: number; startedAt: string }
export type AdmissionProcessInspector = {
  identify: (pid: number) => Promise<AdmissionProcessIdentity | undefined>
  /** Undefined identity can also mean I/O failure; only confirmed absence permits recovery. */
  isAlive: (pid: number) => boolean
}
type Claim = AdmissionProcessIdentity & { version: 1; token: string }
type Observation = { claim: Claim; ino: number; dev: number }

export type PersonalAdmissionLockOptions = {
  security?: StateSecurityDeps
  processes?: AdmissionProcessInspector
  /** Deterministic crash boundaries for tests; production provides neither. */
  beforePublish?: () => Promise<void>
  afterPublish?: () => Promise<void>
  afterRecoveryPublish?: () => Promise<void>
}

const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
const START = /^[0-9]+$/u
const fail = (code: string): never => { throw new PersonalInferenceProtectionError(code) }
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

export const createAdmissionProcessInspector = (): AdmissionProcessInspector => {
  const control = createCodingProcessControl()
  return {
    identify: async (pid) => {
      const result = await control.identify(pid)
      return result?.startedAt ? { pid: result.pid, startedAt: result.startedAt } : undefined
    },
    isAlive: (pid) => {
      try { process.kill(pid, 0); return true }
      catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH' }
    },
  }
}

const sameObservation = (left: Observation, right: Observation): boolean =>
  left.ino === right.ino && left.dev === right.dev && left.claim.token === right.claim.token
  && left.claim.pid === right.claim.pid && left.claim.startedAt === right.claim.startedAt

/**
 * Fully publish the process-generation claim before the canonical name exists.
 * A crash during writing/security/sync leaves only an unreferenced unique draft;
 * no competitor can observe an ownerless canonical admission lock.
 */
export const acquireOwnerStateLock = async (
  directory: string, lockName: 'admission.lock' | 'mutation.lock' | 'native-writer-admission.lock',
  options: PersonalAdmissionLockOptions = {},
): Promise<{ release: () => Promise<void> }> => {
  await assertOwnerOnlyStatePath(directory, 'directory', options.security)
  const canonicalDirectory = await realpath(directory)
  const processes = options.processes ?? createAdmissionProcessInspector()
  const owner = await processes.identify(process.pid)
  if (!owner || owner.pid !== process.pid || !START.test(owner.startedAt)) {
    return fail('personal_inference_runtime_unverified')
  }

  const observe = async (path: string): Promise<Observation | null> => {
    try {
      const before = await lstat(path)
      await assertOwnerOnlyStatePath(path, 'file', options.security)
      const bytes = await readFile(path)
      if (bytes.length > 4096) return fail('personal_inference_admission_invalid')
      let claim: Claim
      try { claim = JSON.parse(bytes.toString('utf8')) as Claim }
      catch { return fail('personal_inference_admission_invalid') }
      if (!claim || claim.version !== 1 || !Number.isSafeInteger(claim.pid) || claim.pid < 1
        || typeof claim.startedAt !== 'string' || !START.test(claim.startedAt)
        || typeof claim.token !== 'string' || !TOKEN.test(claim.token)) {
        return fail('personal_inference_admission_invalid')
      }
      const after = await lstat(path)
      if (before.ino !== after.ino || before.dev !== after.dev) return null
      return { claim, ino: after.ino, dev: after.dev }
    } catch (error) {
      if (missing(error)) return null
      throw error
    }
  }

  const deadGeneration = async (claim: Claim): Promise<boolean> => {
    // A different kernel start identity proves PID reuse. Missing identity
    // alone proves nothing: an inaccessible/live process is never stolen.
    const current = await processes.identify(claim.pid)
    return current ? current.startedAt !== claim.startedAt : !processes.isAlive(claim.pid)
  }

  const acquire = async (path: string, lineage = new Set<string>()): Promise<{
    observation: Observation; release: () => Promise<void>
  }> => {
    const claim: Claim = { ...owner, version: 1, token: randomUUID() }
    const draft = join(canonicalDirectory, `admission-claim-${claim.token}.json`)
    const file = await open(draft, 'wx', 0o600)
    try {
      try { await file.writeFile(`${JSON.stringify(claim)}\n`); await file.sync() }
      finally { await file.close() }
      await secureOwnerOnlyStateFile(draft, options.security)
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (lineage.size === 0) await options.beforePublish?.()
        try {
          await link(draft, path)
          const metadata = await lstat(path)
          const observation = { claim, ino: metadata.ino, dev: metadata.dev }
          if (lineage.size === 0) await options.afterPublish?.()
          return { observation, release: async () => {
            const current = await observe(path)
            if (!current || !sameObservation(observation, current)) {
              return fail('personal_inference_admission_fenced')
            }
            await unlink(path)
          } }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
        const previous = await observe(path)
        if (!previous) continue
        if (!await deadGeneration(previous.claim)) return fail('personal_inference_admission_busy')

        // Recovery is serialized FOR THIS EXACT GENERATION. Its lock is itself
        // atomically owner-published and recoverable after a reclaimer crash.
        // Names use the generation token, not path spelling or wall-clock age.
        if (lineage.has(previous.claim.token)) return fail('personal_inference_admission_invalid')
        const nextLineage = new Set([...lineage, previous.claim.token])
        const recoveryPath = join(dirname(path), `admission-recovery-${
          createHash('sha256').update(previous.claim.token).digest('hex')
        }.lock`)
        const recovery = await acquire(recoveryPath, nextLineage)
        try {
          await options.afterRecoveryPublish?.()
          const current = await observe(path)
          if (current && sameObservation(previous, current) && await deadGeneration(current.claim)) {
            // No other reclaimer of this generation can replace the canonical
            // name until this recovery owner finishes. The dead owner cannot
            // release it, and a new acquirer cannot publish before this unlink.
            await unlink(path)
          }
        } finally { await recovery.release() }
      }
      return fail('personal_inference_admission_busy')
    } finally {
      await unlink(draft).catch((error: unknown) => { if (!missing(error)) throw error })
    }
  }
  const acquired = await acquire(join(canonicalDirectory, lockName))
  return { release: acquired.release }
}

/** The protection guard owns its canonical admission filename. */
export const acquirePersonalAdmissionLock = (
  directory: string, options: PersonalAdmissionLockOptions = {},
): Promise<{ release: () => Promise<void> }> => acquireOwnerStateLock(directory, 'admission.lock', options)
