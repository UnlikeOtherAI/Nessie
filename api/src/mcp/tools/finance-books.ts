import { z } from 'zod'
import {
  FinanceBooksOwnershipIntentSchema, FinanceBooksOwnershipMapSchema, FinanceBooksOwnershipProposalSchema,
} from '@nessie/schemas'
import {
  booksOwnershipProposals, booksProposalView, readBooksOwnershipMap,
} from '../../services/finance-books/proposals.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, financePageUrl, financeTool, guardFinance, readCurrentSource } from './finance-access.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
const operation = z.enum(['declare', 'retire'])

export const financeBooksTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_books_get', title: 'Read the selected team’s Xero books mapping', effect: 'read',
    description: 'Get the current saved connection version and ownership generation for a team Xero connection. '
      + 'Ask the person for the connection ID in Apps → Xero → Overview. '
      + 'Provider identity and credentials stay in the person’s review. This does not enable financial reads.',
    inputSchema: { connectionId: id }, scopes: ['finance_read'],
    run: (session, input) => guardFinance(session, [booksProposalView], () => readCurrentSource(session, async () =>
      FinanceBooksOwnershipMapSchema.parse(await readBooksOwnershipMap(session.context.prisma, session.actor,
        id.parse(input.connectionId))), map => map)),
  }),
  financeTool({
    name: 'nessie_finance_books_propose', title: 'Request Xero books ownership review', effect: 'write',
    description: 'Open a saved request to declare or retire ownership for the exact team mapping returned by '
      + 'nessie_finance_books_get. The person checks the provider in Apps and makes the decision. '
      + 'Retry with the same key, or read the decision and receipt with nessie_finance_proposal_get.',
    inputSchema: { operation, key: id, mapping: FinanceBooksOwnershipIntentSchema },
    scopes: ['finance_read', 'finance_write'],
    run: async (session, input) => {
      const action = operation.parse(input.operation)
      const mapping = FinanceBooksOwnershipIntentSchema.parse(input.mapping)
      admitAtRelease(session, [booksProposalView])
      const proposal = FinanceBooksOwnershipProposalSchema.parse(await booksOwnershipProposals[action].open(
        session.context.prisma, session.actor, id.parse(input.key), mapping))
      const query = new URLSearchParams({ proposal: proposal.id, connection: proposal.review.connectionId })
      const page = (await financePageUrl(session, 'books')) + '&' + query
      return { operation: 'books.' + action, completedBy: 'person', handoff: 'approval', page,
        performed: proposal.status === 'completed', proposal }
    },
  }),
]
