import { FinanceClientRefSchema, FinanceClientSearchQuerySchema, FinanceDraftEvidenceQuerySchema,
  FinanceDraftInventoryQuerySchema, FinanceDraftWriteSchema, FinanceDraftDeleteSchema, FinanceNativeIdSchema,
  type FinanceClientRecord, type PolicyAction } from '@nessie/schemas'
import { z } from 'zod'

import { requireFinanceDraftAccess } from '../../services/finance-drafts/access.js'
import { draftProposalView, invoiceProposalView } from '../../services/finance-native-proposals/documents.js'
import { readFinanceDraftRevision } from '../../services/finance-native-read/preparations.js'
import { McpImageResult, type McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, readCurrentSource, type FinanceToolSession } from './finance-access.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'
import { readFinanceTicketEvidenceFile } from './finance-ticket-evidence.js'

/**
 * Finance clients and invoice drafts. Clients come from the person's CRM, so
 * these also need the Clients read permission the person lent separately, and
 * the CRM record is read again before an answer leaves.
 */

const id = z.string().uuid()
/** A team can keep several companies and each draft belongs to one. Omitted, the team's default entity. */
const entityId = z.string().uuid().optional()
  .describe('Business entity `id` from nessie_finance_overview `entities`; omit for the default entity.')
const entityRefOf = (input: { entityId?: unknown }) =>
  input.entityId ? { entityId: id.parse(input.entityId) } : undefined
const clientFacts = (client: FinanceClientRecord) =>
  [client.reference, client.role, client.displayName, client.contactFields, client.redactedKeys]

const draftStillAdmitted = (session: FinanceToolSession, action: PolicyAction) =>
  session.beforeRelease(() => requireFinanceDraftAccess(session.context.prisma, session.actor, action))

const readDraftFile = async (session: FinanceToolSession, draftId: string, attachmentId: string,
  entityRef?: { entityId: string }) => {
  const { stream, attachment } = await session.finance.drafts().file(session.actor, draftId, attachmentId, entityRef)
  // The file's own source decides who may read it, so it is asked again just before the bytes leave.
  session.beforeRelease(() => session.finance.drafts().fileMetadata(session.actor, draftId, attachmentId, entityRef))
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk as Buffer)
      size += bytes.length
      if (size > MCP_ATTACHMENT_MAX_BYTES) return { code: 'FINANCE_FILE_TOO_LARGE',
        error: 'This file is larger than a program can receive. The person can open it in Finance.',
        page: await financePageUrl(session, 'draft', draftId, entityRef?.entityId) }
      chunks.push(bytes)
    }
  } finally { stream.destroy() }
  const bytes = Buffer.concat(chunks)
  const metadata = { filename: attachment.filename, mime: attachment.mime, byteLength: bytes.length }
  return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(attachment.mime)
    ? new McpImageResult(metadata, { type: 'image', data: bytes.toString('base64'), mimeType: attachment.mime })
    : { ...metadata, base64: bytes.toString('base64') }
}

const ClientReadModeSchema = z.enum(['capability', 'search', 'resolve'])
const DraftReadModeSchema = z.enum(['draft', 'receipt', 'revision', 'evidence_list', 'file', 'ticket_file'])
const DraftWriteActionSchema = z.enum(['save', 'delete'])

