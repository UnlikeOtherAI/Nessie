import { FINANCE_CASH_COMMAND_BOUNDARIES, FINANCE_GENERAL_LEDGER_COMMAND_BOUNDARIES,
  FINANCE_LABEL_COMMAND_BOUNDARIES, FINANCE_NATIVE_ACTION_BOUNDARIES,
  FINANCE_NATIVE_ACTION_PAGES, FINANCE_PAGE_IDS, FINANCE_PAYABLE_COMMAND_BOUNDARIES, FINANCE_PERSON_CASH_PAGES,
  FINANCE_REPORTING_COMMAND_BOUNDARIES, type FinanceIntentBoundary, type FinancePageId,
  type FinancePersonCashAction } from '@nessie/schemas/finance-intents'
import { z } from 'zod'
import { cashStatementCommands, FinanceCashEffectOperations } from '@nessie/schemas/finance-cash'

import { readCashOverview } from '../../services/finance-cash-reports/service.js'
import { protectFinanceEntityRead } from '../../services/finance-entities/access.js'
import { resolveFinanceEntityKey } from '../../services/finance-entities/scope.js'
import { listFinanceEntities } from '../../services/finance-entities/service.js'
import type { McpToolDefinition } from '../tool-context.js'
import { FINANCE_CASH_VIEW, financePageUrl, financeRefusal, financeTool, guardFinance, readCurrentSource,
  type FinanceToolSession } from './finance-access.js'
import { financePersonStep, type FinanceHandoffSubject } from './finance-person-steps.js'

/** Where to start, what a program may do in each part of Finance, and where the person does the rest. */

type Operation = {
  operation: string
  completedBy: FinanceIntentBoundary
  /** The tool that runs the action or files the person's proposal. */
  tool?: string
  proposalTool?: string
  page: FinancePageId
}

const entries = <K extends string>(map: Record<K, FinanceIntentBoundary>) =>
  Object.entries(map) as [K, FinanceIntentBoundary][]
const program = (operation: string, tool: string, page: FinancePageId): Operation =>
  ({ operation, completedBy: 'program', tool, page })
const person = (operation: string, page: FinancePageId, proposalTool?: string): Operation => ({
  operation, completedBy: 'person', page, ...(proposalTool && { tool: proposalTool, proposalTool }),
})

const nativeProposalTools: Record<string, string> = {
  'settlement.record': 'nessie_finance_settlement_propose',
  'issuer.configure': 'nessie_finance_document_propose',
  'series.create': 'nessie_finance_document_propose',
  'allocation.create': 'nessie_finance_settlement_propose',
  'allocation.reverse': 'nessie_finance_settlement_propose',
  'refund.record': 'nessie_finance_settlement_propose',
  'dispute.record': 'nessie_finance_settlement_propose',
  'dispute.resolve': 'nessie_finance_settlement_propose',
  'association.remap': 'nessie_finance_settlement_propose',
  'invoice.prepare': 'nessie_finance_document_propose',
  'credit.prepare': 'nessie_finance_document_propose',
  'invoice.issue': 'nessie_finance_document_propose',
  'credit.issue': 'nessie_finance_document_propose',
  'invoice.availability.record': 'nessie_finance_document_propose',
  'credit.availability.record': 'nessie_finance_document_propose',
  'invoice.responsibility.record': 'nessie_finance_document_propose',
  'credit.responsibility.record': 'nessie_finance_document_propose',
  'invoice.retention.extend': 'nessie_finance_document_propose',
  'credit.retention.extend': 'nessie_finance_document_propose',
}

const cashProgramPage: Record<string, FinancePageId> = {
  renameAccount: 'accounts', archiveAccount: 'accounts', reactivateAccount: 'accounts', createTemplate: 'templates',
  editTemplate: 'templates', archiveTemplate: 'templates', supplier: 'suppliers', receipt: 'receipts',
  editReceipt: 'receipt', setReceiptLines: 'receipt', categoriseReceipt: 'receipt',
  matchReceipt: 'receipt', detachReceipt: 'receipt',
  match: 'reconciliation', schedule: 'schedules', editSchedule: 'schedule', stopSchedule: 'schedule',
  skipSchedule: 'schedule', pauseSchedule: 'schedule', resumeSchedule: 'schedule', preferences: 'preferences',
}

const cashProposalActions = new Set([
  'postReceipt', 'postScheduled', 'matchGroup', ...Object.keys(FinanceCashEffectOperations),
  ...cashStatementCommands.map(command => command.shape.action.value),
])

