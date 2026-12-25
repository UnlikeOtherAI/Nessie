import { nessieSession } from '../../../modules/nessie-session'
import type { NessieSessionModule } from '../contract'

/** The one place that names the native module, so the store and its tests never load it. */
export const requireSessionModule = (origins: { apiOrigin: string; adminOrigin: string }): NessieSessionModule => {
  if (!nessieSession) throw new Error('This build has no NessieSession module, so nobody can sign in.')
  nessieSession.configure(origins)
  return nessieSession
}
