import type { Surface } from './page-types'

export const financeSurfaces: Surface[] = [
  { contextualList: true, depth: 0, pattern: /^\/finance$/, root: '/finance', section: 'finance', type: 'root' },
  { depth: 1, pattern: /^\/finance\/live\/clients$/, root: '/finance', section: 'finance', type: 'detail',
    parent: 'origin', parentOf: () => ({ label: 'Back to Finance', pathname: '/finance' }) },
  { depth: 2, pattern: /^\/finance\/live\/clients\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/,
    root: '/finance', section: 'finance', type: 'detail', parent: 'origin',
    parentOf: () => ({ label: 'Back to Clients', pathname: '/finance/live/clients' }),
    identityOf: match => 'finance-client:' + match.slice(1).join(':') },
  { depth: 1, pattern: /^\/finance\/live\/drafts$/, root: '/finance', section: 'finance', type: 'detail',
    parent: 'origin', parentOf: () => ({ label: 'Back to Finance', pathname: '/finance' }) },
  { depth: 2, pattern: /^\/finance\/live\/drafts\/([^/]+)$/, root: '/finance', section: 'finance', type: 'detail',
    parent: 'origin', parentOf: () => ({ label: 'Back to drafts', pathname: '/finance/live/drafts' }),
    identityOf: match => 'finance-draft:' + match[1] },
  { depth: 1, pattern: /^\/finance\/live(?:$|\/(?!drafts(?:$|\/[^/]+$))(?!clients(?:$|\/[^/]+\/[^/]+\/[^/]+\/[^/]+\/[^/]+$)).*)$/, root: '/finance', section: 'finance', type: 'detail',
    parent: 'origin', parentOf: () => ({ label: 'Back to Finance', pathname: '/finance' }) },
  { depth: 1, pattern: /^\/finance\/(?!live$)([^/]+)$/, root: '/finance', section: 'finance', type: 'detail',
    parent: 'origin', parentOf: () => ({ label: 'Back to Finance', pathname: '/finance' }),
    identityOf: match => `finance:${match[1]}` },
]