/** Every Finance change a screen offers, with who completes it for a program. */
export const financeOperations = (): Operation[] => [
  ...entries(FINANCE_CASH_COMMAND_BOUNDARIES).map(([action, boundary]) => boundary === 'program'
    ? program('cash.' + action, 'nessie_finance_cash_save', cashProgramPage[action] ?? 'home')
    : { ...person('cash.' + action, FINANCE_PERSON_CASH_PAGES[action as FinancePersonCashAction]),
      ...(cashProposalActions.has(action)
        && { proposalTool: 'nessie_finance_cash_save' }) }),
  ...entries(FINANCE_LABEL_COMMAND_BOUNDARIES).map(([action]) =>
    program('label.' + action, 'nessie_finance_classification_save', 'preferences')),
  program('cash.matchGroup.save', 'nessie_finance_cash_save', 'bankLine'),
  program('cash.voidReceipt.draft', 'nessie_finance_cash_save', 'receipt'),
  program('association.remap.save', 'nessie_finance_association_save', 'invoice'),
  program('classification.save', 'nessie_finance_classification_save', 'transaction'),
  program('receipt.category.suggest', 'nessie_finance_receipt_category_suggest', 'receipt'),
  ...entries(FINANCE_REPORTING_COMMAND_BOUNDARIES).map(([action]) =>
    program('reporting.' + action, 'nessie_finance_reporting_save', 'preferences')),
  program('report.export', 'nessie_finance_report_export', 'reports'),
  program('generalLedger.statement.download', 'nessie_finance_ledger_get', 'reports'),
  ...entries(FINANCE_PAYABLE_COMMAND_BOUNDARIES).map(([action]) => ({
    ...person('payable.' + action, 'supplier'), proposalTool: 'nessie_finance_payable_propose',
  })),
  ...entries(FINANCE_GENERAL_LEDGER_COMMAND_BOUNDARIES).map(([action]) => ({
    ...person('generalLedger.' + action, 'generalLedger'), proposalTool: 'nessie_finance_ledger_propose',
  })),
  program('draft.save', 'nessie_finance_draft_write', 'draft'),
  program('draft.delete', 'nessie_finance_draft_write', 'draft'),
  program('draft.evidence.preview', 'nessie_finance_draft_get', 'draft'),
  program('client.create', 'nessie_clients_crm_record_create', 'clients'),
  program('client.update', 'nessie_clients_crm_record_update', 'clients'),
  ...entries(FINANCE_NATIVE_ACTION_BOUNDARIES).map(([action]) =>
    person(action, FINANCE_NATIVE_ACTION_PAGES[action], nativeProposalTools[action])),
  program('issuer.reconcile', 'nessie_finance_issuer_get', 'issuer'),
  program('invoice.pdf.prepare', 'nessie_finance_document_pdf_prepare', 'invoicePreparation'),
  program('invoice.pdf.download', 'nessie_finance_document_get', 'invoice'),
  program('credit.pdf.prepare', 'nessie_finance_document_pdf_prepare', 'creditPreparation'),
  program('credit.pdf.download', 'nessie_finance_document_get', 'credit'),
  program('invoice.review', 'nessie_finance_billing_review', 'draft'),
  program('credit.review', 'nessie_finance_billing_review', 'invoice'),
  person('invoice.email.send', 'invoicePreparation', 'nessie_finance_document_propose'),
  person('credit.email.send', 'creditPreparation', 'nessie_finance_document_propose'),
  program('invoice.email.review', 'nessie_finance_billing_review', 'invoicePreparation'),
  program('credit.email.review', 'nessie_finance_billing_review', 'creditPreparation'),
  program('invoice.email.attempt', 'nessie_finance_billing_review', 'invoicePreparation'),
  program('credit.email.attempt', 'nessie_finance_billing_review', 'creditPreparation'),
  program('settlement.review', 'nessie_finance_billing_review', 'settlements'),
  program('dispute.get', 'nessie_finance_document_get', 'invoice'),
  program('association.review', 'nessie_finance_billing_review', 'invoice'),
  program('books.get', 'nessie_finance_books_get', 'books'),
  person('books.declare', 'books', 'nessie_finance_books_propose'),
  person('books.retire', 'books', 'nessie_finance_books_propose'),
]

const recordId = z.string().uuid().optional()
const handoffSubject = z.object({
  ledgerId: recordId, documentId: recordId, documentKind: z.enum(['invoice', 'credit']).optional(),
  settlementId: recordId, draftId: recordId, supplierId: recordId, billId: recordId, receiptId: recordId,
  statementId: recordId, lineId: recordId, scheduleId: recordId, entryId: recordId, accountId: recordId,
}).strict()
const personOperations = () => financeOperations().filter(entry => entry.completedBy === 'person')

const attempt = async (run: () => Promise<unknown>) => {
  try { return await run() }
  catch (error) {
    const refusal = financeRefusal(error)
    if (refusal) return refusal
    throw error
  }
}

type EntitySummary = {
  id: string, name: string, legalName: string, countryCode: string, currency: string, isDefault: boolean
}

