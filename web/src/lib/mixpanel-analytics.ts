/**
 * Public website (`nessie.works` & `family.nessie.works`) Mixpanel analytics adapter.
 *
 * Opt-in contract:
 *   - Disabled by default unless `VITE_MIXPANEL_ENABLED="true"` and `VITE_MIXPANEL_TOKEN` is set.
 *   - Defaults to EU residency (`https://api-eu.mixpanel.com/track?ip=0`).
 *   - Requires explicit visitor analytics consent from `CookieBar` (`readConsent()?.analytics === true`)
 *     in addition to honoring DNT, GPC, and local opt-out.
 *   - SSR-safe: performs zero browser reads or network calls during prerendering.
 */

import {
  EVENT_CATALOG,
  GLOBAL_CONTEXT_SCHEMA,
  createMixpanelClient,
  parseMixpanelEnv,
  type ColorThemeName,
  type InferEventProps,
  type MixpanelClient,
  type MixpanelEnvInput,
  type MixpanelFetchInit,
  type NessieEventCatalog,
  type SitePageName,
  type TrackOptions,
  type ViewportBucketName,
} from '@nessie/product-analytics'
import { readConsent } from '../home/cookie-consent'
import type { Site } from '../site'

const TUTORIAL_PATHS = new Set([
  '/docs/first-team',
  '/docs/first-channel',
  '/docs/first-agent',
  '/docs/first-project',
  '/docs/first-knowledge-space',
  '/docs/first-workflow',
  '/docs/first-computer',
  '/docs/first-coding-ticket',
  '/docs/first-customer',
  '/docs/first-newsletter',
  '/docs/first-outreach',
  '/docs/first-books',
  '/docs/first-invoice',
  '/docs/connect-ai-app',
  '/docs/own-ai-model',
  '/docs/models-and-cost',
  '/docs/agent-approvals',
  '/docs/scheduled-agent',
])

const SOLUTION_PATHS = new Set([
  '/agents',
  '/browsers',
  '/communication',
  '/crm',
  '/dictation',
  '/documents',
  '/employees',
  '/executors',
  '/folder-sync',
  '/local-ai',
  '/marketing',
  '/mcp',
  '/new-business',
  '/project-management',
  '/sales',
  '/shared-documents',
  '/site-agents',
  '/software-factory',
  '/spreadsheets',
  '/team-finance',
])

/**
 * Classifies a canonical website path into a static closed-enum page category.
 * Never returns localized slugs, query strings, hashes, or arbitrary paths.
 */
export function classifyWebPage(canonicalPath: string | null, site: Site = 'main'): SitePageName {
  if (site === 'family') {
    return canonicalPath === '/' ? 'family_home' : 'family_page'
  }
  if (!canonicalPath) return 'other'
  const clean = (canonicalPath.split(/[?#]/, 1)[0] ?? '/').replace(/\/+$/, '') || '/'
  if (clean === '/') return 'home'
  if (clean === '/docs') return 'docs_home'
  if (TUTORIAL_PATHS.has(clean)) return 'docs_tutorial'
  if (clean.startsWith('/docs/')) return 'docs_guide'
  if (clean === '/industries' || clean.startsWith('/industries/')) return 'industries'
  if (clean === '/download' || clean.startsWith('/download/')) return 'download'
  if (clean === '/pricing') return 'pricing'
  if (clean === '/security' || clean === '/eu') return 'security'
  if (clean === '/privacy') return 'privacy'
  if (clean === '/terms') return 'terms'
  if (clean === '/licence') return 'licence'
  if (clean === '/contact') return 'contact'
  if (clean === '/support') return 'support'
  if (SOLUTION_PATHS.has(clean)) return 'solutions'
  return 'other'
}

export function getWebViewportBucket(width?: number): ViewportBucketName {
  const w = width ?? (typeof window !== 'undefined' ? window.innerWidth : 1280)
  if (w < 640) return 'mobile'
  if (w < 1024) return 'tablet'
  return 'desktop'
}

export function getWebColorTheme(): ColorThemeName {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }
  } catch {
    // Ignore restricted environments.
  }
  return 'light'
}

function readViteEnv(): MixpanelEnvInput {
  try {
    return (import.meta.env ?? {}) as MixpanelEnvInput
  } catch {
    return {}
  }
}

const browserFetch = (url: string, init: MixpanelFetchInit): Promise<Response> => fetch(url, init)

export function createWebMixpanelClient(
  env: MixpanelEnvInput = readViteEnv(),
  hasConsent: () => boolean = () => readConsent()?.analytics === true,
): MixpanelClient<NessieEventCatalog, typeof GLOBAL_CONTEXT_SCHEMA> {
  const parsed = parseMixpanelEnv(env)
  return createMixpanelClient({
    enabled: parsed.enabled,
    token: parsed.token,
    region: parsed.region,
    apiHost: parsed.apiHost,
    catalog: EVENT_CATALOG,
    contextSchema: GLOBAL_CONTEXT_SCHEMA,
    hasConsent,
    fetcher: typeof fetch === 'function' ? browserFetch : null,
  })
}

export const webMixpanel = createWebMixpanelClient()

export function trackWebEvent<E extends keyof NessieEventCatalog & string>(
  event: E,
  props?: InferEventProps<NessieEventCatalog[E]>,
  site: Site = 'main',
  options?: TrackOptions,
): boolean {
  if (typeof window === 'undefined') return false
  return webMixpanel.track(
    event,
    {
      app: site === 'family' ? 'family_web' : 'web',
      surface: 'web',
      theme: getWebColorTheme(),
      viewport_bucket: getWebViewportBucket(),
      ...props,
    } as InferEventProps<NessieEventCatalog[E]> & InferEventProps<typeof GLOBAL_CONTEXT_SCHEMA>,
    options,
  )
}

/** Syncs `CookieBar` analytics consent with Mixpanel opt-out state. */
export function syncWebAnalyticsConsent(analyticsEnabled: boolean, site: Site = 'main'): void {
  if (!webMixpanel.isConfigured()) return
  webMixpanel.setOptOut(!analyticsEnabled)
  if (analyticsEnabled) {
    trackWebEvent('site.cookie_consent_saved', { analytics_enabled: true }, site)
  }
}