export const financeRecordTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_client_get', title: 'Read Finance client source, search or resolve', effect: 'read',
    description: 'Read Finance CRM clients: `mode` capability (default; check CRM binding and record types), '
      + 'search (pass `search`), or resolve (pass `reference` for one exact client).',
    inputSchema: {
      mode: ClientReadModeSchema.optional(),
      search: FinanceClientSearchQuerySchema.optional(),
      reference: FinanceClientRefSchema.optional(),
    },
    scopes: ['finance_read', 'clients_read'],
    run: (session, input) => {
      const mode = ClientReadModeSchema.parse(input.mode ?? 'capability')
      if (mode === 'search') {
        const query = FinanceClientSearchQuerySchema.parse(input.search)
        return readCurrentSource(session, () => session.finance.clients().search(session.actor, query),
          value => [value.binding, value.records.map(clientFacts)])
      }
      if (mode === 'resolve') {
        const reference = FinanceClientRefSchema.parse(input.reference)
        return readCurrentSource(session, () => session.finance.clients().resolve(session.actor, reference),
          value => [value.binding, clientFacts(value.client)])
      }
      return readCurrentSource(session, () => session.finance.clients().capabilities(session.actor),
        value => value.state === 'ready' ? [value.state, value.binding, value.roles] : [value.state, value.code])
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_list', title: 'List invoice drafts', effect: 'read',
    description: 'List the team’s saved invoice drafts, optionally for one client (authorityBindingId, '
      + 'nativeObjectId and nativeRecordId together), with preview totals and what still blocks issue. '
      + 'Pass `entityId` for another business entity’s drafts.',
    inputSchema: { query: FinanceDraftInventoryQuerySchema.optional(), entityId },
    scopes: ['finance_read'],
    run: async (session, input) => {
      const query = FinanceDraftInventoryQuerySchema.parse(input.query ?? {})
      const inventory = await readCurrentSource(session,
        () => session.finance.drafts().list(session.actor, query, entityRefOf(input)),
        value => value.drafts.map(draft => [draft.id, draft.revision]))
      return { ...inventory, capabilities: await session.finance.drafts().capabilities(session.actor) }
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_get', title: 'Read an invoice draft, receipt, revision or evidence file', effect: 'read',
    description: 'Read draft details: `mode` draft (default; pass `draftId`), receipt (pass `receiptKey` to check a save/delete), '
      + 'revision (pass `ledgerId` and `draftId` for content hash), evidence_list (pass `query` to find linkable files), '
      + 'file (pass `draftId` and `attachmentId` for a linked file), or ticket_file (requires `boards_read`; pass `ticketId` and `attachmentId` to preview a ticket original with SHA-256). '
      + 'Pass `entityId` when the draft belongs to another business entity.',
    inputSchema: {
      mode: DraftReadModeSchema.optional(),
      draftId: id.optional(),
      receiptKey: id.optional(),
      ledgerId: FinanceNativeIdSchema.optional(),
      query: FinanceDraftEvidenceQuerySchema.optional(),
      attachmentId: id.optional(),
      ticketId: id.optional(),
      entityId,
    },
    scopes: (input) => input.mode === 'ticket_file' ? ['finance_read', 'boards_read'] : ['finance_read'],
    run: async (session, input) => {
      const mode = DraftReadModeSchema.parse(input.mode ?? (input.receiptKey ? 'receipt' : 'draft'))
      const entityRef = entityRefOf(input)
      if (mode === 'revision') {
        return guardFinance(session, [draftProposalView, invoiceProposalView], () =>
          readFinanceDraftRevision(session.context.prisma, session.actor,
            FinanceNativeIdSchema.parse(input.ledgerId).toLowerCase(),
            FinanceNativeIdSchema.parse(input.draftId).toLowerCase()))
      }
      if (mode === 'evidence_list') {
        const query = FinanceDraftEvidenceQuerySchema.parse(input.query)
        return readCurrentSource(session, () => session.finance.drafts().evidence(session.actor, query),
          value => value)
      }
      if (mode === 'file') {
        return readDraftFile(session, id.parse(input.draftId), id.parse(input.attachmentId), entityRef)
      }
      if (mode === 'ticket_file') {
        return readFinanceTicketEvidenceFile(session, { ticketId: input.ticketId, attachmentId: input.attachmentId })
      }
      if (mode === 'receipt') {
        if (!input.receiptKey) return { code: 'FINANCE_INVALID_REQUEST', error: 'Pass receiptKey when mode is receipt.' }
        draftStillAdmitted(session, 'view')
        return session.finance.drafts().receipt(session.actor, id.parse(input.receiptKey), entityRef)
      }
      if (!input.draftId) return { code: 'FINANCE_INVALID_REQUEST', error: 'Pass either draftId or receiptKey.' }
      draftStillAdmitted(session, 'view')
      const draft = await readCurrentSource(session,
        () => session.finance.drafts().get(session.actor, id.parse(input.draftId), entityRef),
        value => [value.id, value.revision])
      return { draft, page: await financePageUrl(session, 'draft', draft.id, entityRef?.entityId) }
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_write', title: 'Save or delete an invoice draft', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    description: 'Create/replace (`action`: save, default; requires `clients_read`; expectedRevision 0 creates) '
      + 'or delete (`action`: delete, delete runner) a saved invoice draft. Use a new UUID `key` inside `draft`. '
      + 'Pass `entityId` to keep the draft in another business entity.',
    inputSchema: {
      action: DraftWriteActionSchema.optional(),
      draft: z.union([FinanceDraftWriteSchema, FinanceDraftDeleteSchema]),
      entityId,
    },
    scopes: (input) => input.action === 'delete' ? ['finance_write'] : ['finance_write', 'clients_read'],
    run: async (session, input) => {
      const action = DraftWriteActionSchema.parse(input.action ?? 'save')
      const entityRef = entityRefOf(input)
      if (action === 'delete') {
        const command = FinanceDraftDeleteSchema.parse(input.draft)
        draftStillAdmitted(session, 'revoke')
        return session.finance.drafts().delete(session.actor, command, entityRef)
      }
      const command = FinanceDraftWriteSchema.parse(input.draft)
      draftStillAdmitted(session, command.expectedRevision === 0 ? 'create' : 'edit')
      const saved = await session.finance.drafts().save(session.actor, command, entityRef)
      return { ...saved, page: await financePageUrl(session, 'draft', command.draftId, entityRef?.entityId) }
    },
  }),
]
