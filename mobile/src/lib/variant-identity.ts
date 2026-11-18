// The app identity selected at build time (mobile/variants). Only identity
// travels here: the entry address, the app's own URL scheme and the colours
// painted before the hosted admin publishes its own theme. Behaviour never
// branches on the variant.
export type VariantChrome = {
  paper: string
  ink: string
  muted: string
  accent: string
  accentStrong: string
}

export type VariantIdentity = {
  id: string
  adminUrl: string
  /** The URL scheme this app owns; its sign-in returns to `<scheme>://auth/callback`. */
  scheme: string
  devAdminPath: string
  chrome: VariantChrome | null
}

export const NESSIE_IDENTITY: VariantIdentity = {
  id: 'nessie',
  adminUrl: 'https://app.nessie.works',
  scheme: 'nessie',
  devAdminPath: '',
  chrome: null,
}

// The Mac running `pnpm dev`; see docs/running-the-apps/mobile.md.
export const DEV_ADMIN_ORIGIN = 'http://192.168.1.229:5455'

const URL_SCHEME = /^[a-z][a-z0-9+.-]*$/

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

const parseChrome = (value: unknown): VariantChrome | null => {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  const paper = text(source.paper)
  const ink = text(source.ink)
  const muted = text(source.muted)
  const accent = text(source.accent)
  const accentStrong = text(source.accentStrong)
  return paper && ink && muted && accent && accentStrong ? { paper, ink, muted, accent, accentStrong } : null
}

/** Reads `expo.extra.nessieVariant`; its absence is the Nessie app. */
export const parseVariantIdentity = (value: unknown): VariantIdentity => {
  if (!value || typeof value !== 'object') return NESSIE_IDENTITY
  const source = value as Record<string, unknown>
  const id = text(source.id)
  const adminUrl = text(source.adminUrl)
  const scheme = text(source.scheme)
  if (!id || !adminUrl) throw new Error('The app variant has no id or entry address')
  if (!scheme || !URL_SCHEME.test(scheme)) throw new Error('The app variant has no URL scheme of its own')
  return { id, adminUrl, scheme, devAdminPath: text(source.devAdminPath) ?? '', chrome: parseChrome(source.chrome) }
}

/**
 * Where the system browser returns a sign-in: the running app's own scheme,
 * never another app's. With both apps installed, a callback on the other
 * app's scheme would open the other app (always, on Android).
 */
export const nativeAuthCallbackUrl = (identity: VariantIdentity): string => `${identity.scheme}://auth/callback`

/** A build-time override wins, then the local dev server, then the variant's address. */
export const resolveAdminUrl = (
  identity: VariantIdentity,
  options: { override?: string, dev: boolean },
): string => {
  if (options.override && options.override.length > 0) return options.override
  return options.dev ? `${DEV_ADMIN_ORIGIN}${identity.devAdminPath}` : identity.adminUrl
}

/**
 * An address inside the hosted admin. The admin reports router paths, which
 * omit the entry address's own folder (`/app` for the family app), so a path
 * is placed under that folder rather than at the origin's root.
 */
export const adminDocumentUrl = (adminUrl: string, path: string): URL => {
  const base = new URL(adminUrl)
  const folder = base.pathname.replace(/\/+$/, '')
  return new URL(`${folder}${path.startsWith('/') ? path : `/${path}`}`, base.origin)
}

/**
 * Whether the hosted admin owns its entry address's whole origin. The iOS
 * cached admin release assumes it does: its version pointer, manifests and
 * worker live at the origin's root (docs/standards/native-admin-cache.md).
 * The family address serves the admin from `/app` beside the family website,
 * so the family app loads its address directly, as Android does.
 */
export const adminOwnsOrigin = (adminUrl: string): boolean => new URL(adminUrl).pathname.replace(/\/+$/, '') === ''
