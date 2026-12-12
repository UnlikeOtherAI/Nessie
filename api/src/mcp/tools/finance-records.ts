import { FinanceClientRefSchema, FinanceClientSearchQuerySchema, FinanceDraftEvidenceQuerySchema,
  FinanceDraftInventoryQuerySchema, FinanceDraftWriteSchema, FinanceDraftDeleteSchema,
  type FinanceClientRecord, type PolicyAction } from '@nessie/schemas'
import { z } from 'zod'

import { requireFinanceDraftAccess } from '../../services/finance-drafts/access.js'
import { McpImageResult, type McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, readCurrentSource, type FinanceToolSession } from './finance-access.js'
import { MCP_ATTACHMENT_MAX_BYTES } from './task-activity.js'
import { financeTicketEvidenceTool } from './finance-ticket-evidence.js'

/**
 * Finance clients and invoice drafts. Clients come from the person's CRM, so
 * these also need the Clients read permission the person lent separately, and
 * the CRM record is read again before an answer leaves.
 */

const id = z.string().uuid()
const clientFacts = (client: FinanceClientRecord) =>
  [client.reference, client.role, client.displayName, client.contactFields, client.redactedKeys]

const draftStillAdmitted = (session: FinanceToolSession, action: PolicyAction) =>
  session.beforeRelease(() => requireFinanceDraftAccess(session.context.prisma, session.actor, action))

const readDraftFile = async (session: FinanceToolSession, draftId: string, attachmentId: string) => {
  const { stream, attachment } = await session.finance.drafts().file(session.actor, draftId, attachmentId)
  // The file's own source decides who may read it, so it is asked again just before the bytes leave.
  session.beforeRelease(() => session.finance.drafts().fileMetadata(session.actor, draftId, attachmentId))
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk as Buffer)
      size += bytes.length
      if (size > MCP_ATTACHMENT_MAX_BYTES) return { code: 'FINANCE_FILE_TOO_LARGE',
        error: 'This file is larger than a program can receive. The person can open it in Finance.',
        page: await financePageUrl(session, 'draft', draftId) }
      chunks.push(bytes)
    }
  } finally { stream.destroy() }
  const bytes = Buffer.concat(chunks)
  const metadata = { filename: attachment.filename, mime: attachment.mime, byteLength: bytes.length }
  return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(attachment.mime)
    ? new McpImageResult(metadata, { type: 'image', data: bytes.toString('base64'), mimeType: attachment.mime })
    : { ...metadata, base64: bytes.toString('base64') }
}

