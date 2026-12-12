import type { NessieConfig } from '@nessie/config'
import { toPublicOrigin } from '../lib/public-origin.js'

/** The route supplies resolvePublicOrigin's result; persisted challenges recheck it at consumption. */
export const assertExecutorPersonalOrigin = (
  config: Pick<NessieConfig, 'mode' | 'api'>, claimed: string, resolved: string,
): void => {
  const configured = config.api.publicUrl ? toPublicOrigin(config.api.publicUrl) : null
  if (config.mode !== 'local' && !configured || config.api.publicUrl && !configured
    || claimed !== resolved || claimed !== toPublicOrigin(claimed)
    || configured !== null && claimed !== configured) throw new Error('CHATGPT_ORIGIN_INVALID')
}
