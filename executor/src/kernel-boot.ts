import { readFile } from 'node:fs/promises'
import { PersonalInferenceProtectionError } from './personal-inference-paths.js'

/** Linux start jiffies are per-boot; a PID/start pair alone is not a reboot identity. */
export const currentKernelBootId = async (): Promise<string | undefined> => {
  if (process.platform !== 'linux') return undefined
  const bootId = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim()
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(bootId)) {
    throw new PersonalInferenceProtectionError('personal_inference_runtime_unverified')
  }
  return bootId
}
