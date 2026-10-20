import type { NessieMode } from '@nessie/config'

import { localAdminOrigin } from '../lib/local-admin.js'

export type SiteAgentPilotConfig = { installationId: string; origin: string }

/** The trusted origin is the existing deployment admin origin, never a request header. */
export const resolveSiteAgentPilotConfig = (input: {
  installationId?: string; mode: NessieMode; env?: NodeJS.ProcessEnv
}): SiteAgentPilotConfig | null => {
  if (!input.installationId) return null
  const env = input.env ?? process.env
  const configured = env.NESSIE_ADMIN_ORIGIN ?? env.NESSIE_ADMIN_PUBLIC_URL ?? env.ADMIN_ORIGIN
  const origin = configured ?? (input.mode === 'local' ? localAdminOrigin() : null)
  if (!origin) throw new Error('The Site agent pilot requires NESSIE_ADMIN_ORIGIN.')
  const url = new URL(origin)
  if (url.origin !== origin || url.username || url.password || url.search || url.hash
    || (url.protocol !== 'https:' && !(input.mode === 'local'
      && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('The Site agent pilot requires an exact trusted admin origin.')
  }
  return { installationId: input.installationId, origin }
}
