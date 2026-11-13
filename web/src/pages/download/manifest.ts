// What can be downloaded right now, as the download page reads it.
//
// https://downloads.nessie.works/releases.json is written by the release
// tooling (`scripts/publish-downloads.mjs`, contract in docs/releasing.md) and
// lists only files a stranger can fetch. The page draws a button for a file
// that is in it and "coming soon" for a platform that is not, so it never
// offers a download that does not exist and a new platform appears without a
// website release.

/** Where the manifest and Nessie's own installers live; a local run may point elsewhere. */
export const downloadsOrigin: string = import.meta.env?.VITE_NESSIE_DOWNLOADS_ORIGIN ?? 'https://downloads.nessie.works'

/** The downloads the page has a button for; `scripts/downloads-manifest.mjs` publishes the same list. */
export const DOWNLOAD_SLOTS = ['mac-arm64', 'mac-x64', 'windows-x64', 'windows-x64-msi', 'linux-x64-appimage', 'linux-x64-deb', 'linux-x64-rpm'] as const
export type DownloadSlot = (typeof DOWNLOAD_SLOTS)[number]

export const PRODUCTS = ['desktop', 'computer'] as const
export type Product = (typeof PRODUCTS)[number]

export type DownloadFile = {
  /** Null for a file that is published and listed with its checksum but has no button of its own. */
  slot: DownloadSlot | null
  version: string
  publishedAt: string
  name: string
  url: string
  size: number
  sha256: string
}

export type ProductRelease = {
  version: string
  publishedAt: string
  platforms: string[]
  notes: string[]
}

export type ProductDownloads = { downloads: DownloadFile[]; releases: ProductRelease[] }
export type DownloadsManifest = Partial<Record<Product, ProductDownloads>>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSlot = (value: unknown): value is DownloadSlot =>
  typeof value === 'string' && (DOWNLOAD_SLOTS as readonly string[]).includes(value)

/**
 * A download leaves this site only for Nessie's own bucket or for Nessie
 * Computer's public releases; a manifest that names anywhere else is not
 * followed there.
 */
const trustedUrl = (value: unknown, origin: string): value is string =>
  typeof value === 'string'
  && (value.startsWith(`${origin}/`) || value.startsWith('https://github.com/UnlikeOtherAI/nessie-computer/releases/download/'))

const readFile = (value: unknown, origin: string): DownloadFile | null => {
  if (!isRecord(value)) return null
  const { name, publishedAt, sha256, size, slot, url, version } = value
  if (typeof name !== 'string' || typeof version !== 'string' || typeof publishedAt !== 'string') return null
  if (typeof size !== 'number' || typeof sha256 !== 'string' || !trustedUrl(url, origin)) return null
  if (slot !== null && !isSlot(slot)) return null
  return { name, publishedAt, sha256, size, slot, url, version }
}

const readRelease = (value: unknown): ProductRelease | null => {
  if (!isRecord(value)) return null
  const { publishedAt, version } = value
  if (typeof version !== 'string' || typeof publishedAt !== 'string') return null
  const strings = (list: unknown) =>
    (Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : [])
  return { notes: strings(value.notes), platforms: strings(value.platforms), publishedAt, version }
}

/** The parts of a fetched manifest this page understands; null when it is not a manifest at all. */
export const parseManifest = (value: unknown, origin: string = downloadsOrigin): DownloadsManifest | null => {
  if (!isRecord(value) || value.schema !== 1 || !isRecord(value.products)) return null
  const manifest: DownloadsManifest = {}
  for (const product of PRODUCTS) {
    const entry = value.products[product]
    if (!isRecord(entry)) continue
    const list = (items: unknown) => (Array.isArray(items) ? items : [])
    manifest[product] = {
      downloads: list(entry.downloads).map((file) => readFile(file, origin)).filter((file) => file !== null),
      releases: list(entry.releases).map(readRelease).filter((release) => release !== null),
    }
  }
  return manifest
}

export const fileFor = (
  manifest: DownloadsManifest | null, product: Product, slot: DownloadSlot,
): DownloadFile | null => manifest?.[product]?.downloads.find((file) => file.slot === slot) ?? null

export type Loaded =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; manifest: DownloadsManifest }

/** Reads the manifest; anything other than a manifest is a failure the page can say out loud. */
export const fetchManifest = async (signal: AbortSignal, origin: string = downloadsOrigin): Promise<Loaded> => {
  try {
    const response = await fetch(`${origin}/releases.json`, { signal })
    const manifest = response.ok ? parseManifest(await response.json(), origin) : null
    return manifest ? { manifest, status: 'ready' } : { status: 'failed' }
  } catch {
    return { status: 'failed' }
  }
}
