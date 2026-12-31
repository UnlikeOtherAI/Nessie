/**
 * Opt-in environment parser for Vite browser builds (`admin/` and `web/`).
 *
 * Self-hosted & enterprise safe contract:
 *   VITE_MIXPANEL_ENABLED="true"         (disabled for any other value or when unset)
 *   VITE_MIXPANEL_TOKEN="<token>"        (must be non-empty)
 *   VITE_MIXPANEL_REGION="eu"|"us"       (defaults to "eu" for EU/GDPR residency)
 *   VITE_MIXPANEL_API_HOST="https://..." (optional validated HTTPS override)
 */

import type { MixpanelRegion } from './mixpanel-client.js'

export interface MixpanelEnvInput {
  readonly VITE_MIXPANEL_ENABLED?: string
  readonly VITE_MIXPANEL_TOKEN?: string
  readonly VITE_MIXPANEL_REGION?: string
  readonly VITE_MIXPANEL_API_HOST?: string
}

export interface ParsedMixpanelEnv {
  readonly enabled: boolean
  readonly token: string
  readonly region: MixpanelRegion
  readonly apiHost?: string
}

export function parseMixpanelEnv(env: MixpanelEnvInput): ParsedMixpanelEnv {
  const enabled = env.VITE_MIXPANEL_ENABLED === 'true'
  const token = (env.VITE_MIXPANEL_TOKEN ?? '').trim()
  const rawRegion = (env.VITE_MIXPANEL_REGION ?? '').trim().toLowerCase()
  const region: MixpanelRegion = rawRegion === 'us' ? 'us' : 'eu'
  const apiHost = (env.VITE_MIXPANEL_API_HOST ?? '').trim() || undefined
  return { enabled: enabled && token.length > 0, token, region, apiHost }
}
