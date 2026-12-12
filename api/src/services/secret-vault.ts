import type { NessieConfig } from '@nessie/config'

import {
  InfisicalVault,
  InfisicalVaultError,
  infisicalSecretPath,
  type InfisicalSecretNamespace,
} from './infisical-vault.js'

type Located = { name: string; namespace: InfisicalSecretNamespace }
type Written = Located & { value: string; description?: string }

/**
 * What the Secrets surface does with a value (docs/secret-management-spec.md):
 * put it, replace it, remove it, and read it back for the one person-only
 * reveal. Nessie holds metadata; whichever vault this is holds every value.
 */
export type SecretVault = {
  put(input: Written): Promise<string>
  replace(input: Written): Promise<void>
  remove(input: Located): Promise<void>
  /**
   * The value at exactly the stored location, for `POST /api/v1/workflows/secrets/:reference/reveal`
   * and nothing else. A row whose stored location is not this vault's answer
   * for its namespace is refused, never looked up somewhere else.
   */
  revealValue(input: Located & { vaultReference: string }): Promise<string>
}

/** Opened per operation; throws `InfisicalVaultError('NOT_CONFIGURED')` when there is no vault. */
export type SecretVaultProvider = () => SecretVault

export const infisicalSecretVault: SecretVaultProvider = () => new InfisicalVault()

const unavailable = (): InfisicalVaultError =>
  new InfisicalVaultError('The vault could not complete this operation.', 'UNAVAILABLE')

/**
 * A vault held in this process's memory, for a local install that has asked
 * for one (`NESSIE_MODE=local` and `NESSIE_LOCAL_SECRETS_MEMORY=1`) and has no
 * Infisical. Nothing is written to disk or to PostgreSQL; a restart loses every
 * value, and the secrets' rows then answer "unavailable" when shown. It exists
 * so a local install can save, show and change a secret end to end, as
 * `NESSIE_LOCAL_SUBSCRIPTIONS_MEMORY` does for personal model plans. Local mode
 * runs one process, so the one store the server context creates is the store.
 */
export const createLocalMemorySecretVault = (): SecretVault => {
  const values = new Map<string, string>()
  const locationOf = ({ name, namespace }: Located): string => `${infisicalSecretPath(namespace)}/${name}`
  const referenceOf = (input: Located): string => `memory://local${locationOf(input)}`
  return {
    put: async (input) => {
      const location = locationOf(input)
      if (values.has(location)) throw unavailable()
      values.set(location, input.value)
      return referenceOf(input)
    },
    replace: async (input) => {
      const location = locationOf(input)
      if (!values.has(location)) throw unavailable()
      values.set(location, input.value)
    },
    remove: async (input) => {
      values.delete(locationOf(input))
    },
    revealValue: async (input) => {
      if (input.vaultReference !== referenceOf(input)) throw unavailable()
      const value = values.get(locationOf(input))
      if (value === undefined) throw new InfisicalVaultError('The saved secret is unavailable.', 'UNAVAILABLE')
      return value
    },
  }
}

const infisicalConfigured = (env: NodeJS.ProcessEnv): boolean => {
  try {
    new InfisicalVault(env)
    return true
  } catch {
    return false
  }
}

/**
 * The server's vault: Infisical whenever it is configured, the local memory
 * vault only on a local install that asked for it, and otherwise Infisical,
 * which refuses every write with `SECRETS_NOT_CONFIGURED`. Hosted and
 * self-hosted modes can never select the memory vault.
 */
export const selectSecretVault = (
  mode: NessieConfig['mode'], env: NodeJS.ProcessEnv = process.env,
): SecretVaultProvider => {
  if (!infisicalConfigured(env) && mode === 'local' && env.NESSIE_LOCAL_SECRETS_MEMORY === '1') {
    const vault = createLocalMemorySecretVault()
    return () => vault
  }
  return () => new InfisicalVault(env)
}
