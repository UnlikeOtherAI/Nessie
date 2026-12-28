import type { Surface } from './page-types'

/**
 * Dev: the tickets being developed, the coding sessions working them and the
 * machines they run on. The root is the Work list (which *is* the menu on a
 * phone); a ticket, a machine and a watched session each push one deeper, and
 * a ticket's session log one deeper again.
 *
 * The native session screen is also reachable from a computer's own page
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
    parentOf: () => ({ label: 'Back to Dev', pathname: devRoot }),
    pattern: /^\/dev\/(?:work|machines|sessions|builderella|failing-ci|model-preferences|deeptest)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    // DeepTest's agreement and its example report, each one page in from DeepTest.
    depth: 2,
    parentOf: () => ({ label: 'Back to DeepTest', pathname: '/dev/deeptest' }),
    pattern: /^\/dev\/deeptest\/(?:agreement|example)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 3,
    identityOf: (match) => `deeptest-example-finding:${match[1]}`,
    parentOf: () => ({ label: 'Back to the example report', pathname: '/dev/deeptest/example' }),
    pattern: /^\/dev\/deeptest\/example\/findings\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 1,
    identityOf: (match) => `dev-ticket:${match[1]}`,
    // One ticket swaps for another in place, as swapping channels does.
    keyScope: () => 'dev-ticket',
    parentOf: () => ({ label: 'Back to Work', pathname: devRoot }),
    pattern: /^\/dev\/work\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `dev-ticket-session:${match[1]}:${match[2]}`,
    parentOf: (match) => ({ label: 'Back to the ticket', pathname: `/dev/work/${match[1]}` }),
    pattern: /^\/dev\/work\/([^/]+)\/sessions\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `dev-build:${match[1]}`,
    keyScope: () => 'dev-build',
    parentOf: () => ({ label: 'Back to Machines', pathname: '/dev/machines?view=builds' }),
    pattern: /^\/dev\/builds\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `dev-computer:${match[1]}`,
    keyScope: () => 'dev-computer',
    parentOf: () => ({ label: 'Back to Machines', pathname: '/dev/machines' }),
    pattern: /^\/dev\/computers\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `dev-t3-session:${match[1]}:${match[2]}`,
    keyScope: () => 'dev-session',
    parentOf: () => ({ label: 'Back to Sessions', pathname: '/dev/sessions' }),
    pattern: /^\/dev\/t3\/([^/]+)\/([^/]+)$/,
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
    parentOf: () => ({ label: 'Back to Work', pathname: devRoot }),
    pattern: /^\/dev\/(?!computers\/|builds\/|work\/|t3\/|deeptest\/)([^/]+)\/([^/]+)$/,
    root: devRoot,
    section: 'dev',
    type: 'detail',
  },
]
