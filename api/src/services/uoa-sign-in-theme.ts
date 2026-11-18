import type { TeamInterface } from '@nessie/schemas'
import type { UoaSettings } from '@nessie/team-admin'

import type { SsoTheme } from '../contracts/auth.js'
import { appOfSignInRedirect } from '../lib/app-interface.js'

/**
 * How UOA's hosted sign-in page looks, sent as concrete values in the signed
 * config (`ui_theme`), because UOA cannot read Nessie's CSS. A work sign-in
 * wears the palette the person chose (`theme`); a sign-in that finishes on
 * the family address or in the Nessie Family app wears the family's own look,
 * whatever palette is asked for (docs/standards/team-hosts.md,
 * "The hosted sign-in page").
 */

type UoaSignInThemeColors = {
  bg: string
  border: string
  danger: string
  danger_text: string
  muted: string
  primary: string
  primary_text: string
  surface: string
  text: string
}

const DEFAULT_SSO_THEME = 'nessie' satisfies SsoTheme

// Mirrors the admin theme tokens for the hosted-login surface. UOA cannot read
// Nessie's CSS variables, so the selected palette is passed through the config
// JWT as concrete color values.
export const UOA_SIGN_IN_THEMES = {
  nessie: {
    colors: {
      primary: '#1f6feb',
      bg: '#eef2f8',
      surface: '#ffffff',
      text: '#0b172a',
      primary_text: '#ffffff',
      muted: '#5b6b82',
      border: '#dde3ec',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  nebula: {
    colors: {
      primary: '#853a8c',
      bg: '#fdfdfd',
      surface: '#fdfdfd',
      text: '#1f1e1f',
      primary_text: '#ffffff',
      muted: '#605f62',
      border: '#dedcde',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  midnight: {
    colors: {
      primary: '#2563eb',
      bg: '#0b1120',
      surface: '#111827',
      text: '#e5e7eb',
      primary_text: '#ffffff',
      muted: '#94a3b8',
      border: '#1f2937',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  daylight: {
    colors: {
      primary: '#2563eb',
      bg: '#f8fafc',
      surface: '#ffffff',
      text: '#111827',
      primary_text: '#ffffff',
      muted: '#64748b',
      border: '#d8dee8',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  blckwhte: {
    colors: {
      primary: '#050505',
      bg: '#f8f8f9',
      surface: '#ffffff',
      text: '#101010',
      primary_text: '#ffffff',
      muted: '#929292',
      border: '#e5e6e9',
      danger: '#252525',
      danger_text: '#292929',
    },
  },
  forest: {
    colors: {
      primary: '#047857',
      bg: '#0c1a14',
      surface: '#12241c',
      text: '#e5eee8',
      primary_text: '#ffffff',
      muted: '#8aa894',
      border: '#1d3529',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  ocean: {
    colors: {
      primary: '#0e7490',
      bg: '#0b1a22',
      surface: '#102733',
      text: '#e4eef3',
      primary_text: '#ffffff',
      muted: '#8cafbd',
      border: '#1b3644',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  sunset: {
    colors: {
      primary: '#c2410c',
      bg: '#1c130f',
      surface: '#271812',
      text: '#f2e7df',
      primary_text: '#ffffff',
      muted: '#ad8b78',
      border: '#3a2419',
      danger: '#f43f5e',
      danger_text: '#fda4af',
    },
  },
  rose: {
    colors: {
      primary: '#e11d48',
      bg: '#1a1016',
      surface: '#241019',
      text: '#f2e4ea',
      primary_text: '#ffffff',
      muted: '#b08396',
      border: '#341827',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  graphite: {
    colors: {
      primary: '#64748b',
      bg: '#17181a',
      surface: '#1f2123',
      text: '#e5e7eb',
      primary_text: '#ffffff',
      muted: '#9ca3af',
      border: '#2a2c2f',
      danger: '#ef4444',
      danger_text: '#fca5a5',
    },
  },
  sandstone: {
    colors: {
      primary: '#b45309',
      bg: '#faf6ef',
      surface: '#fffdf8',
      text: '#2b2018',
      primary_text: '#ffffff',
      muted: '#806b58',
      border: '#ded0bd',
      danger: '#dc2626',
      danger_text: '#b91c1c',
    },
  },
  contrast: {
    colors: {
      primary: '#4da3ff',
      bg: '#000000',
      surface: '#050505',
      text: '#ffffff',
      primary_text: '#000000',
      muted: '#d0d0d0',
      border: '#f0f0f0',
      danger: '#ff5c7a',
      danger_text: '#ffc4cf',
    },
  },
} satisfies Record<SsoTheme, { colors: UoaSignInThemeColors }>

const resolveUoaSignInTheme = (theme?: SsoTheme): { colors: UoaSignInThemeColors } =>
  UOA_SIGN_IN_THEMES[theme ?? DEFAULT_SSO_THEME]

/**
 * The family look of `admin/src/styles.css` → `:root[data-shell='family']`
 * and the family website: warm paper, white cards, the logo's blue.
 */
export const FAMILY_SIGN_IN_COLORS: UoaSignInThemeColors = {
  primary: '#0266fa',
  bg: '#fff7ec',
  surface: '#ffffff',
  text: '#0b172a',
  primary_text: '#ffffff',
  muted: '#5d6779',
  border: '#f0e2cc',
  danger: '#dc2626',
  danger_text: '#b91c1c',
}

/** The interface a sign-in belongs to, carried in the config URL: only `family` is ever written. */
export const SIGN_IN_INTERFACE_PARAM = 'interface'

/**
 * Whose sign-in this is, decided by where it finishes and nothing else: the
 * family address's registered sign-in (`<family origin>/app/login`) and the
 * Nessie Family app's own callback are the family's; every other address,
 * the work address and each tenant address, is Nessie's. Both are registered
 * redirects that only a sign-in started there can ask for, so a visitor
 * cannot choose the family look by typing anything into a request. The same
 * comparison fixes the app the session belongs to (`appOfSignInRedirect`).
 */
export const signInInterfaceOf = (redirectUri: string): TeamInterface => appOfSignInRedirect(redirectUri)

/** The address UOA loads a brand's logo from: it must be on the config's own domain. */
export const signInLogoUrl = (settings: Pick<UoaSettings, 'domain'>, signInInterface: TeamInterface): string =>
  signInInterface === 'family' ? `https://${settings.domain}/brand/family/icon.png` : `https://${settings.domain}/icon.png`

/**
 * Minimal but schema-complete UI theme. UOA requires the `colors`, `radii`,
 * `density`, `typography`, `button`, `card`, and `logo` sections to be present.
 */
export const uoaUiTheme = (
  settings: Pick<UoaSettings, 'domain'>,
  theme?: SsoTheme,
  signInInterface: TeamInterface = 'work',
): Record<string, unknown> => signInInterface === 'family' ? {
  colors: FAMILY_SIGN_IN_COLORS,
  radii: { card: '24px', button: '999px', input: '14px' },
  density: 'comfortable',
  typography: { font_family: 'ui-rounded, system-ui, sans-serif', base_text_size: 'md' },
  button: { style: 'solid' },
  card: { style: 'bordered' },
  logo: { url: signInLogoUrl(settings, 'family'), alt: 'Nessie Family' },
} : {
  colors: resolveUoaSignInTheme(theme).colors,
  radii: { card: '16px', button: '10px', input: '8px' },
  density: 'comfortable',
  typography: { font_family: 'Inter, system-ui, sans-serif', base_text_size: 'md' },
  button: { style: 'solid' },
  card: { style: 'shadow' },
  logo: { url: signInLogoUrl(settings, 'work'), alt: 'Nessie' },
}
