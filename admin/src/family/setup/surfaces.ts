import type { Surface } from '../../navigation/page-types'

const ROOT = '/family/setup'

/**
 * Family Setup's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4), specific before generic.
 *
 * Every step is an address of its own (an unknown one forwards to the root),
 * so a reload stays on it and the browser's Back returns to the step before.
 * The steps are one flow at the section's own depth: the step's Back button is
 * the way back, never a header Back to somewhere else, and moving between
 * steps swaps the screen in place.
 */
export const familySetupSurfaces: Surface[] = [
  {
    depth: 0,
    identityOf: (match) => `setup:${match[1]}`,
    keyScope: () => 'family-setup',
    pattern: /^\/family\/setup\/([^/]+)$/,
    root: ROOT,
    section: 'family-setup',
    type: 'flow',
  },
  { depth: 0, pattern: /^\/family\/setup$/, root: ROOT, section: 'family-setup', type: 'root' },
]
