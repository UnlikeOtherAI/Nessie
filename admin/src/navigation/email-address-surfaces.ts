import type { Surface } from './page-types'
import { toAdmin } from './surface-parents'

const toEmailAddresses = () => ({ pathname: '/admin/email-addresses', label: 'Back to Email addresses' })

export const createEmailAddressSurfaces = (root: string): Surface[] => [
  { pattern: /^\/admin\/email-addresses$/, section: 'admin', root, type: 'detail', depth: 1,
    fillsViewport: true, parentOf: toAdmin },
  { pattern: /^\/admin\/email-addresses\/new$/, section: 'admin', root, type: 'flow', depth: 2,
    fillsViewport: true, parentOf: toEmailAddresses },
  // One address: the account page Company connections also opens, returning here.
  { pattern: /^\/admin\/email-addresses\/(?!new$)([^/]+)$/, section: 'admin', root, type: 'detail', depth: 2,
    fillsViewport: true, identityOf: (match) => `email-address:${match[1]}`, keyScope: () => 'email-address',
    parentOf: toEmailAddresses },
]
