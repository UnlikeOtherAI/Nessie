import { isAgentCoreDocumentPage } from '@nessie/knowledge'
import { newsletterDesignerView } from '@nessie/schemas'
import { readNewsletterCampaign } from '@nessie/team-admin'
import { z } from 'zod'
import { CHATGPT_MCP_SCOPES } from '../services/mcp-agent/resource.js'
import { chatgptDevToolNames, chatgptDevTools } from './chatgpt-dev.js'

import { requireScope } from './scopes.js'
import type { McpToolDefinition } from './tool-context.js'
import type { nessieMcpToolSections } from './tool-sections.js'
import { openMcpDocument } from './tools/document-access.js'
import { withNewsletter } from './tools/clients-newsletter-runtime.js'

// The public contract pins both directions. New fields in a service or another client's
// tool must not silently become arguments or appear in ChatGPT results.
type Fields = { [key: string]: true | Fields }
const fields = (names: string, nested: Fields = {}): Fields => ({
  ...Object.fromEntries(names.split(' ').filter(Boolean).map(key => [key, true as const])), ...nested,
})
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const project = (value: unknown, selection: true | Fields): unknown => {
  if (Array.isArray(value)) return value.map(item => project(item, selection))
  if (value === null || value === undefined) return value
  if (value instanceof Date) return value.toISOString()
  if (selection === true) return object(value) ? undefined : value
  if (!object(value)) return undefined
  return Object.fromEntries(Object.entries(selection).filter(([key]) => Object.hasOwn(value, key))
    .map(([key, child]) => [key, project(value[key], child)]))
}

const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const externalRead = { ...read, openWorldHint: true }
const add = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const edit = { ...add, destructiveHint: true }
const externalEdit = { ...edit, openWorldHint: true }
const externalAdd = { ...add, openWorldHint: true }

const tool = (description: string, annotations: typeof read, inputs: string, result: Fields) =>
  ({ description, annotations, inputs, result })
const named = fields('id name')
const meta = fields('nextCursor hasMore total')
const reference = fields('provider teamId recordId objectId')
const task = fields('id key projectId boardId columnId title detail status priority dueDate position parentTaskId assigneeUserId')
const board = fields('id name projectId', { columns: fields('id name position category') })
const file = fields('id kind filename mime sizeBytes inline')
const comment = fields('id taskId body createdAt updatedAt', { author: fields('userId displayName') })
const page = fields('id title summary spaceId parentPageId childPageIds kind status revision')
const draft = fields('id name subject previewText contentRevision status')
const leaf = fields('type text')
const card = { ...leaf, blocks: leaf }
const columns = { ...card, left: card, right: card, middle: card, middleRight: card }
const draftBlocks = { ...columns, blocks: columns }
const list = fields('id name count consentRequired')
const crmRecord = fields('id displayName version objectId')
const customer = fields('label displayName', { key: reference })
const contact = fields('id label lifecycle kind status', {
  key: reference, record: customer, recordLink: fields('status', { key: reference, record: customer }),
})
const policy = fields('languages preferredLanguage handling revision')
const followup = fields('clientLabel', { task })
const itemSummary = fields('id status channel revision preparedAt', { recipient: fields('name'), message: fields('subject') })
const item = { ...itemSummary, message: fields('body subject') }
const channel = fields('id label provider status repliesEnabled lastSyncedAt')

