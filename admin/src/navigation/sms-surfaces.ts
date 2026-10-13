import type { Surface } from './page-types'
import { toAdmin } from './surface-parents'

export const createSmsSurfaces = (root: string): Surface[] => [
  { pattern: /^\/admin\/phone-numbers$/, section: 'admin', root, type: 'detail', depth: 1,
    // A number's subscription checkout returns here with its outcome (`uoa_billing`), consumed on arrival.
    fillsViewport: true, parentOf: toAdmin, intent: { state: ['tab'], consume: ['uoa_billing'] } },
  { pattern: /^\/admin\/phone-numbers\/new$/, section: 'admin', root, type: 'flow', depth: 2,
    fillsViewport: true, intent: { state: ['country', 'business', 'application', 'step'] },
    parentOf: () => ({ pathname: '/admin/phone-numbers', label: 'Phone numbers' }) },
  { pattern: /^\/admin\/phone-numbers\/applications\/([^/]+)$/, section: 'admin', root, type: 'flow', depth: 2,
    fillsViewport: true, intent: { state: ['step'] },
    parentOf: () => ({ pathname: '/admin/phone-numbers?tab=applications', label: 'Applications' }) },
  { pattern: /^\/admin\/phone-numbers\/(?!new$)([^/]+)$/, section: 'admin', root, type: 'detail', depth: 2,
    fillsViewport: true, intent: { state: ['tab'] },
    parentOf: () => ({ pathname: '/admin/phone-numbers', label: 'Phone numbers' }) },
  { pattern: /^\/admin\/teams\/([^/]+)\/phone-numbers\/([^/]+)$/, section: 'admin', root, type: 'detail', depth: 3,
    fillsViewport: true,
    parentOf: (match) => ({ pathname: '/admin/teams/' + match[1] + '?tab=phoneNumbers', label: 'Team' }) },
]
