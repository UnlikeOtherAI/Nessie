import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  isFinanceNativePermissionRefusal,
  prepareFinanceNativeAccess,
  type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess,
} from '../finance-native-access.js'

/** Any Finance view admits the team's business entity list: each view is scoped by entity. */
const ENTITY_VIEW_CANDIDATES: readonly FinanceNativeRequirement[] = [
  { resourceType: 'finance_cash', action: 'view' },
  { resourceType: 'finance_draft', action: 'view' },
  { resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_issuer', action: 'view' },
  { resourceType: 'finance_settlement', action: 'view' },
]

/** Admit a business entity read through the first Finance view the actor holds, rechecked around the read. */
export const protectFinanceEntityRead = async <T>(
  db: PrismaClient, actor: AuthorizedActionContext, action: () => Promise<T>,
): Promise<T> => {
  let granted: PreparedFinanceNativeAccess | null = null
  let lastPermissionRefusal: unknown = null
  for (const requirement of ENTITY_VIEW_CANDIDATES) {
    try {
      granted = await prepareFinanceNativeAccess(db, actor, requirement)
      break
    } catch (error) {
      if (isFinanceNativePermissionRefusal(error)) {
        lastPermissionRefusal = error
        continue
      }
      throw error
    }
  }
  if (!granted) throw lastPermissionRefusal
  await granted.recheckDelivery(db)
  try {
    const result = await action()
    await granted.recheckDelivery(db)
    return result
  } catch (error) {
    await granted.recheckDelivery(db)
    throw error
  }
}
