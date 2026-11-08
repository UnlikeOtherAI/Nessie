import type { Surface } from './page-types'

/**
 * Dev: the coding work running on the computers this reader can reach,
 * wherever it runs. The section is a list column and one watched task, so its
 * stack is two deep — the root (which *is* the list on a phone) and the task.
 *
 * The task screen is also reachable from a computer's own page
 * (`/admin/computers/:executorId/sessions/:sessionId`), which renders the same
 * component; this row owns the Dev address of it, and that one keeps owning
 * the machine-management address.
 */
export const createDevSurfaces = (devRoot: string): Surface[] => [
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/dev$/,
    root: devRoot,
    section: 'dev',
    type: 'root',
  },
  {
    depth: 1,
    parentOf: () => ({ label: 'Back to Computers', pathname: devRoot }),
    pattern: /^\/dev\/(?:dashboard|failing-ci)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 1,
    identityOf: (match) => `dev-computer:${match[1]}`,
    keyScope: () => 'dev-computer',
    parentOf: () => ({ label: 'Back to Computers', pathname: devRoot }),
    pattern: /^\/dev\/computers\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 1,
    // One watched task swaps for another in place: picking a second row in the
    // list column is not a push, exactly as swapping channels is not.
    fillsViewport: true,
    identityOf: (match) => `dev-session:${match[1]}:${match[2]}`,
    keyScope: () => 'dev-session',
    parentOf: () => ({ label: 'Back to Computers', pathname: devRoot }),
    pattern: /^\/dev\/(?!computers\/)([^/]+)\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
]
