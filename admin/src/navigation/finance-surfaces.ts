import type { Surface } from './page-types'

export const financeSurfaces: Surface[] = [
  { contextualList: true, depth: 0, pattern: /^\/finance$/, root: '/finance', section: 'finance', type: 'root' },
  { depth: 1, pattern: /^\/finance\/([^/]+)$/, root: '/finance', section: 'finance', type: 'detail',
    fillsViewport: true, intent: { state: ['page', 'limit', 'receipt', 'reportSource', 'retailAccount',
      'retailReceipt', 'movement', 'schedule', 'source', 'sourcePage'] },
    parent: 'origin', parentOf: () => ({ label: 'Back to Finance', pathname: '/finance' }),
    identityOf: match => `finance:${match[1]}` },
]
