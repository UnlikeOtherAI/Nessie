import type { Prisma } from '@prisma/client'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/** Only current organisation notices are presented as organisation billing. Legacy team rows remain retained. */
export const billingAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput[] => [
  {
    kind: 'billing_attention',
    billingTeamId: null,
    AND: [
      { metadata: { path: ['financial_scope'], equals: 'organisation' } },
      input.currentAuthority?.billingManager && input.currentAuthority.billingScopeKey
        ? { metadata: { path: ['scope_key'], equals: input.currentAuthority.billingScopeKey } } : { id: { in: [] } },
    ],
  },
  {
    kind: 'billing_funding_request',
    ...(input.currentAuthority?.billingManager ? {} : { id: { in: [] } }),
  },
]
