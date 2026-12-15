import type { PrismaClient } from '@prisma/client'
import { firstPartyConnectionMapping } from '@nessie/mcp-manage'
import {
  APPROVAL_ACTIONS, FinanceBooksOwnershipIntentSchema, FinanceBooksOwnershipMapSchema,
  FinanceBooksOwnershipReceiptSchema, type AuthorizedActionContext, type FinanceBooksOwnershipMap,
} from '@nessie/schemas'
import { createFinanceProposalService, type FinanceProposalDb } from '../finance-proposals.js'
import { requireBooksProposalAdmin } from './access.js'
import { booksFailure } from './errors.js'
import type { createFinanceBooksService } from './service.js'

export const booksProposalView = { resourceType: 'finance_books', action: 'view' } as const
export const booksApprovalActions = {
  declare: APPROVAL_ACTIONS.financeBooksDeclare,
  retire: APPROVAL_ACTIONS.financeBooksRetire,
} as const
type BooksOperation = keyof typeof booksApprovalActions
type Confirmation = {
  books: ReturnType<typeof createFinanceBooksService>
  preparationId: string
  exclusiveSalesOwnership?: true
}

/** Paired callers can identify a selected-team mapping, not resolve a person's provider credentials. */
export async function readBooksOwnershipMap(db: FinanceProposalDb, actor: AuthorizedActionContext,
  connectionId: string): Promise<FinanceBooksOwnershipMap> {
  const { organizationId, teamId } = actor.tenant
  if (!teamId) return booksFailure(404, 'connection_missing')
  const mapping = await firstPartyConnectionMapping(db, actor, connectionId, true)
  if (mapping.state !== 'ready') return booksFailure(404, 'connection_missing')
  const current = await db.financeBooksBinding.findFirst({
    where: { organizationId, teamId, connectionId }, orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, retiredAt: true, connectionVersion: true },
  })
  if (current && !current.retiredAt && current.connectionVersion !== mapping.instance.financeBooksVersion)
    return booksFailure(409, 'binding_changed')
  return { organizationId, teamId, connectionId, connectionVersion: mapping.instance.financeBooksVersion,
    generationId: current?.id ?? null, state: current ? current.retiredAt ? 'retired' : 'active' : 'unconfigured',
    source: 'person_reviews_provider', financialReadEnabled: false }
}

export function createBooksOwnershipProposal(operation: BooksOperation, confirmation?: Confirmation) {
  return createFinanceProposalService({
    action: booksApprovalActions[operation], reason: 'Review Xero books ownership',
    view: booksProposalView, command: FinanceBooksOwnershipIntentSchema,
    review: FinanceBooksOwnershipMapSchema, receipt: FinanceBooksOwnershipReceiptSchema,
    normalize: ({ connectionId, connectionVersion, generationId }) => ({
      connectionId: connectionId.toLowerCase(), connectionVersion: connectionVersion.toLowerCase(),
      generationId: generationId?.toLowerCase() ?? null,
    }),
    lockReview: async (tx, scope, command) => {
      await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${command.connectionId}::uuid
        AND organization_id = ${scope.organizationId}::uuid AND scope_type = 'team'
        AND scope_id = ${scope.teamId}::uuid FOR SHARE`
    },
    readReview: async (db, _scope, command, actor) => {
      const canonical = await requireBooksProposalAdmin(db, actor)
      const map = await readBooksOwnershipMap(db, canonical, command.connectionId)
      if (map.connectionVersion !== command.connectionVersion || map.generationId !== command.generationId
        || (map.state === 'active') !== (operation === 'retire')) return booksFailure(409, 'binding_changed')
      return map
    },
    apply: async (_db, human, key, command, approval) => {
      if (!confirmation) return booksFailure(409, 'preparation_missing')
      const { books, preparationId } = confirmation
      const { connectionId, generationId } = command
      if (operation === 'declare') {
        if (confirmation.exclusiveSalesOwnership !== true) return booksFailure(400, 'invalid')
        return books.configure(human, connectionId, { contractVersion: 1, key, preparationId,
          expectedGenerationId: generationId, exclusiveSalesOwnership: true }, approval)
      }
      if (!generationId) return booksFailure(409, 'generation_conflict')
      return books.retire(human, connectionId, { contractVersion: 1, generationId }, { preparationId, approval })
    },
  })
}

export const booksOwnershipProposals = {
  declare: createBooksOwnershipProposal('declare'),
  retire: createBooksOwnershipProposal('retire'),
}

export const listBooksOwnershipProposals = async (db: PrismaClient, actor: AuthorizedActionContext,
  connectionId: string) => (await Promise.all(Object.values(booksOwnershipProposals).map(service =>
  service.list(db, actor, { path: ['intent', 'command', 'connectionId'], equals: connectionId })))).flat()
