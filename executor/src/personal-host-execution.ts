import { PersonalInferenceGuard, type PersonalHostExecutionLease } from './personal-inference-guard.js'

/**
 * Packaged product runtimes participate before credentials exist. Unpackaged
 * developer/test processes retain their existing inactive behavior, and cannot
 * enable credentials: independent activation inventory must reject them.
 */
export const admitPersonalHostExecution = async (
  label: string, authority: unknown = null, guard = PersonalInferenceGuard.open(),
): Promise<PersonalHostExecutionLease | null> => {
  const state = await guard.status()
  if (process.env.NESSIE_EXECUTOR_PACKAGED_CLI !== '1' && state.protection === null) return null
  return guard.admitHostExecution(label, authority)
}

/** Read-only calls still recheck the current fence, including already-open MCP processes. */
export const assertPersonalHostExecution = (authority: unknown = null): Promise<void> =>
  PersonalInferenceGuard.open().assertExecutionAuthority(authority)
