import { createRememberClient, RememberRequestError, type RememberFetch } from './client.js'
import { loadRememberConnection, RememberConfigurationError } from './connection.js'

/**
 * Whether this Nessie and its memory service are paired, asked by Nessie as
 * itself (`createRememberClient().probe`). A deploy runs it after rollout, so
 * a broken pairing fails where an operator sees it instead of surfacing weeks
 * later as an agent that remembers nothing.
 */
export type RememberPairing =
  /** No memory service address is set: this Nessie has none, by configuration. */
  | { state: 'off' }
  | { service: string; state: 'paired' }
  /** A setting is missing or malformed; `detail` names the variable. */
  | { detail: string; state: 'misconfigured' }
  /**
   * `not_paired`: the service is not switched on, or does not hold this
   * Nessie's secret and origins. `refused`: it verified Nessie and its own
   * source check was refused. `unavailable`: it, or its way back to Nessie's
   * source check, did not answer.
   */
  | { detail: string; service: string; state: 'not_paired' | 'refused' | 'unavailable' }

export const checkRememberPairing = async (
  env: NodeJS.ProcessEnv = process.env,
  fetch?: RememberFetch,
): Promise<RememberPairing> => {
  let connection
  try {
    connection = loadRememberConnection(env)
  } catch (error) {
    if (error instanceof RememberConfigurationError) return { detail: error.message, state: 'misconfigured' }
    throw error
  }
  if (!connection) return { state: 'off' }
  try {
    await createRememberClient({ connection, ...(fetch ? { fetch } : {}) }).probe()
    return { service: connection.origin, state: 'paired' }
  } catch (error) {
    if (!(error instanceof RememberRequestError)) throw error
    const state = error.failure === 'not_paired' || error.failure === 'unavailable' ? error.failure : 'refused'
    return { detail: error.code, service: connection.origin, state }
  }
}
