import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeTransportContextSchema,
  type FinanceNativeTransportRequirement } from '@nessie/schemas/finance-native-transport'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { isPairedFinanceHuman, pairedFinanceScopes } from '../finance-paired-access.js'
import { checkPolicyBatch } from '../policy.js'

const reject = (failure: 'not_found' | 'unavailable' | 'denied' | 'pilot_denied'): never => {
  throw new FinanceNativeAccessError(failure === 'not_found' ? 'scope_not_found'
    : failure === 'unavailable' ? 'authority_unavailable' : failure === 'denied' ? 'authority_denied' : failure)
}
export const requireFinanceNativeTransportHuman = async (db: PrismaClient,
  source: AuthorizedActionContext, fresh = false) => {
  if (source.actor.actorType !== 'user' || source.actionContext.agentId || source.actionContext.toolId
    || source.actionContext.teamId && source.actionContext.teamId !== source.tenant.teamId
    || source.actionContext.agentCredentialId && !isPairedFinanceHuman(source))
    throw new FinanceNativeAccessError('scope_not_found')
  const actor = await prepareFinanceHumanAuthority(source, fresh, reject)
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
async function admittedActions(db: PrismaClient, actor: AuthorizedActionContext,
  candidates: readonly FinanceNativeTransportRequirement[]) {
  if (isPairedFinanceHuman(actor) && !(await pairedFinanceScopes(db, actor))?.includes('finance_read')) return []
  const decisions = await checkPolicyBatch(db, actor, [...candidates])
  return candidates.filter((_, index) => decisions[index]?.allowed)
}

/** Use one current person and the canonical policy evaluator for the entire discovery request. */
export const readFinanceNativeTransportContext = async (db: PrismaClient, source: AuthorizedActionContext) => {
  const paired = isPairedFinanceHuman(source)
  const actor = await requireFinanceNativeTransportHuman(db, source, !paired)
  const candidates = paired ? requirements.filter(item => item.action === 'view') : requirements
  const admitted = await admittedActions(db, actor, candidates)
  const ledger = admitted.length ? await db.financeNativeLedger.findFirst({
    where: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }, select: { id: true },
  }) : null
  const deliveryActor = await requireFinanceHumanAccess(db, actor, reject)
  const current = await admittedActions(db, deliveryActor, admitted)
  await requireFinanceHumanAccess(db, deliveryActor, reject)
  if (paired && !(await pairedFinanceScopes(db, deliveryActor))?.includes('finance_read')) current.length = 0
  return FinanceNativeTransportContextSchema.parse({ contractVersion: 1,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    ledger: current.length ? ledger : null, admittedActions: current,
    effects: 'unavailable', customerAvailability: 'not_asserted' })
}
