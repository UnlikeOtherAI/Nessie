// The places Nessie is hosted, and which visitors each one speaks to.
//
// One row per region: the visitors it serves, and the page that backs its
// claim where there is one. Its words live in the `hero` catalog under
// `region.regions.<key>` and its flag in `region-flags.tsx`. Another country
// is one row here, a flag there and that catalog entry in every language;
// the first row that serves a visitor wins, and a visitor no row serves sees
// no badge.
import type { Catalogs } from '../i18n/catalog'
import type { VisitorRegion } from '../i18n/visitor-region'

export type HostingRegionKey = keyof Catalogs['hero']['region']['regions']

export type HostingRegion = {
  key: HostingRegionKey
  /** The English path of the page that explains the claim. */
  more?: string
  serves: (visitor: VisitorRegion) => boolean
}

export const hostingRegions: readonly HostingRegion[] = [
  { key: 'eu', more: '/eu', serves: ({ region }) => region === 'eu' },
  { key: 'uk', serves: ({ country }) => country === 'GB' },
  { key: 'us', serves: ({ country }) => country === 'US' },
]

export const hostingRegionFor = (visitor: VisitorRegion): HostingRegion | null =>
  hostingRegions.find((region) => region.serves(visitor)) ?? null
