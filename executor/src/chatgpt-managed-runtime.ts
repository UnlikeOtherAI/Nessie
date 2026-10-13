import { canonicalExecutorJson, type ExecutorChatgptContext } from '@nessie/schemas'
import { createAdmissionProcessInspector } from './personal-admission-lock.js'
import { currentKernelBootId } from './kernel-boot.js'
import { withManagedLinuxInventory } from './managed-runtime-inventory.js'
import { PersonalInferenceGuard } from './personal-inference-guard.js'
import { PersonalInferenceProtectionError } from './personal-inference-paths.js'
import { createPersonalStateMutation, type PersonalStateMutation } from './personal-state-mutation.js'
import type { ChatgptProfileRecord } from './chatgpt-profile-records.js'
import { ChatgptProfileStore } from './chatgpt-profile-store.js'
import type { ChatgptCredentialAuthority } from './chatgpt-credential-store.js'

const fail = (): never => { throw new PersonalInferenceProtectionError('chatgpt_credential_runtime_unverified') }
export type ManagedChatgptCredentialRuntime = {
  guard: PersonalInferenceGuard
  mutation: PersonalStateMutation
  authority: ChatgptCredentialAuthority
  profile: ChatgptProfileRecord
}

/** Production admission: no injected compatibility verifier or registry-echo default. */
export const activateManagedChatgptRuntime = async (
  profile: ChatgptProfileRecord, context: ExecutorChatgptContext,
): Promise<ManagedChatgptCredentialRuntime> => {
  if (process.platform !== 'linux' || context.profileId !== profile.profileId
    || context.executorId !== profile.executorId || context.principal.serverOrigin !== profile.apiOrigin
    || context.principal.organizationId !== profile.organizationId || context.principal.teamId !== profile.teamId
    || Date.parse(context.expiresAt) <= Date.now()) fail()
  const store = new ChatgptProfileStore()
  const control = createAdmissionProcessInspector()
  let activated!: ChatgptProfileRecord
  const guard = await withManagedLinuxInventory(async (inventory) => {
    const own = inventory.records.find((record) => record.childPid === process.pid)
    if (!own || await currentKernelBootId() !== own.bootId) return fail()
    const admitted = PersonalInferenceGuard.open({ verifyRuntimeInventory: async (registered) => {
      for (const item of registered) {
        if (item.kind === 'host_execution') return false
        if (inventory.records.some((record) => item.pid === record.childPid
          && item.startedAt === record.childStartedAt && item.bootId === record.bootId)) continue
        // Stale v2 runtime metadata is not an active process. The independent
        // native inventory already refused old or unproven live descendants.
        if (item.bootId && item.bootId !== own.bootId) continue
        const current = await control.identify(item.pid)
        if (current ? current.startedAt === item.startedAt : control.isAlive(item.pid)) return false
      }
      return true
    } })
    await admitted.activate({ profileId: profile.profileId, principal: context.principal,
      backgroundConsentRevision: null }, async () => {
      activated = await store.update(profile.profileId, (prior) => {
        if (!prior || prior.revision !== profile.revision || prior.accountGeneration !== profile.accountGeneration
          || prior.consentRevision !== profile.consentRevision || prior.publicKey !== profile.publicKey) return fail()
        return { ...prior, revision: prior.revision + 1, principal: context.principal,
          hostExecutionRestricted: true,
          credentialProcess: { pid: process.pid, startedAt: own.childStartedAt, bootId: own.bootId } }
      })
    })
    return admitted
  })
  const mutation = await createPersonalStateMutation()
  if (mutation.root !== store.directory) return fail()
  const authority: ChatgptCredentialAuthority = { assertCurrent: async () => {
    const [live, custody, boot] = await Promise.all([
      store.read(profile.profileId), guard.status(), currentKernelBootId(),
    ])
    const processIdentity = activated.credentialProcess!
    const protection = custody.protection?.profiles.find((item) => item.profileId === profile.profileId)
    if (!live || live.accountGeneration !== activated.accountGeneration
      || live.consentRevision !== activated.consentRevision
      || live.credentialProcess?.pid !== processIdentity.pid
      || live.credentialProcess.startedAt !== processIdentity.startedAt || live.credentialProcess.bootId !== boot
      || boot !== processIdentity.bootId || live.phase === 'disconnected' || !protection
      || canonicalExecutorJson(protection.principal) !== canonicalExecutorJson(context.principal)
      || !custody.registrations.some((item) => item.kind === 'credential_runtime' && item.pid === process.pid
        && item.startedAt === processIdentity.startedAt && item.bootId === boot)) fail()
  } }
  return { guard, mutation, authority, profile: activated }
}