const catalogue = {
  nessie_project_list: tool('Find accessible projects by name.', read, 'query', { projects: fields('id name abbreviation description visibility') }),
  nessie_board_list: tool('List boards in a project.', read, 'projectId', { boards: board }),
  nessie_board_get: tool('Read a board, its columns and its tickets.', read, 'projectId boardId',
    fields('truncated', { board, tasks: task })),
  nessie_task_get: tool('Read a ticket and its files.', read, 'taskId', fields('commentCount', { task, attachments: file })),
  nessie_task_create: tool('Create a ticket in a project.', add, 'projectId boardId title detail dueDate priority', { task }),
  nessie_task_update: tool('Edit ticket details. Changes on writable mirrored tickets also reach the connected board.',
    externalEdit, 'taskId title detail dueDate priority', { task }),
  nessie_task_move: tool('Move a ticket to a board column. Writable mirrored tickets also update their connected board.',
    externalEdit, 'taskId columnId position', { task }),
  nessie_task_comment_list: tool('Read a page of ticket comments.', read, 'taskId cursor limit', fields('nextCursor', { comments: comment })),
  nessie_task_comment_add: tool('Add a ticket comment. Local comments cannot answer a question or wake the agent. '
    + 'Writable mirrored tickets can also post it to the connected board.',
    externalEdit, 'taskId body', fields('propagated', { comment })),
  nessie_task_attachment_list: tool('List the files on a ticket.', read, 'taskId', { attachments: file }),
  nessie_task_attachment_get: tool('Read a ticket file. Stored images and text up to 4 MiB include their contents.',
    read, 'taskId attachmentId', fields('contentBase64', { attachment: file })),
  nessie_task_attachment_add: tool('Attach file bytes to a ticket as base64.', add,
    'taskId contentBase64 filename mime', { attachment: file }),
  nessie_space_list: tool('List accessible document spaces.', read, 'projectId includePersonal', { spaces: named }),
  nessie_doc_list: tool('List folders and documents in a space.', read, 'spaceId', { pages: page }),
  nessie_doc_get: tool('Read a document and its current revision.', read, 'pageId',
    { page: { ...page, latestVersion: fields('body summary') } }),
  nessie_doc_create: tool('Create a document draft in a space or My Docs.', add, 'title summary body spaceId', { page }),
  nessie_doc_update: tool('Save edits to a document draft at the revision you read.', edit,
    'pageId title body summary expectedRevision', { page }),
  nessie_sheet_describe: tool('List sheets, their dimensions and used ranges.', read, 'pageId',
    fields('pageId title headSeq', { sheets: fields('index name usedRange rows columns hidden') })),
  nessie_sheet_read_range: tool('Read displayed cell values from one A1 range, up to 10,000 cells.', read,
    'pageId sheet range', fields('range rows sheet')),
  nessie_sheet_write_range: tool('Write up to 50 rows of 20 literal values starting at one cell. Null clears a cell.',
    edit, 'pageId sheet range rows requestId', fields('range sheet written')),
  nessie_clients_conversation_list: tool('Find inbox conversations with their channel and latest message preview. '
    + 'Use assignee "me" for your own queue.', externalRead,
    'cursor search state contactId endpointId assignee', fields('nextCursor', {
      conversations: fields('id topic state customer contactId assignedTo provider latestMessageAt unreadCount',
        { latestMessage: fields('kind preview') }),
    })),
  nessie_clients_conversation_get: tool('Read messages and internal notes in one customer conversation.', externalRead,
    'conversationId cursor', fields('olderMessagesCursor', {
      conversation: fields('id topic state revision sendFenceRevision', { streams: fields('id streamId customer latestCustomerMessageId') }),
      messages: fields('id body text author kind occurredAt streamId'),
    })),
  nessie_clients_note_add: tool('Add a team-only note to a customer conversation.', add, 'conversationId body', fields('id')),
  nessie_clients_conversation_update: tool('Change the topic or state of a customer conversation.', edit,
    'conversationId expectedRevision topic state', fields('revision')),
  nessie_clients_outbox_list: tool('List draft messages awaiting review in the Outbox.', read, 'cursor',
    fields('nextCursor truncated', { items: itemSummary })),
  nessie_clients_outbox_item_get: tool('Read an Outbox message for review.', read, 'itemId', item),
  nessie_clients_outbox_followup_prepare: tool('Prepare one reply draft to an existing inbound message for review in Nessie.',
    add, 'conversationId streamId inReplyToMessageId expectedRevision expectedSendFenceRevision message idempotencyKey', fields('id')),
  nessie_clients_outbox_skip: tool('Move a draft from review to skipped.', edit, 'itemId expectedRevision', item),
  nessie_clients_outbox_restore: tool('Return a skipped or waiting draft to review.', edit, 'itemId expectedRevision', item),
  nessie_clients_contact_list: tool('Find customers by name or list membership.', externalRead,
    'cursor listId q sort', { rows: contact, contacts: contact, meta }),
  nessie_clients_contact_get: tool('Read one customer’s contact details.', externalRead, 'contactId',
    fields('status survivorId', { contact: { ...contact, ...fields('email phone') } })),
  nessie_clients_contactlists_list: tool('List customer contact lists.', externalRead, '', { lists: list }),
  nessie_clients_contactlist_get: tool('Read one contact list and its member count.', externalRead, 'listId', list),
  nessie_clients_contactlist_create: tool('Create an empty contact list.', add, 'name', list),
  nessie_clients_contactlist_rename: tool('Rename a contact list.', externalEdit, 'listId name', list),
  nessie_clients_contactlist_members_add: tool('Add selected CRM records to one contact list.', externalAdd,
    'listId recordIds', fields('changed', { list })),
  nessie_clients_contactlist_members_remove: tool('Remove selected CRM records from one contact list.', externalEdit,
    'listId recordIds', fields('changed', { list })),
  nessie_clients_contact_language_policy_get: tool('Read the languages and reply preference for a customer.',
    read, 'contactId', policy),
  nessie_clients_contact_language_policy_set: tool('Update one customer’s language preferences at the current revision.',
    edit, 'contactId languages preferredLanguage handling revision', policy),
  nessie_clients_crm_record_list: tool('Find active contacts and businesses in the connected CRM.', externalRead,
    'kind query cursor limit', fields('nextCursor', { records: crmRecord })),
  nessie_clients_crm_record_get: tool('Read a contact or business record’s display name and version.', externalRead,
    'kind recordId', { record: crmRecord }),
  nessie_clients_task_search: tool('Find the CRM reference for a client follow-up.', externalRead,
    'query kind cursor', fields('nextCursor', { records: fields('label', { reference }) })),
  nessie_clients_task_list: tool('List client follow-ups by assignee and state.', externalRead,
    'assignee state cursor limit', { items: followup, meta }),
  nessie_clients_task_get: tool('Read one client follow-up.', externalRead, 'taskId', followup),
  nessie_clients_task_people: tool('List people eligible to own a follow-up.', externalRead, '', { people: fields('id displayName') }),
  nessie_clients_task_create: tool('Create an internal follow-up with a due date and optional reminder.', externalAdd,
    'task requestId', followup),
  nessie_newsletter_campaign_list: tool('List the 50 newest newsletter drafts.', read, '', { campaigns: draft }),
  nessie_newsletter_campaign_get: tool('Read a newsletter draft’s text, subject and content revision.', read,
    'campaignId', { ...draft, designer: { blocks: draftBlocks } }),
  nessie_newsletter_campaign_create: tool('Create a blank newsletter draft.', add, 'name', draft),
  nessie_newsletter_content_set: tool('Replace a newsletter draft’s body with text blocks at the version you read.',
    edit, 'campaignId baseRevision blocks', fields('contentRevision')),
  nessie_clients_channel_list: tool('List customer channels connected to the team.', read, '', { channels: channel }),
  nessie_clients_channel_get: tool('Read a connected customer channel’s name and status.', read, 'endpointId', channel),
  nessie_clients_channel_rename: tool('Rename an existing customer channel and its associated IMAP/SMTP mailbox label.',
    edit, 'endpointId label', channel),
  nessie_clients_sms_team_numbers: tool('List phone numbers already assigned to this team.', externalRead, '',
    { numbers: fields('id number name country smsCapable voiceCapable') }),
  nessie_clients_phone_call_list: tool('List recent calls, statuses and durations visible to you.', read, '', {
    calls: fields('id direction status createdAt answeredAt endedAt durationSeconds historyAvailable'),
  }),
  nessie_clients_phone_call_history_get: tool('Read one call’s status and available assistant transcript.', read, 'callId',
    fields('id status startedAt endedAt truncated transcriptKind', { entries: fields('role text receivedAt') })),
}

