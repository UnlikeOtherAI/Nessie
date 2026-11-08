import { T3EnvironmentError } from './errors.js'

/**
 * Integration boundary for 09000's current prospective source-owner read consumer.
 * Pairing, a retained row and a session share do not prove source-owner export consent.
 * The producer is not integrated at this checkpoint. No callback or persisted boolean
 * may replace its current grant consumption. All retained admission therefore fails closed.
 */
export const requireT3EnvironmentSourceGrant = (): void => {
  throw new T3EnvironmentError('T3_ENVIRONMENT_SOURCE_GRANT_UNBOUND')
}
