/**
 * Admin / console Mixpanel environment loader, route classifier, and singleton wrapper.
 *
 * Opt-in contract (self-hosted & enterprise safe):
 *   VITE_MIXPANEL_ENABLED="true"         (disabled for any other value or when unset)
 *   VITE_MIXPANEL_TOKEN="<token>"        (must be non-empty)
 *   VITE_MIXPANEL_REGION="eu"|"us"       (defaults to "eu" for GDPR residency)
 *   VITE_MIXPANEL_API_HOST="https://..." (optional validated HTTPS host override)
 */

import {
  EVENT_CATALOG,
  GLOBAL_CONTEXT_SCHEMA,
  createMixpanelClient,
  parseMixpanelEnv,
  type AdminPageName,
  type AdminSectionName,
  type AnalyticsSurfaceName,
  type ColorThemeName,
  type InferEventProps,
  type MixpanelClient,
  type MixpanelEnvInput,
  type MixpanelFetchInit,
  type NessieEventCatalog,
  type TrackOptions,
  type ViewportBucketName,
} from '@nessie/product-analytics'
import type { UsageOperation, UsagePlatform } from './product-usage'
import { readUsagePlatform } from './product-usage-browser'

export interface ClassifiedAdminRoute {
  readonly page: AdminPageName
  readonly section: AdminSectionName
}

const DARK_THEMES = new Set(['midnight', 'forest', 'ocean', 'sunset', 'rose', 'graphite'])

/**
 * Classifies a raw admin pathname into static closed-enum `page` and `section` values.
 * Never returns channel/project/document/ticket/session/team IDs, tokens, slugs, or query strings.
 */