export const chatgptToolNames = ['nessie_team_list', ...Object.keys(catalogue), ...chatgptDevToolNames] as const

const cell = z.string().max(4_000).refine(value => !value.trimStart().startsWith('='), 'Use a literal cell value.')
const anchor = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/i
const crmKind = z.enum(['contacts', 'businesses'])
const tighterSchemas: Partial<Record<keyof typeof catalogue, z.ZodRawShape>> = {
  nessie_sheet_read_range: { range: z.string().regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$/i) },
  nessie_sheet_write_range: { range: z.string().regex(anchor), rows: z.array(z.array(
    z.union([cell, z.number().finite(), z.boolean(), z.null()])).min(1).max(20)).min(1).max(50) },
  nessie_doc_update: { expectedRevision: z.number().int().nonnegative() },
  nessie_task_attachment_add: { contentBase64: z.string().min(4).max(4 * Math.ceil(10 * 1024 * 1024 / 3)).base64() },
  nessie_clients_crm_record_get: { kind: crmKind },
  nessie_clients_crm_record_list: { kind: crmKind },
  nessie_clients_conversation_list: { assignee: z.literal('me').optional() },
  nessie_clients_outbox_item_get: { itemId: z.string().uuid() },
  nessie_clients_outbox_skip: { expectedRevision: z.number().int().positive() },
  nessie_clients_outbox_restore: { expectedRevision: z.number().int().positive() },
  nessie_clients_contactlist_create: { name: z.string().trim().min(1).max(120) },
  nessie_clients_contactlist_rename: { listId: z.string().uuid(), name: z.string().trim().min(1).max(120) },
  nessie_clients_contactlist_members_add: { recordIds: z.array(z.string().min(1).max(200)).min(1).max(20) },
  nessie_clients_contactlist_members_remove: { recordIds: z.array(z.string().min(1).max(200)).min(1).max(20) },
  nessie_clients_contact_language_policy_get: { contactId: z.string().uuid() },
  nessie_clients_contact_language_policy_set: {
    contactId: z.string().uuid(), revision: z.number().int().nonnegative(),
  },
  nessie_clients_channel_rename: { label: z.string().trim().min(1).max(120) },
  nessie_newsletter_content_set: { blocks: z.array(z.object({
    type: z.literal('Text'), text: z.string().min(1).max(4_000),
  }).strict()).min(1).max(50) },
}

