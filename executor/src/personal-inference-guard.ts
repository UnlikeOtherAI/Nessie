import { randomUUID } from 'node:crypto'
import { lstat, open, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import {
  PERSONAL_INFERENCE_GUARD_VERSION, PersonalInferenceAuthoritySchema, PersonalInferencePrincipalSchema,
  personalInferenceAuthorityDecision, type PersonalInferenceAuthority, type PersonalInferencePrincipal,
} from '@nessie/schemas'

import { replaceOwnerOnlyJson } from './owner-only-json.js'
import { createCodingProcessControl } from './coding-session/process-control.js'
import { personalInferenceDirectory, PersonalInferenceProtectionError } from './personal-inference-paths.js'
import {
  assertOwnerOnlyStatePath, ensureOwnerOnlyStateDirectory, type StateSecurityDeps,
} from './state-security.js'

export type PersonalHostRegistration = {
  id: string; pid: number; startedAt: string; label: string; guardVersion: number
  kind: 'runtime' | 'host_execution'; authority: PersonalInferenceAuthority | null
}
export type PersonalInferenceProtection = {
  principal: PersonalInferencePrincipal; backgroundConsentRevision: number | null
}
export type PersonalInferenceGuardState = {
  version: 1; revision: number; protection: PersonalInferenceProtection | null
  registrations: PersonalHostRegistration[]
}

export type PersonalHostExecutionLease = {
  id: string
  /** Only after the admitted process tree is proven stopped, not on transport abort. */
  release: () => Promise<void>
}

export type PersonalInferenceGuardOptions = {
  directory?: string
  security?: StateSecurityDeps
  processIdentity?: () => Promise<{ pid: number; startedAt: string }>
  /** Must enumerate independent/live runtimes, not merely echo this guard's cooperative registry. */
  verifyRuntimeInventory?: (registered: readonly PersonalHostRegistration[]) => Promise<boolean>
}

const initial = (): PersonalInferenceGuardState => ({ version: 1, revision: 0, protection: null, registrations: [] })
const protectionError = (code: string): never => { throw new PersonalInferenceProtectionError(code) }
const ownProcessIdentity = async (): Promise<{ pid: number; startedAt: string }> => {
  const identity = await createCodingProcessControl().identify(process.pid)
  if (!identity?.startedAt) return protectionError('personal_inference_runtime_unverified')
  return { pid: identity.pid, startedAt: identity.startedAt }
}

/**
 * Cooperative admissions under one OS account. It is never claimed as an OS sandbox.
 * Activation has no default compatibility verdict: a later auth consumer MUST prove
 * the independent runtime inventory before it can write a credential.
 */
export class PersonalInferenceGuard {
  private constructor(private readonly options: PersonalInferenceGuardOptions, readonly directory: string) {}

  static open(options: PersonalInferenceGuardOptions = {}): PersonalInferenceGuard {
    return new PersonalInferenceGuard(options, options.directory ?? personalInferenceDirectory())
  }

  private async read(): Promise<PersonalInferenceGuardState> {
    try {
      await assertOwnerOnlyStatePath(this.directory, 'directory', this.options.security)
      const path = join(this.directory, 'guard.json')
      await assertOwnerOnlyStatePath(path, 'file', this.options.security)
      const bytes = await readFile(path)
      if (bytes.length > 1024 * 1024) return protectionError('personal_inference_guard_invalid')
      let state: PersonalInferenceGuardState
      try { state = JSON.parse(bytes.toString('utf8')) as PersonalInferenceGuardState }
      catch { return protectionError('personal_inference_guard_invalid') }
      if (state.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0
        || !Array.isArray(state.registrations) || state.registrations.length > 4096
        || state.protection !== null && (
          !PersonalInferencePrincipalSchema.safeParse(state.protection.principal).success
          || state.protection.backgroundConsentRevision !== null
          && (!Number.isSafeInteger(state.protection.backgroundConsentRevision)
            || state.protection.backgroundConsentRevision < 1))) {
        return protectionError('personal_inference_guard_invalid')
      }
      const ids = new Set<string>()
      for (const item of state.registrations) {
        if (!item || typeof item.id !== 'string' || ids.has(item.id) || !Number.isSafeInteger(item.pid) || item.pid < 1
          || typeof item.startedAt !== 'string' || !item.startedAt || typeof item.label !== 'string'
          || !['runtime', 'host_execution'].includes(item.kind) || !Number.isSafeInteger(item.guardVersion)
          || item.authority !== null && typeof item.authority !== 'object') {
          return protectionError('personal_inference_guard_invalid')
        }
        ids.add(item.id)
      }
      return state
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        const profiles = await lstat(join(this.directory, 'profiles')).catch((missing: unknown) => {
          if ((missing as NodeJS.ErrnoException).code !== 'ENOENT') throw missing
          return null
        })
        if (profiles) return protectionError('personal_inference_guard_missing')
        return initial()
      }
      throw error
    }
  }

  private async mutate<T>(change: (state: PersonalInferenceGuardState) => Promise<T>): Promise<T> {
    await ensureOwnerOnlyStateDirectory(this.directory, this.options.security)
    const path = join(this.directory, 'admission.lock')
    let file: Awaited<ReturnType<typeof open>>
    try { file = await open(path, 'wx', 0o600) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return protectionError('personal_inference_admission_busy')
      }
      throw error
    }
    try {
      const state = await this.read()
      const result = await change(state)
      state.revision += 1
      await replaceOwnerOnlyJson(join(this.directory, 'guard.json'), state, this.options.security)
      return result
    } finally {
      await file.close()
      await unlink(path)
    }
  }

  /** Read on every operation; no stale in-process allow survives sign-in or sign-out. */
  async assertExecutionAuthority(authority: unknown): Promise<void> {
    const { protection } = await this.read()
    if (protection && !personalInferenceAuthorityDecision(authority, protection.principal,
      protection.backgroundConsentRevision).allowed) protectionError('personal_inference_host_authority_required')
  }

  private async register(
    kind: PersonalHostRegistration['kind'], label: string, authority: unknown,
  ): Promise<PersonalHostExecutionLease> {
    const identity = await (this.options.processIdentity ?? ownProcessIdentity)()
    if (!identity || !Number.isSafeInteger(identity.pid) || identity.pid < 1 || !identity.startedAt) {
      return protectionError('personal_inference_runtime_unverified')
    }
    const id = randomUUID()
    await this.mutate(async (state) => {
      const decision = state.protection
        ? personalInferenceAuthorityDecision(
          authority, state.protection.principal, state.protection.backgroundConsentRevision,
        )
        : null
      if (kind === 'host_execution' && decision && !decision.allowed) {
        protectionError('personal_inference_host_authority_required')
      }
      const parsed = PersonalInferenceAuthoritySchema.safeParse(authority)
      state.registrations.push({ id, ...identity, label: label.slice(0, 200), kind,
        guardVersion: PERSONAL_INFERENCE_GUARD_VERSION,
        authority: decision?.allowed ? decision.authority : parsed.success ? parsed.data : null })
    })
    return { id, release: async () => {
      await this.mutate(async (state) => { state.registrations = state.registrations.filter((item) => item.id !== id) })
    } }
  }

  registerRuntime(label: string): Promise<PersonalHostExecutionLease> { return this.register('runtime', label, null) }
  admitHostExecution(label: string, authority: unknown): Promise<PersonalHostExecutionLease> {
    return this.register('host_execution', label, authority)
  }

  /** All credential writes occur INSIDE the same admission lock, after compatibility proof. */
  async activate(input: PersonalInferenceProtection, saveCredentials: () => Promise<void>): Promise<void> {
    const principal = PersonalInferencePrincipalSchema.safeParse(input.principal)
    if (!principal.success || input.backgroundConsentRevision !== null
      && (!Number.isSafeInteger(input.backgroundConsentRevision) || input.backgroundConsentRevision < 1)) {
      return protectionError('personal_inference_guard_invalid')
    }
    input = { ...input, principal: principal.data }
    await this.mutate(async (state) => {
      if (!this.options.verifyRuntimeInventory || !await this.options.verifyRuntimeInventory(state.registrations)) {
        protectionError('personal_inference_runtime_unverified')
      }
      if (state.protection && JSON.stringify(state.protection.principal) !== JSON.stringify(input.principal)) {
        protectionError('personal_inference_other_custodian_active')
      }
      if (state.registrations.some((item) => item.guardVersion !== PERSONAL_INFERENCE_GUARD_VERSION
        || item.kind === 'host_execution' && !personalInferenceAuthorityDecision(item.authority,
          input.principal, input.backgroundConsentRevision).allowed)) {
        protectionError('personal_inference_incompatible_sessions')
      }
      // Publish the fence BEFORE writing any token. Failed/ambiguous credential writes
      // keep protection in place; they never restore unrestricted host execution.
      state.protection = input
      state.revision += 1
      await replaceOwnerOnlyJson(join(this.directory, 'guard.json'), state, this.options.security)
      await saveCredentials()
    })
  }

  /** Revocation/token deletion must finish before unrestricted host authority returns. */
  async deactivate(clearCredentials: () => Promise<void>): Promise<void> {
    await this.mutate(async (state) => { await clearCredentials(); state.protection = null })
  }

  async status(): Promise<Readonly<PersonalInferenceGuardState>> { return this.read() }
}
