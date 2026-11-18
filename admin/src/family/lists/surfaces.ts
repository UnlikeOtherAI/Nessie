import type { Surface } from '../../navigation/page-types'

/**
 * Family Lists's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4). A screen this section adds gets its
 * row here, specific before generic; the root stays depth 0.
 */
export const familyListsSurfaces: Surface[] = [
  { depth: 0, pattern: /^\/family\/lists$/, root: '/family/lists', section: 'family-lists', type: 'root' },
]
