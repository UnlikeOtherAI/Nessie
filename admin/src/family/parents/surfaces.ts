import type { Surface } from '../../navigation/page-types'

const ROOT = '/family/parents'
const CHILD = '/family/parents/children'

/** A child's page and the chat open on it are one screen wider than a phone: one scope per child. */
const childScope = (identity: string): string => `family-child:${identity.split(':')[1] ?? ''}`

/**
 * Family Parents's screens in the navigation registry
 * (docs/navigation/overview.md §1, §4), specific before generic.
 *
 * A child's page, People and the plan are screens pushed over Parents. A
 * child's chat (and what helpers remembered) is `splitInline`: wider than a
 * phone it sits beside the chats on the child's page and nothing pushes; on a
 * phone it is a screen of its own over the child's page, so the chat on screen
 * is always the address.
 */
export const familyParentsSurfaces: Surface[] = [
  {
    depth: 2,
    identityOf: (match) => `child-chat:${match[1]}:${match[2]}`,
    keyScope: childScope,
    parentOf: (match) => ({ label: 'Back to chats', pathname: `${CHILD}/${match[1]}` }),
    pattern: /^\/family\/parents\/children\/([^/]+)\/chats\/([^/]+)$/,
    root: ROOT,
    section: 'family-parents',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 2,
    identityOf: (match) => `child-memories:${match[1]}`,
    keyScope: childScope,
    parentOf: (match) => ({ label: 'Back to chats', pathname: `${CHILD}/${match[1]}` }),
    pattern: /^\/family\/parents\/children\/([^/]+)\/memories$/,
    root: ROOT,
    section: 'family-parents',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 1,
    identityOf: (match) => `child:${match[1]}`,
    intent: { state: ['tab'] },
    keyScope: childScope,
    parentOf: () => ({ label: 'Back to Parents', pathname: ROOT }),
    pattern: /^\/family\/parents\/children\/([^/]+)$/,
    root: ROOT,
    section: 'family-parents',
    type: 'nested',
  },
  {
    depth: 1,
    parentOf: () => ({ label: 'Back to Parents', pathname: ROOT }),
    pattern: /^\/family\/parents\/people$/,
    root: ROOT,
    section: 'family-parents',
    type: 'nested',
  },
  {
    depth: 1,
    parentOf: () => ({ label: 'Back to Parents', pathname: ROOT }),
    pattern: /^\/family\/parents\/plan$/,
    root: ROOT,
    section: 'family-parents',
    type: 'nested',
  },
  { depth: 0, pattern: /^\/family\/parents$/, root: ROOT, section: 'family-parents', type: 'root' },
]