type ConsolidatedAdapter = {
  target: string
  transform: (args: Record<string, unknown>) => Record<string, unknown>
}

const consolidatedAdapters: Partial<Record<keyof typeof catalogue, ConsolidatedAdapter>> = {
  nessie_clients_outbox_item_get: { target: 'nessie_clients_outbox_get', transform: args => args },
  nessie_clients_outbox_skip: { target: 'nessie_clients_outbox_transition', transform: args => ({ action: 'skip', ...args }) },
  nessie_clients_outbox_restore: { target: 'nessie_clients_outbox_transition', transform: args => ({ action: 'restore', ...args }) },
  nessie_clients_contactlist_create: { target: 'nessie_clients_contactlist_write', transform: args => ({ action: 'create', ...args }) },
  nessie_clients_contactlist_rename: { target: 'nessie_clients_contactlist_write', transform: args => ({ action: 'rename', ...args }) },
  nessie_clients_contactlist_members_add: { target: 'nessie_clients_contactlist_members_set', transform: args => ({ action: 'add', ...args }) },
  nessie_clients_contactlist_members_remove: { target: 'nessie_clients_contactlist_members_set', transform: args => ({ action: 'remove', ...args }) },
  nessie_clients_contact_language_policy_get: { target: 'nessie_clients_translation_get', transform: args => ({ scope: 'contact', ...args }) },
  nessie_clients_contact_language_policy_set: { target: 'nessie_clients_translation_set', transform: args => ({ scope: 'contact', ...args }) },
  nessie_clients_channel_rename: { target: 'nessie_clients_channel_update', transform: args => ({ action: 'rename', ...args }) },
}

