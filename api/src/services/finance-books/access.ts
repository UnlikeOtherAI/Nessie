import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { checkPolicy } from '../policy.js'
import { financePolicyActor, prepareFinanceHumanAuthority, requireFinanceHumanAccess,
  type FinanceAuthorityReject } from '../finance-authority.js'
import { booksFailure } from './errors.js'
import { pairedFinanceCredentialId } from '../finance-paired-access.js'

const reject: FinanceAuthorityReject = failure => booksFailure(failure === 'not_found' ? 404
  : failure === 'unavailable' ? 503 : 403, 'authority_' + failure)
export const prepareBooksAuthority = (source: AuthorizedActionContext, admin: boolean) =>
  prepareFinanceHumanAuthority(source, admin, reject)
export const requireBooksAccess = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, admin = false) => {
  // Whose books these are is declared by a person at the screen, never through a paired program.
  if (pairedFinanceCredentialId(actor)) booksFailure(403, 'authority_denied')
  const canonical = await requireFinanceHumanAccess(db, actor, reject)
  for (const action of admin ? ['view', 'admin'] as const : ['view'] as const) {
    if (!(await checkPolicy(db, financePolicyActor(canonical), 'finance_books', action)).allowed)
      booksFailure(403, 'policy_' + action + '_denied')
  }
  return canonical
}
export const canAdminBooks = async (db: PrismaClient | Prisma.TransactionClient, actor: AuthorizedActionContext) =>
  (await checkPolicy(db, financePolicyActor(actor), 'finance_books', 'admin')).allowed

/** This admits a request for review. The human-only effect still uses requireBooksAccess. */
export const requireBooksProposalAdmin = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext) => {
  const canonical = await requireFinanceHumanAccess(db, actor, reject)
  if (!await canAdminBooks(db, canonical)) return booksFailure(403, 'policy_admin_denied')
  return canonical
}
