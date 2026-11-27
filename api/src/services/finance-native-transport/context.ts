import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeTransportContextSchema,
  type FinanceNativeTransportRequirement } from '@nessie/schemas/finance-native-transport'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'

const reject = (failure: 'not_found' | 'unavailable' | 'denied' | 'pilot_denied'): never => {
  throw new FinanceNativeAccessError(failure === 'not_found' ? 'scope_not_found'
    : failure === 'unavailable' ? 'authority_unavailable' : failure === 'denied' ? 'authority_denied' : failure)
}
export const requireFinanceNativeTransportHuman = async (db: PrismaClient, source: AuthorizedActionContext) => {
  if (source.actor.actorType !== 'user' || source.actionContext.agentId || source.actionContext.toolId
    || source.actionContext.agentCredentialId) throw new FinanceNativeAccessError('scope_not_found')
  const actor = await prepareFinanceHumanAuthority(source, false, reject)
  return requireFinanceHumanAccess(db, actor, reject)
}
const requirements: readonly FinanceNativeTransportRequirement[] = [
  { resourceType: 'finance_issuer', action: 'view' }, { resourceType: 'finance_issuer', action: 'admin' },
  { resourceType: 'finance_invoice', action: 'view' }, { resourceType: 'finance_invoice', action: 'create' },
  { resourceType: 'finance_invoice', action: 'edit' }, { resourceType: 'finance_invoice', action: 'assign' }, { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_credit', action: 'create' }, { resourceType: 'finance_settlement', action: 'view' },
  { resourceType: 'finance_settlement', action: 'create' }, { resourceType: 'finance_settlement', action: 'link' },
  { resourceType: 'finance_settlement', action: 'revoke' }, { resourceType: 'finance_forecast', action: 'view' },
  { resourceType: 'finance_forecast', action: 'create' },
]
const policyRefusal = (error: unknown) => error instanceof FinanceNativeAccessError
  && (error.reason === 'policy_denied' || error.reason === 'approval_required')
/** Selected-team discovery is read-only. No view prerequisite is added to independently admitted actions. */
export const readFinanceNativeTransportContext = async (db: PrismaClient, source: AuthorizedActionContext) => {
  const actor = await requireFinanceNativeTransportHuman(db, source)
  const admitted = []
  for (const requirement of requirements) {
    try { admitted.push(await prepareFinanceNativeAccess(db, actor, requirement)) }
    catch (error) { if (!policyRefusal(error)) throw error }
  }
  const ledger = admitted.length ? await db.financeNativeLedger.findFirst({
    where: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }, select: { id: true },
  }) : null
  const current = []
  for (const access of admitted) {
    try { await access.recheckDelivery(db); current.push(access.requirement) }
    catch (error) { if (!policyRefusal(error)) throw error }
  }
  await requireFinanceHumanAccess(db, actor, reject)
  return FinanceNativeTransportContextSchema.parse({ contractVersion: 1,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    ledger: current.length ? ledger : null, admittedActions: current,
    effects: 'unavailable', customerAvailability: 'not_asserted' })
}