export function classifyAdminPathname(rawPathname: string): ClassifiedAdminRoute {
  const stripped = (rawPathname.split(/[?#]/, 1)[0] ?? '/').replace(/\/+$/, '') || '/'
  const path = stripped === '/app'
    ? '/'
    : stripped.startsWith('/app/')
      ? stripped.slice('/app'.length)
      : stripped

  if (path === '/login' || path === '/bootstrap' || path.startsWith('/site-agent/sign-in/')) {
    return { page: 'auth_gate', section: 'auth' }
  }
  if (path === '/' || path === '/channels') {
    return { page: 'channels', section: 'channels' }
  }
  if (path === '/channels/new') {
    return { page: 'channel_compose', section: 'channels' }
  }
  if (path === '/threads' || path === '/channels/threads') {
    return { page: 'channel_threads', section: 'channels' }
  }
  if (path === '/unread-messages' || path === '/alerts') {
    return { page: 'unread_messages', section: 'channels' }
  }
  if (path.startsWith('/channels/')) {
    return { page: 'channel_detail', section: 'channels' }
  }
  if (path === '/calendar' || path.startsWith('/calendar/')) {
    return { page: 'calendar', section: 'clients' }
  }
  if (path === '/mail' || path.startsWith('/mail/')) {
    return { page: 'mail', section: 'clients' }
  }
  if (path === '/comms') {
    return { page: 'clients', section: 'clients' }
  }
  if (path.startsWith('/comms/') || path.startsWith('/compose/clients-')) {
    return { page: 'client_detail', section: 'clients' }
  }
  if (path === '/projects' || path === '/projects/directory') {
    return { page: 'projects', section: 'projects' }
  }
  if (path.startsWith('/projects/security/')) {
    return { page: 'project_security', section: 'projects' }
  }
  if (/^\/projects\/[^/]+\/dashboards(?:\/|$)/.test(path)) {
    return { page: 'dashboards', section: 'projects' }
  }
  if (/^\/projects\/[^/]+\/tables(?:\/|$)/.test(path)) {
    return { page: 'tables', section: 'documents' }
  }
  if (/^\/projects\/[^/]+\/docs(?:\/|$)/.test(path)) {
    return { page: 'documents', section: 'documents' }
  }
  if (/^\/projects\/[^/]+(?:\/board)?$/.test(path)) {
    return { page: 'project_board', section: 'projects' }
  }
  if (path.startsWith('/projects/')) {
    return { page: 'project_detail', section: 'projects' }
  }
  if (path === '/dev') {
    return { page: 'dev', section: 'dev' }
  }
  if (path.startsWith('/dev/sessions') || path.startsWith('/dev/coding-sessions')) {
    return { page: 'dev_sessions', section: 'dev' }
  }
  if (path.startsWith('/dev/computers') || path.startsWith('/dev/executors')) {
    return { page: 'dev_computers', section: 'dev' }
  }
  if (path.startsWith('/dev/')) {
    return { page: 'dev', section: 'dev' }
  }
  if (path === '/finance' || path.startsWith('/finance/')) {
    return { page: 'finance', section: 'finance' }
  }
  if (path === '/knowledge-base/tables' || path.startsWith('/knowledge-base/tables/')) {
    return { page: 'tables', section: 'documents' }
  }
  if (path === '/knowledge-base' || path.startsWith('/knowledge-base/') || path.startsWith('/documents/')) {
    return { page: 'documents', section: 'documents' }
  }
  if (path.startsWith('/admin/agents')) {
    return { page: 'agents', section: 'admin' }
  }
  if (path.startsWith('/admin/workflows')) {
    return { page: 'workflows', section: 'admin' }
  }
  if (path === '/admin' || path.startsWith('/admin/')) {
    return { page: 'admin_settings', section: 'admin' }
  }
  if (path === '/settings' || path.startsWith('/settings/')) {
    return { page: 'personal_settings', section: 'settings' }
  }
  if (path === '/search') {
    return { page: 'search', section: 'search' }
  }
  if (path === '/family' || path.startsWith('/family/') || path === '/home' || path.startsWith('/home/')) {
    return { page: 'family', section: 'family' }
  }
  return { page: 'other', section: 'other' }
}

/** Maps the responsive viewport band from `useViewport()` to a coarse analytics bucket. */
export function mapViewportBandToBucket(band: string): ViewportBucketName {
  if (band === 'base') return 'mobile'
  if (band === 'sm' || band === 'md') return 'tablet'
  return 'desktop'
}

export function mapPlatformToSurface(platform: UsagePlatform | null): AnalyticsSurfaceName {
  switch (platform) {
    case 'windows': return 'desktop_windows'
    case 'macos': return 'desktop_macos'
    case 'linux': return 'desktop_linux'
    case 'ios': return 'mobile_ios'
    case 'android': return 'mobile_android'
    default: return 'web'
  }
}

export function resolveAdminColorTheme(): ColorThemeName {
  try {
    if (typeof document !== 'undefined') {
      const { theme, deviceAppearance } = document.documentElement.dataset
      if (theme && DARK_THEMES.has(theme)) return 'dark'
      if (theme === 'system' || theme === 'nebula') {
        return deviceAppearance === 'dark' ? 'dark' : 'light'
      }
      if (deviceAppearance === 'dark' && !theme) return 'dark'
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

export function createAdminMixpanelClient(
  env: MixpanelEnvInput = readViteEnv(),
): MixpanelClient<NessieEventCatalog, typeof GLOBAL_CONTEXT_SCHEMA> {
  const parsed = parseMixpanelEnv(env)
  return createMixpanelClient({
    enabled: parsed.enabled,
    token: parsed.token,
    region: parsed.region,
    apiHost: parsed.apiHost,
    catalog: EVENT_CATALOG,
    contextSchema: GLOBAL_CONTEXT_SCHEMA,
    fetcher: typeof fetch === 'function' ? browserFetch : null,
  })
}

export const adminMixpanel = createAdminMixpanelClient()

export function trackAdminEvent<E extends keyof NessieEventCatalog & string>(
  event: E,
  props?: InferEventProps<NessieEventCatalog[E]>,
  context?: { readonly viewport_bucket?: ViewportBucketName },
  options?: TrackOptions,
): boolean {
  return adminMixpanel.track(
    event,
    {
      app: 'admin',
      surface: mapPlatformToSurface(readUsagePlatform()),
      theme: resolveAdminColorTheme(),
      ...(context?.viewport_bucket ? { viewport_bucket: context.viewport_bucket } : {}),
      ...props,
    } as InferEventProps<NessieEventCatalog[E]> & InferEventProps<typeof GLOBAL_CONTEXT_SCHEMA>,
    options,
  )
}

export function trackAdminOperation(operation: UsageOperation, succeeded: boolean): boolean {
  const outcome = succeeded ? 'succeeded' : 'failed'
  if (operation === 'chat_send') {
    return trackAdminEvent('chat.message_sent', { outcome, target_kind: 'channel' })
  }
  if (operation === 'task_create') {
    return trackAdminEvent('task.created', { outcome })
  }
  return trackAdminEvent('document.created', { outcome })
}
