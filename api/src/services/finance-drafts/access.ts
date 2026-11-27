import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, PolicyAction } from '@nessie/schemas'
import { checkPolicy } from '../policy.js'
import { financePolicyActor, prepareFinanceHumanAuthority, requireFinanceHumanAccess,
  type FinanceAuthorityReject } from '../finance-authority.js'
import { draftFailure } from './errors.js'
import { pairedFinanceCredentialId, pairedFinanceScopes } from '../finance-paired-access.js'

const reject: FinanceAuthorityReject = failure => {
  if (failure === 'not_found') return draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
  if (failure === 'unavailable') return draftFailure(503, 'FINANCE_DRAFT_AUTHORITY_UNAVAILABLE')
  if (failure === 'pilot_denied') return draftFailure(403, 'FINANCE_DRAFT_PILOT_DENIED')
  return draftFailure(403, 'FINANCE_DRAFT_AUTHORITY_DENIED')
}
/** Same canonical policy evaluator; only explicit org/team/principal scopes belong to this resource. */
export const financeDraftPolicyActor = financePolicyActor
export const requireFinanceDraftAccess = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, action: PolicyAction = 'view'): Promise<AuthorizedActionContext> => {
  const canonical = await requireFinanceHumanAccess(db, actor, reject)
  if (pairedFinanceCredentialId(actor) && !(await pairedFinanceScopes(db, actor))
    ?.includes(action === 'view' ? 'finance_read' : 'finance_write')) draftFailure(403, 'FINANCE_DRAFT_SCOPE_MISSING')
  for (const needed of new Set<PolicyAction>(['view', action])) {
    const decision = await checkPolicy(db, financeDraftPolicyActor(canonical), 'finance_draft', needed)
    if (!decision.allowed) draftFailure(403, 'FINANCE_DRAFT_POLICY_DENIED')
  }
  return canonical
}
/** Reprepare the same original through its app factory outside locks; never borrow a later login. */
export const withFinanceDraftAuthority = async <T>(db: PrismaClient, source: AuthorizedActionContext,
  action: PolicyAction, work: (actor: AuthorizedActionContext) => Promise<T>): Promise<T> => {
  const prepared = await prepareFinanceHumanAuthority(source, action !== 'view', reject)
  const actor = await requireFinanceDraftAccess(db, prepared, action)
  let result: T
  try { result = await work(actor) }
  catch (error) { await requireFinanceDraftAccess(db, actor, action); throw error }
  await requireFinanceDraftAccess(db, actor, action)
  return result
}
