// The app identity selected at build time (mobile/variants). Only identity
// travels here: the entry address and the colours painted before the hosted
// admin publishes its own theme. Behaviour never branches on the variant.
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
  devAdminPath: string
  chrome: VariantChrome | null
}

export const NESSIE_IDENTITY: VariantIdentity = {
  id: 'nessie',
  adminUrl: 'https://app.nessie.works',
  devAdminPath: '',
  chrome: null,
}

// The Mac running `pnpm dev`; see docs/running-the-apps/mobile.md.
export const DEV_ADMIN_ORIGIN = 'http://192.168.1.229:5455'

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
  if (!id || !adminUrl) throw new Error('The app variant has no id or entry address')
  return { id, adminUrl, devAdminPath: text(source.devAdminPath) ?? '', chrome: parseChrome(source.chrome) }
}

/** A build-time override wins, then the local dev server, then the variant's address. */
export const resolveAdminUrl = (
  identity: VariantIdentity,
  options: { override?: string, dev: boolean },
): string => {
  if (options.override && options.override.length > 0) return options.override
  return options.dev ? `${DEV_ADMIN_ORIGIN}${identity.devAdminPath}` : identity.adminUrl
}
