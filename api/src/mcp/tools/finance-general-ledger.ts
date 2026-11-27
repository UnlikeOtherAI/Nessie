import { z } from 'zod'
import { GENERAL_LEDGER_PATH, GeneralLedgerCloseQuerySchema, GeneralLedgerHistoryQuerySchema,
  GeneralLedgerProposalActions, GeneralLedgerProposalSchema, GeneralLedgerReportQuerySchema,
  GeneralLedgerRequestSchema, GeneralLedgerSequenceSchema, GeneralLedgerSourcePageQuerySchema,
  generalLedgerProposalRecordPath } from '@nessie/schemas/finance-general-ledger'
import { GeneralLedgerError } from '../../services/finance-general-ledger/errors.js'
import { generalLedgerProposals } from '../../services/finance-general-ledger/proposals.js'
import { readGeneralLedgerCloseReview, readGeneralLedgerHistory, readGeneralLedgerJournal, readGeneralLedgerWorkspace }
  from '../../services/finance-general-ledger/read.js'
import { readGeneralLedgerReport } from '../../services/finance-general-ledger/report.js'
import { generalLedgerCloseSourceAccess, generalLedgerSourceAccess, postingSourcePermissions, readGeneralLedgerSources }
  from '../../services/finance-general-ledger/sources.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitAtRelease, FINANCE_CASH_VIEW, financePageUrl, financeTool, guardFinance, type FinanceToolSession }
  from './finance-access.js'

export async function generalLedgerProposalLinks(session: FinanceToolSession, value: unknown) {
  if (!value || typeof value !== 'object' || !('operation' in value)
    || !Object.values<unknown>(GeneralLedgerProposalActions).includes(value.operation)) return value
  const proposal = GeneralLedgerProposalSchema.parse(value)
  if (proposal.review.command.action === 'close') admitAtRelease(session, generalLedgerCloseSourceAccess)
  const page = await financePageUrl(session, 'generalLedger')
  const recordPath = generalLedgerProposalRecordPath(proposal)
  return { ...proposal, page: `${page}?proposal=${proposal.id}`,
    recordPage: recordPath && page + recordPath.slice(GENERAL_LEDGER_PATH.length) }
}

const query = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace') }).strict(),
  z.object({ kind: z.literal('report'), period: GeneralLedgerReportQuerySchema }).strict(),
  z.object({ kind: z.literal('history'), filter: GeneralLedgerHistoryQuerySchema }).strict(),
  z.object({ kind: z.literal('journal'), id: z.string().uuid(), throughSequence: GeneralLedgerSequenceSchema.optional() }).strict(),
  z.object({ kind: z.literal('sources'), filter: GeneralLedgerSourcePageQuerySchema }).strict(),
  z.object({ kind: z.literal('close_review'), filter: GeneralLedgerCloseQuerySchema }).strict(),
])

async function readLedger(session: FinanceToolSession, input: z.infer<typeof query>) {
  const { actor, scope, context: { prisma } } = session
  const requirements = input.kind === 'sources'
    ? [...FINANCE_CASH_VIEW, ...generalLedgerSourceAccess(input.filter.kind)]
    : input.kind === 'close_review' ? [...FINANCE_CASH_VIEW, ...generalLedgerCloseSourceAccess] : FINANCE_CASH_VIEW
  try {
    return await guardFinance<unknown>(session, requirements, () => {
      if (input.kind === 'workspace') return readGeneralLedgerWorkspace(prisma, actor, scope)
      return prisma.$transaction<unknown>(tx => {
        switch (input.kind) {
          case 'report': return readGeneralLedgerReport(tx, scope, input.period)
          case 'history': return readGeneralLedgerHistory(tx, scope, input.filter)
          case 'journal': return readGeneralLedgerJournal(tx, scope, input.id, input.throughSequence)
          case 'sources': return readGeneralLedgerSources(tx, scope, input.filter.kind, input.filter.after, input.filter)
          case 'close_review': return readGeneralLedgerCloseReview(tx, scope, input.filter.until)
        }
      }, { isolationLevel: 'RepeatableRead', timeout: 15000 })
    })
  } catch (error) {
    if (!(error instanceof GeneralLedgerError)) throw error
    return { code: 'FINANCE_GL_' + error.reason.toUpperCase(),
      error: error.reason === 'not_found'
        ? 'That ledger record is unavailable in the selected team.' : 'Check the ledger query.' }
  }
}

export const financeGeneralLedgerTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_ledger_get', title: 'Read the general ledger', effect: 'read',
    description: 'Read the selected team’s chart, statements, journals, source review, or the source coverage to close a period. '
      + 'Use throughSequence to preserve the report or history snapshot.',
    inputSchema: { query }, scopes: ['finance_read'],
    run: (session, input) => readLedger(session, query.parse(input.query)),
  }),
  financeTool({
    name: 'nessie_finance_ledger_propose', title: 'Request approval for a general ledger change', effect: 'write',
    description: 'Propose book setup, an account, a balanced journal, a reversal, or period close. '
      + 'The proposal makes no change to accounting records until a person approves it in Finance.',
    inputSchema: GeneralLedgerRequestSchema.shape, scopes: ['finance_read', 'finance_write'],
    run: async (session, input) => {
      const { key, command } = GeneralLedgerRequestSchema.parse(input)
      const source = command.action === 'post' && command.source
      const requirements = [...FINANCE_CASH_VIEW, ...(source ? postingSourcePermissions(source) : [])]
      const proposal = await guardFinance(session, requirements,
        () => generalLedgerProposals[command.action].open(session.context.prisma, session.actor, key, command))
      return generalLedgerProposalLinks(session, proposal)
    },
  }),
]