const publicScopes = new Set(CHATGPT_MCP_SCOPES)

// The general campaign readers also load send reports and authorizations. A draft
// directory needs only names and versions. Reuse the campaign reader for its document.
const newsletterDraftReads: Partial<Record<keyof typeof catalogue, McpToolDefinition['run']>> = {
  nessie_newsletter_campaign_list: context => withNewsletter(context, 'clients_read', async scope => ({
    campaigns: await context.prisma.newsletterCampaign.findMany({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, status: 'draft' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
      select: { id: true, name: true, subject: true, previewText: true, contentRevision: true, status: true },
    }),
  })),
  nessie_newsletter_campaign_get: (context, input) => withNewsletter(context, 'clients_read', async scope => {
    const campaign = await readNewsletterCampaign(context.prisma, scope, String(input.campaignId))
    if (campaign.status !== 'draft') return { error: 'Draft not found.' }
    const { content, subject, previewText } = campaign
    return { ...campaign, designer: newsletterDesignerView({ document: content, subject, previewText }) }
  }),
}

export const chatgptTools = (sections: ReturnType<typeof nessieMcpToolSections>) => {
  const sources = new Map(sections.flatMap(section => section.tools.map(source =>
    [source.name, { source, access: section.access }] as const)))
  const workspaceTools = (Object.keys(catalogue) as (keyof typeof catalogue)[]).map(name => {
    const { description, annotations, inputs, result } = catalogue[name]
    const adapter = consolidatedAdapters[name]
    const entry = sources.get(adapter?.target ?? name)
    if (!entry) throw new Error(`Missing implementation of ${name}`)
    const { source, access } = entry
    const inputSchema = Object.fromEntries(inputs.split(' ').filter(Boolean).map(key => {
      const schema = tighterSchemas[name]?.[key] ?? source.inputSchema[key]
      if (!schema) throw new Error(`Missing ${name} argument ${key}`)
      return [key, schema.describe(key)]
    }))
    const definition: McpToolDefinition = {
      name, title: source.title, description, effect: source.effect, inputSchema,
      ...(source.requiredScope ? { requiredScope: source.requiredScope } : {}),
      async run(context, args) {
        const restricted = { ...context, scopes: context.scopes.filter(scope => publicScopes.has(scope)) }
        if (source.requiredScope) requireScope(restricted.scopes, source.requiredScope)
        if (name === 'nessie_doc_update') {
          const admitted = await openMcpDocument(restricted, String(args.pageId), 'write')
          if ('error' in admitted || admitted.page.kind !== 'document' || admitted.page.status !== 'draft'
            || await isAgentCoreDocumentPage(context.prisma, admitted.page.id)) {
            return { error: 'Choose an editable document draft.' }
          }
        }
        const rawInput = name === 'nessie_clients_conversation_list' && args.assignee === 'me'
          ? { ...args, assignee: restricted.actorContext.actor.actorId } : args
        const input = adapter ? adapter.transform(rawInput) : rawInput
        const payload = await (newsletterDraftReads[name] ?? source.run)(restricted, input)
        if (!object(payload)) throw new Error(`Unexpected result from ${name}`)
        if (payload.error !== undefined) {
          return { code: typeof payload.code === 'string' ? payload.code : 'REQUEST_REFUSED',
            error: 'The request could not be completed. Check access, the record and the current revision.' }
        }
        if (name === 'nessie_doc_get' && payload.agentInstructions) return { error: 'Document unavailable.' }
        return project(payload, result)
      },
    }
    return { access, definition, annotations }
  })
  return [...workspaceTools, ...chatgptDevTools]
}