export const financeRecordTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_client_capability_get', title: 'Read the Finance client source', effect: 'read',
    description: 'Check the team’s CRM binding for Finance clients: its authorityBindingId and the business and '
      + 'person record types. Create or change a client with the Clients CRM tools.',
    inputSchema: {},
    scopes: ['finance_read', 'clients_read'],
    run: session => readCurrentSource(session, () => session.finance.clients().capabilities(session.actor),
      value => value.state === 'ready' ? [value.state, value.binding, value.roles] : [value.state, value.code]),
  }),
  financeTool({
    name: 'nessie_finance_client_search', title: 'Search Finance clients', effect: 'read',
    description: 'Search the businesses or people Finance can bill, as you may see them in the CRM.',
    inputSchema: { search: FinanceClientSearchQuerySchema },
    scopes: ['finance_read', 'clients_read'],
    run: (session, input) => {
      const query = FinanceClientSearchQuerySchema.parse(input.search)
      return readCurrentSource(session, () => session.finance.clients().search(session.actor, query),
        value => [value.binding, value.records.map(clientFacts)])
    },
  }),
  financeTool({
    name: 'nessie_finance_client_get', title: 'Read a Finance client', effect: 'read',
    description: 'Resolve one exact client reference to its current permitted name and contact fields.',
    inputSchema: { reference: FinanceClientRefSchema },
    scopes: ['finance_read', 'clients_read'],
    run: (session, input) => {
      const reference = FinanceClientRefSchema.parse(input.reference)
      return readCurrentSource(session, () => session.finance.clients().resolve(session.actor, reference),
        value => [value.binding, clientFacts(value.client)])
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_list', title: 'List invoice drafts', effect: 'read',
    description: 'List the team’s saved invoice drafts, optionally for one client (authorityBindingId, '
      + 'nativeObjectId and nativeRecordId together), with preview totals and what still blocks issue.',
    inputSchema: { query: FinanceDraftInventoryQuerySchema.optional() },
    scopes: ['finance_read'],
    run: async (session, input) => {
      const query = FinanceDraftInventoryQuerySchema.parse(input.query ?? {})
      const inventory = await readCurrentSource(session,
        () => session.finance.drafts().list(session.actor, query),
        value => value.drafts.map(draft => [draft.id, draft.revision]))
      return { ...inventory, capabilities: await session.finance.drafts().capabilities(session.actor) }
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_get', title: 'Read an invoice draft', effect: 'read',
    description: 'Read one saved draft with its content, revision and preview. Or pass receiptKey to learn whether '
      + 'a save or delete you sent was committed.',
    inputSchema: { draftId: id.optional(), receiptKey: id.optional() },
    scopes: ['finance_read'],
    run: async (session, input) => {
      if (!input.draftId === !input.receiptKey)
        return { code: 'FINANCE_INVALID_REQUEST', error: 'Pass either draftId or receiptKey.' }
      draftStillAdmitted(session, 'view')
      if (input.receiptKey) return session.finance.drafts().receipt(session.actor, input.receiptKey as string)
      const draft = await readCurrentSource(session,
        () => session.finance.drafts().get(session.actor, input.draftId as string),
        value => [value.id, value.revision])
      return { draft, page: await financePageUrl(session, 'draft', draft.id) }
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_save', title: 'Save an invoice draft', effect: 'write',
    description: 'Create (expectedRevision 0, a new draftId) or replace an invoice draft. A draft is intent only: '
      + 'the person prepares, issues and sends it in Finance. Every value names its source: entered, CRM or a linked '
      + 'file. Use a new UUID `key` per save.',
    inputSchema: { draft: FinanceDraftWriteSchema },
    scopes: ['finance_write', 'clients_read'],
    run: async (session, input) => {
      const command = FinanceDraftWriteSchema.parse(input.draft)
      draftStillAdmitted(session, command.expectedRevision === 0 ? 'create' : 'edit')
      const saved = await session.finance.drafts().save(session.actor, command)
      return { ...saved, page: await financePageUrl(session, 'draft', command.draftId) }
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_delete', title: 'Delete an invoice draft', effect: 'delete',
    description: 'Delete a saved draft at its current revision. Its history stays. Use a new UUID `key`.',
    inputSchema: { draft: FinanceDraftDeleteSchema },
    scopes: ['finance_write'],
    run: (session, input) => {
      const command = FinanceDraftDeleteSchema.parse(input.draft)
      draftStillAdmitted(session, 'revoke')
      return session.finance.drafts().delete(session.actor, command)
    },
  }),
  financeTool({
    name: 'nessie_finance_draft_evidence_list', title: 'Find draft evidence files', effect: 'read',
    description: 'Find ticket, document or message files you may link to an invoice draft as evidence.',
    inputSchema: { query: FinanceDraftEvidenceQuerySchema },
    scopes: ['finance_read'],
    run: (session, input) => {
      const query = FinanceDraftEvidenceQuerySchema.parse(input.query)
      return readCurrentSource(session, () => session.finance.drafts().evidence(session.actor, query),
        value => value)
    },
  }),
  financeTicketEvidenceTool(),
  financeTool({
    name: 'nessie_finance_draft_file_get', title: 'Read a draft’s linked file', effect: 'read',
    description: 'Read a file linked to a saved draft, while you may still read it at its source.',
    inputSchema: { draftId: id, attachmentId: id },
    scopes: ['finance_read'],
    run: (session, input) =>
      readDraftFile(session, input.draftId as string, input.attachmentId as string),
  }),
]
