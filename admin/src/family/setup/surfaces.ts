import type { Surface } from '../../navigation/page-types'

/**
 * Family Setup's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4). A screen this section adds gets its
 * row here, specific before generic; the root stays depth 0.
 */
export const familySetupSurfaces: Surface[] = [
  { depth: 0, pattern: /^\/family\/setup$/, root: '/family/setup', section: 'family-setup', type: 'root' },
]
