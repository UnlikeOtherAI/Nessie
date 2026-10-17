import type { NessieConfig } from '@nessie/config'
import { localAdminOrigin } from './local-admin.js'
import { toPublicOrigin } from './public-origin.js'

const ADMIN_ORIGIN_PATTERN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i

/** Operator-owned admin origin. Never derive browser destinations from a request. */
export const resolveAdminOrigin = (config: Pick<NessieConfig, 'mode'>): string | null => {
  const configured = process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN
    ?? (config.mode === 'local' ? localAdminOrigin() : undefined)
  if (!configured) return null
  const origin = toPublicOrigin(configured)
  if (!origin || !ADMIN_ORIGIN_PATTERN.test(origin)) return null
  return config.mode === 'local' || origin.startsWith('https://') ? origin : null
}
