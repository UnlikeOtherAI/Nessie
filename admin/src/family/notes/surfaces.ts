import type { Surface } from '../../navigation/page-types'

const ROOT = '/family/notes'

/**
 * Family Notes's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4), specific before generic.
 *
 * Wider than a phone, the shelves and the open note are one page, so a note is
 * `splitInline`: it classifies as the root's screen and nothing pushes. On a
 * phone it is a screen of its own, pushed over the shelves, so the note on
 * screen is always the address, never component state.
 */
export const familyNotesSurfaces: Surface[] = [
  {
    depth: 1,
    identityOf: (match) => `note:${match[1]}`,
    keyScope: () => 'family-notes',
    parentOf: () => ({ label: 'Back to notes', pathname: ROOT }),
    pattern: /^\/family\/notes\/([^/]+)$/,
    root: ROOT,
    section: 'family-notes',
    splitInline: true,
    type: 'nested',
  },
  { depth: 0, pattern: /^\/family\/notes$/, root: ROOT, section: 'family-notes', type: 'root' },
]
