/**
 * Privacy-strict product analytics event catalog for Nessie (`admin` app/console + public `web/`).
 *
 * Every string property uses an explicit closed enum so free-form text (prompts, messages,
 * conversations, memory contents, tool inputs/outputs, file paths, repo/URL values, emails,
 * names, tenant/org/team identifiers, credentials) can never pass validation.
 */

import type { EventCatalog, EventPropertySchema } from './sanitizer.js'

export const ANALYTICS_APPS = ['admin', 'web', 'family_web'] as const

export const ANALYTICS_SURFACES = [
  'web',
  'desktop_windows',
  'desktop_macos',
  'desktop_linux',
  'mobile_ios',
  'mobile_android',
] as const

export const COLOR_THEMES = ['light', 'dark'] as const
export const VIEWPORT_BUCKETS = ['mobile', 'tablet', 'desktop'] as const

export const GLOBAL_CONTEXT_SCHEMA = {
  app: { type: 'enum', values: ANALYTICS_APPS },
  surface: { type: 'enum', values: ANALYTICS_SURFACES },
  theme: { type: 'enum', values: COLOR_THEMES },
  viewport_bucket: { type: 'enum', values: VIEWPORT_BUCKETS },
} as const satisfies EventPropertySchema

export const ADMIN_SECTIONS = [
  'channels',
  'clients',
  'projects',
  'dev',
  'finance',
  'documents',
  'admin',
  'settings',
  'search',
  'family',
  'auth',
  'other',
] as const

export const ADMIN_PAGES = [
  'channels',
  'channel_detail',
  'channel_compose',
  'channel_threads',
  'unread_messages',
  'clients',
  'client_detail',
  'mail',
  'calendar',
  'projects',
  'project_board',
  'project_detail',
  'project_security',
  'dev',
  'dev_sessions',
  'dev_computers',
  'finance',
  'documents',
  'tables',
  'dashboards',
  'agents',
  'workflows',
  'admin_settings',
  'personal_settings',
  'search',
  'family',
  'auth_gate',
  'other',
] as const

export const OPERATION_OUTCOMES = ['succeeded', 'failed'] as const

export const SETTINGS_SECTIONS = [
  'profile',
  'appearance',
  'notifications',
  'security',
  'analytics',
  'organization',
  'billing',
  'other',
] as const

export const FILTER_NAMES = [
  'scope',
  'status',
  'view',
  'sort',
  'mode',
  'tab',
] as const

export const FILTER_VALUES = [
  'all',
  'unread',
  'open',
  'closed',
  'active',
  'archived',
  'list',
  'columns',
  'board',
  'table',
  'recent',
  'other',
] as const

export const SITE_PAGES = [
  'home',
  'docs_home',
  'docs_guide',
  'docs_tutorial',
  'solutions',
  'industries',
  'download',
  'pricing',
  'security',
  'privacy',
  'terms',
  'licence',
  'contact',
  'support',
  'family_home',
  'family_page',
  'other',
] as const

export const SITE_CTAS = [
  'sign_in',
  'account',
  'contact',
  'download',
  'docs',
  'solutions',
  'pricing',
  'other',
] as const

export const EVENT_CATALOG = {
  // App / console product usage events
  'app.page_viewed': {
    page: { type: 'enum', values: ADMIN_PAGES },
    section: { type: 'enum', values: ADMIN_SECTIONS },
  },
  'chat.message_sent': {
    outcome: { type: 'enum', values: OPERATION_OUTCOMES },
    target_kind: { type: 'enum', values: ['channel', 'thread'] },
  },
  'task.created': {
    outcome: { type: 'enum', values: OPERATION_OUTCOMES },
  },
  'document.created': {
    outcome: { type: 'enum', values: OPERATION_OUTCOMES },
  },
  'session.interaction': {
    action: { type: 'enum', values: ['opened', 'started', 'switched', 'closed'] },
  },
  'tool.used': {
    tool_area: { type: 'enum', values: ADMIN_SECTIONS },
  },
  'settings.opened': {
    section: { type: 'enum', values: SETTINGS_SECTIONS },
  },
  'filter.changed': {
    filter_name: { type: 'enum', values: FILTER_NAMES },
    filter_value: { type: 'enum', values: FILTER_VALUES },
  },
  'analytics.preference_changed': {
    opted_in: { type: 'boolean' },
  },

  // Public `web/` marketing and docs site events
  'site.page_viewed': {
    site_page: { type: 'enum', values: SITE_PAGES },
    site_variant: { type: 'enum', values: ['main', 'family'] },
    has_locale_prefix: { type: 'boolean' },
  },
  'site.cta_clicked': {
    cta: { type: 'enum', values: SITE_CTAS },
  },
  'site.cookie_consent_saved': {
    analytics_enabled: { type: 'boolean' },
  },
  'site.docs_searched': {
    result_bucket: { type: 'enum', values: ['zero', 'one_to_five', 'many'] },
  },
} as const satisfies EventCatalog

export type NessieEventCatalog = typeof EVENT_CATALOG
export type NessieEventName = keyof NessieEventCatalog
export type AnalyticsAppName = (typeof ANALYTICS_APPS)[number]
export type AnalyticsSurfaceName = (typeof ANALYTICS_SURFACES)[number]
export type ColorThemeName = (typeof COLOR_THEMES)[number]
export type ViewportBucketName = (typeof VIEWPORT_BUCKETS)[number]
export type AdminSectionName = (typeof ADMIN_SECTIONS)[number]
export type AdminPageName = (typeof ADMIN_PAGES)[number]
export type OperationOutcome = (typeof OPERATION_OUTCOMES)[number]
export type SettingsSectionName = (typeof SETTINGS_SECTIONS)[number]
export type FilterName = (typeof FILTER_NAMES)[number]
export type FilterValue = (typeof FILTER_VALUES)[number]
export type SitePageName = (typeof SITE_PAGES)[number]
export type SiteCtaName = (typeof SITE_CTAS)[number]