/** The team's business entities (companies), each with its own books, issuer, numbering and drafts. */
const readEntities = async (session: FinanceToolSession) => {
  const db = session.context.prisma
  const list = await protectFinanceEntityRead(db, session.actor, () => listFinanceEntities(db, session.scope))
  session.beforeRelease(() => protectFinanceEntityRead(db, session.actor, async () => undefined))
  return {
    defaultEntityId: list.defaultEntityId,
    entities: list.entities.map((entity): EntitySummary => ({ id: entity.id, name: entity.name,
      legalName: entity.legalName, countryCode: entity.countryCode, currency: entity.currency,
      isDefault: entity.isDefault })),
  }
}

const overview = async (session: FinanceToolSession, input: { entityId?: unknown }) => {
  const { finance, scope } = session
  const clientsLent = session.context.scopes.includes('clients_read')
  const entities = await attempt(() => readEntities(session))
  const entityId = input.entityId === undefined ? undefined : z.string().uuid().parse(input.entityId)
  const listed = (entities as { entities?: EntitySummary[] }).entities ?? []
  if (entityId && !listed.some(entity => entity.id === entityId)) {
    return { code: 'FINANCE_ENTITY_NOT_FOUND', entities,
      error: 'Pass an `id` from `entities`, or leave out entityId for the team’s default entity.' }
  }
  const entityKey = entityId
    ? (await resolveFinanceEntityKey(session.context.prisma, scope, entityId)).entityKey : undefined
  return {
    ...scope,
    ...(entityId ? { entityId } : {}),
    page: await financePageUrl(session, 'home', undefined, entityId),
    mayPrepare: session.context.scopes.includes('finance_write'),
    entities,
    // The invoice ledger id and the native views this connection may use, for the chosen entity.
    invoicing: await attempt(() => readCurrentSource(session,
      () => finance.native().readContext(session.actor, entityId ? { entityId } : undefined),
      value => [value.ledger, value.admittedActions])),
    cash: await attempt(() => guardFinance(session, FINANCE_CASH_VIEW,
      () => readCashOverview(session.context.prisma, entityKey ? { ...scope, entityKey } : scope))),
    drafts: await attempt(() => readCurrentSource(session, () => finance.drafts().capabilities(session.actor),
      value => value)),
    clients: clientsLent ? await attempt(() => readCurrentSource(session,
      () => finance.clients().capabilities(session.actor),
      value => value.state === 'ready' ? [value.state, value.binding] : [value.state]))
      : { code: 'FINANCE_CLIENTS_SCOPE_MISSING', error: 'Clients also needs the Read Clients permission.' },
  }
}

export const financeOverviewTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_overview', title: 'Read the Finance overview', effect: 'read',
    description: 'Start here: the selected team’s business entities, cash balances, the invoice ledger id and what '
      + 'this connection may read, draft permissions, the client source and the Finance address. Finance covers one '
      + 'team at a time; pass `entityId` from `entities` for another company’s ledger and cash.',
    inputSchema: {
      entityId: z.string().uuid().optional()
        .describe('Business entity `id` from `entities`; omit for the team’s default entity.'),
    },
    scopes: ['finance_read'],
    run: overview,
  }),
  financeTool({
    name: 'nessie_finance_operation_list', title: 'List Finance steps, pages or hand a step to the person', effect: 'read',
    description: 'List every Finance change with its tool or person handoff and page URL. Pass `page` to link one page, '
      + 'or pass `handoff: true` with a person `operation` and optional `subject` ids to prepare a person handoff link and current record.',
    inputSchema: {
      operation: z.string().min(1).max(80).optional(),
      recordId: z.string().uuid().optional(),
      page: z.enum(FINANCE_PAGE_IDS).optional().describe('Link one Finance page instead of listing steps.'),
      handoff: z.boolean().optional().describe('True to get the person handoff page and current saved record for `operation`.'),
      subject: handoffSubject.optional(),
    },
    scopes: ['finance_read'],
    run: async (session, input) => {
      if (input.handoff === true) {
        const step = personOperations().find(entry => entry.operation === input.operation)
        if (!step) return { code: 'FINANCE_OPERATION_UNKNOWN',
          error: 'Name a step the person completes, from nessie_finance_operation_list.' }
        return financePersonStep(session, step.operation, step.page,
          handoffSubject.parse(input.subject ?? {}) as FinanceHandoffSubject)
      }
      const recordId = input.recordId as string | undefined
      if (input.page) return { page: input.page,
        url: await financePageUrl(session, input.page as FinancePageId, recordId) }
      const found = financeOperations().filter(entry => !input.operation || entry.operation === input.operation)
      if (!found.length) return { code: 'FINANCE_OPERATION_UNKNOWN', error: 'List the operations without a name.' }
      return { operations: await Promise.all(found.map(async entry => ({
        operation: entry.operation, completedBy: entry.completedBy, ...(entry.tool ? { tool: entry.tool } : {}),
        ...(entry.proposalTool ? { proposalTool: entry.proposalTool } : {}),
        url: await financePageUrl(session, entry.page, input.operation ? recordId : undefined),
      }))) }
    },
  }),
]
