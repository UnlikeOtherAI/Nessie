import type { Surface } from '../../navigation/page-types'

const ROOT = '/family/lists'

/**
 * Family Lists's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4), specific before generic.
 *
 * Wider than a phone, the lists and the open list are one page, so a list is
 * `splitInline`: it classifies as the root's screen and nothing pushes. On a
 * phone it is a screen of its own, pushed over the lists, so the list on
 * screen is always the address, never component state.
 */
export const familyListsSurfaces: Surface[] = [
  {
    depth: 1,
    identityOf: (match) => `list:${match[1]}`,
    keyScope: () => 'family-lists',
    parentOf: () => ({ label: 'Back to lists', pathname: ROOT }),
    pattern: /^\/family\/lists\/([^/]+)$/,
    root: ROOT,
    section: 'family-lists',
    splitInline: true,
    type: 'nested',
  },
  { depth: 0, pattern: /^\/family\/lists$/, root: ROOT, section: 'family-lists', type: 'root' },
]
