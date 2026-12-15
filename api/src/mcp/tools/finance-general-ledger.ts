import { z } from 'zod'
import { GENERAL_LEDGER_PATH, GeneralLedgerCloseQuerySchema, GeneralLedgerHistoryQuerySchema,
  GeneralLedgerProposalActions, GeneralLedgerProposalSchema, GeneralLedgerReportQuerySchema,
  GeneralLedgerRequestSchema, GeneralLedgerSequenceSchema, GeneralLedgerSourcePageQuerySchema,
  GeneralLedgerSourceRefSchema, generalLedgerProposalRecordPath } from '@nessie/schemas/finance-general-ledger'
import { FinanceLedgerActivityQuerySchema, FinanceLedgerPinnedStatementQuerySchema, FinanceLedgerStatementQuerySchema }
  from '@nessie/schemas/finance-general-ledger-statements'
import { FinanceNativeTransportEventsQuerySchema, FinanceNativeTransportEventsSchema,
  FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceCashError } from '../../services/finance-cash/values.js'
import type { FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { GeneralLedgerError } from '../../services/finance-general-ledger/errors.js'
import { generalLedgerProposals } from '../../services/finance-general-ledger/proposals.js'
import { readGeneralLedgerCloseReview, readGeneralLedgerHistory, readGeneralLedgerJournal, readGeneralLedgerWorkspace }
  from '../../services/finance-general-ledger/read.js'
import { readGeneralLedgerReport } from '../../services/finance-general-ledger/report.js'
import { canReadGeneralLedgerCloseSources, generalLedgerCloseSourceAccess, generalLedgerCounterpartAccess,
  generalLedgerSourceAccess, postingSourcePermissions, readGeneralLedgerCounterparts, readGeneralLedgerSources }
  from '../../services/finance-general-ledger/sources.js'
import { financeLedgerStatementFile } from '../../services/finance-general-ledger-statements/export.js'
import { readFinanceLedgerActivity, readFinanceLedgerStatement } from '../../services/finance-general-ledger-statements/statement.js'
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

const nativeEventsAccess: FinanceNativeRequirement[] = [
  { resourceType: 'finance_issuer', action: 'view' },
  { resourceType: 'finance_invoice', action: 'view' },
  { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_settlement', action: 'view' },
]

const query = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace') }).strict(),
  z.object({ kind: z.literal('report'), period: GeneralLedgerReportQuerySchema }).strict(),
  z.object({ kind: z.literal('statement'), period: FinanceLedgerStatementQuerySchema }).strict(),
  z.object({ kind: z.literal('statement_download'), period: FinanceLedgerPinnedStatementQuerySchema,
    format: z.enum(['csv', 'json']) }).strict(),
  z.object({ kind: z.literal('native_events'), snapshot: FinanceNativeTransportSnapshotSchema,
    limit: z.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(4096).optional() }).strict(),
  z.object({ kind: z.literal('account_activity'), accountId: z.string().uuid(), filter: FinanceLedgerActivityQuerySchema }).strict(),
  z.object({ kind: z.literal('history'), filter: GeneralLedgerHistoryQuerySchema }).strict(),
  z.object({ kind: z.literal('journal'), id: z.string().uuid(), throughSequence: GeneralLedgerSequenceSchema.optional() }).strict(),
  z.object({ kind: z.literal('sources'), filter: GeneralLedgerSourcePageQuerySchema }).strict(),
  z.object({ kind: z.literal('counterparts'), source: GeneralLedgerSourceRefSchema }).strict(),
  z.object({ kind: z.literal('close_review'), filter: GeneralLedgerCloseQuerySchema }).strict(),
])

async function readLedger(session: FinanceToolSession, input: z.infer<typeof query>) {
  const { actor, scope, context: { prisma } } = session
  if (input.kind === 'native_events') {
    return guardFinance(session, nativeEventsAccess, async () => FinanceNativeTransportEventsSchema.parse(
      await session.finance.native().readers.listEvents(actor,
        FinanceNativeTransportEventsQuerySchema.parse({
          snapshot: input.snapshot, limit: input.limit, cursor: input.cursor,
        }))))
  }
  if (input.kind === 'statement_download') {
    return guardFinance(session, FINANCE_CASH_VIEW, async () => {
      const report = await prisma.$transaction(
        tx => readFinanceLedgerStatement(tx, scope, input.period),
        { isolationLevel: 'RepeatableRead', timeout: 30000 })
      if (!report) throw new FinanceCashError('not_found')
      return financeLedgerStatementFile(report, input.format)
    })
  }
  try {
    const includeCloseCoverage = input.kind === 'history' && await canReadGeneralLedgerCloseSources(prisma, actor)
    const requirements = [...FINANCE_CASH_VIEW]
    if (input.kind === 'sources') requirements.push(...generalLedgerSourceAccess(input.filter.kind))
    if (input.kind === 'counterparts') requirements.push(...generalLedgerCounterpartAccess(input.source.kind))
    if (input.kind === 'close_review' || includeCloseCoverage) requirements.push(...generalLedgerCloseSourceAccess)
    return await guardFinance<unknown>(session, requirements, () => {
      if (input.kind === 'workspace') return readGeneralLedgerWorkspace(prisma, actor, scope)
      return prisma.$transaction<unknown>(tx => {
        switch (input.kind) {
          case 'report': return readGeneralLedgerReport(tx, scope, input.period)
          case 'statement': return readFinanceLedgerStatement(tx, scope, input.period)
          case 'account_activity': return readFinanceLedgerActivity(tx, scope, input.accountId, input.filter)
          case 'history': return readGeneralLedgerHistory(tx, scope, input.filter, includeCloseCoverage)
          case 'journal': return readGeneralLedgerJournal(tx, scope, input.id, input.throughSequence)
          case 'sources': return readGeneralLedgerSources(tx, scope, input.filter.kind, input.filter.after, input.filter)
          case 'counterparts': return readGeneralLedgerCounterparts(tx, scope, input.source)
          case 'close_review': return readGeneralLedgerCloseReview(tx, scope, input.filter.until)
        }
      }, { isolationLevel: 'RepeatableRead', timeout: input.kind === 'statement' || input.kind === 'account_activity' ? 30000 : 15000 })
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
    name: 'nessie_finance_ledger_get', title: 'Read the general ledger, statements or events', effect: 'read',
    description: 'Read the selected team’s chart, journals, statements, CSV/JSON statement download (`statement_download`), '
      + 'invoice ledger event stream (`native_events`), source records, matching counterparts or period close coverage.',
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
