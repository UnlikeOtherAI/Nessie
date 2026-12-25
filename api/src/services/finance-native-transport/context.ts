import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeTransportContextSchema,
  type FinanceNativeTransportRequirement } from '@nessie/schemas/finance-native-transport'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { isPairedFinanceHuman, pairedFinanceScopes } from '../finance-paired-access.js'
import { checkPolicyBatch } from '../policy.js'
import { FinanceEntityError, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

const reject = (failure: 'not_found' | 'unavailable' | 'denied'): never => {
  throw new FinanceNativeAccessError(failure === 'not_found' ? 'scope_not_found'
    : failure === 'unavailable' ? 'authority_unavailable' : 'authority_denied')
}
const prepareTransportHuman = async (source: AuthorizedActionContext, fresh: boolean) => {
  if (source.actor.actorType !== 'user' || source.actionContext.agentId || source.actionContext.toolId
    || source.actionContext.teamId && source.actionContext.teamId !== source.tenant.teamId
    || source.actionContext.agentCredentialId && !isPairedFinanceHuman(source))
    throw new FinanceNativeAccessError('scope_not_found')
  return prepareFinanceHumanAuthority(source, fresh, reject)
}

export const requireFinanceNativeTransportHuman = async (db: PrismaClient, source: AuthorizedActionContext) =>
  requireFinanceHumanAccess(db, await prepareTransportHuman(source, false), reject)

const requirements: readonly FinanceNativeTransportRequirement[] = [
  { resourceType: 'finance_issuer', action: 'view' }, { resourceType: 'finance_issuer', action: 'admin' },
  { resourceType: 'finance_invoice', action: 'view' }, { resourceType: 'finance_invoice', action: 'create' },
  { resourceType: 'finance_invoice', action: 'edit' }, { resourceType: 'finance_invoice', action: 'assign' },
  { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_credit', action: 'create' }, { resourceType: 'finance_settlement', action: 'view' },
  { resourceType: 'finance_settlement', action: 'create' }, { resourceType: 'finance_settlement', action: 'link' },
  { resourceType: 'finance_settlement', action: 'revoke' }, { resourceType: 'finance_forecast', action: 'view' },
  { resourceType: 'finance_forecast', action: 'create' },
]
async function admittedActions(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  candidates: readonly FinanceNativeTransportRequirement[]) {
  if (isPairedFinanceHuman(actor) && !(await pairedFinanceScopes(db, actor))?.includes('finance_read')) return []
  const decisions = await checkPolicyBatch(db, actor, [...candidates])
  return candidates.filter((_, index) => decisions[index]?.allowed)
}

/** Prepare once, then recheck current authority and policy after reading the selected team's entity ledger. */
export const readFinanceNativeTransportContext = async (
  db: PrismaClient,
  source: AuthorizedActionContext,
  entityRef?: FinanceEntityRef,
) => {
  const paired = isPairedFinanceHuman(source)
  // Preparing can call UOA, so it must finish before either database transaction takes a custody lock.
  const prepared = await prepareTransportHuman(source, !paired)
  const candidates = paired ? requirements.filter(item => item.action === 'view') : requirements
  const { admitted, ledger, entity } = await db.$transaction(async tx => {
    const actor = await requireFinanceHumanAccess(tx, prepared, reject)
    const admitted = await admittedActions(tx, actor, candidates)
    let resolved: { entityKey: string; entityId: string | null } = { entityKey: 'default', entityId: null }
    try {
      resolved = await resolveFinanceEntityKey(
        tx,
        { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! },
        entityRef?.entityId ?? entityRef?.entityKey,
      )
    } catch (error) {
      if (error instanceof FinanceEntityError) throw new FinanceNativeAccessError('scope_not_found')
      throw error
    }
    const [ledger, entity] = await Promise.all([
      admitted.length ? tx.financeNativeLedger.findFirst({
        where: {
          organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId!,
          entityKey: resolved.entityKey,
        },
        select: { id: true },
      }) : Promise.resolve(null),
      resolved.entityId ? tx.financeEntity.findFirst({
        where: {
          id: resolved.entityId,
          organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId!,
          archivedAt: null,
        },
        select: { id: true, slug: true, bookKey: true, name: true, legalName: true, countryCode: true, currency: true },
      }) : Promise.resolve(null),
    ])
    return { admitted, ledger, entity }
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  const current = await db.$transaction(async tx => {
    // This fresh phase sees revocations committed while the source was being read.
    const actor = await requireFinanceHumanAccess(tx, prepared, reject)
    const [admittedNow, pairedScopes] = await Promise.all([
      admittedActions(tx, actor, admitted),
      paired ? pairedFinanceScopes(tx, actor) : Promise.resolve(null),
    ])
    return paired && !pairedScopes?.includes('finance_read') ? [] : admittedNow
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  return FinanceNativeTransportContextSchema.parse({
    contractVersion: 1,
    organizationId: prepared.tenant.organizationId,
    teamId: prepared.tenant.teamId,
    ledger: current.length ? ledger : null,
    ...(entity ? { entity } : {}),
    admittedActions: current,
    effects: 'unavailable',
    customerAvailability: 'not_asserted',
  })
}
