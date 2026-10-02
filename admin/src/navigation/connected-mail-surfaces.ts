import type { Surface, SurfaceParent } from './page-types'

// Connected-mail routes live under the Comms stack, but form their own nested
// route family: account, message thread, and compose flow share the same Back
// destinations. Keeping that family together makes its stack rules explicit
// without turning the main registry into a second navigation mechanism.
export const createConnectedMailSurfaces = (commsRoot: string): Surface[] => {
  const toMail = (): SurfaceParent => ({ label: 'Back to Mail', pathname: '/mail' })

  return [
    {
      fillsViewport: true,
      depth: 1,
      parentOf: () => ({ label: 'Back to Clients', pathname: commsRoot }),
      pattern: /^\/mail$/,
      root: commsRoot,
      section: 'comms',
      type: 'detail',
    },
    {
      fillsViewport: true,
      depth: 3,
      identityOf: (match) => `mail-compose:${match[1]}:${match[2]}`,
      parent: 'origin',
      intent: { state: ['draftId', 'reply', 'threadId'] },
      keyScope: () => 'mail-compose',
      parentOf: (match) => ({ label: 'Back to mail', pathname: `/mail/${match[1]}/${match[2]}` }),
      pattern: /^\/mail\/([^/]+)\/([^/]+)\/compose$/,
      root: commsRoot,
      section: 'comms',
      type: 'flow',
    },
    {
      fillsViewport: true,
      depth: 3,
      identityOf: (match) => `mail:${match[1]}:${match[2]}:${match[3]}`,
      keyScope: () => 'mail-thread',
      parentOf: (match) => ({ label: 'Back to mail', pathname: `/mail/${match[1]}/${match[2]}` }),
      pattern: /^\/mail\/([^/]+)\/([^/]+)\/threads\/([^/]+)$/,
      root: commsRoot,
      section: 'comms',
      splitInline: true,
      type: 'nested',
    },
    {
      fillsViewport: true,
      depth: 2,
      identityOf: (match) => `mail:${match[1]}:${match[2]}`,
      intent: { state: ['filter', 'pageSize'] },
      keyScope: () => 'mail-account',
      parentOf: toMail,
      pattern: /^\/mail\/([^/]+)\/([^/]+)$/,
      root: commsRoot,
      section: 'comms',
      type: 'detail',
    },
  ]
}
