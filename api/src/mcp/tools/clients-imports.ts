import {
  COMMS_CUSTOMER_IMPORT_LIMITS,
  CommsCustomerImportChoiceSchema,
  CommsCustomerImportCreateSchema,
  CommsCustomerImportExecuteSchema,
  CommsCustomerImportMappingBodySchema,
  CommsCustomerImportPeopleSchema,
  CommsCustomerImportRetrySchema,
  CommsCustomerImportSelectionSchema,
  CommsImportSourceProviderSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { chooseCustomerImportPeople, prepareCustomerImport } from '../../services/comms/customer-import/auto-prepare.js'
import { executeCustomerImportPage } from '../../services/comms/customer-import/execution.js'
import { exportCustomerImportIssues } from '../../services/comms/customer-import/export.js'
import { listCustomerImportPeople } from '../../services/comms/customer-import/people.js'
import {
  cancelCustomerImport, confirmCustomerImport, createCustomerImport, mapCustomerImport, previewCustomerImport,
} from '../../services/comms/customer-import/preparation.js'
import { continueCustomerImportRead } from '../../services/comms/customer-import/remote-read.js'
import { listCustomerImportSources } from '../../services/comms/customer-import/sources.js'
import { readCustomerImport } from '../../services/comms/customer-import/view.js'
import {
  connectImportSource, readImportSourceAudiences, readImportSourceSession,
} from '../../services/comms/import-sources/connect.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, type McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const Import = { importId: z.string().uuid().describe('An id from nessie_clients_import_create.') }
const Sources = z.object({ query: z.string().trim().min(1).max(200).optional(), cursor: z.string().uuid().optional() })
const AfterOrdinal = z.number().int().min(0).default(0)
const Progress = z.object({ ...Import, afterOrdinal: AfterOrdinal,
  limit: z.number().int().min(1).max(200).default(200) })
const PeopleLimit = COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage
const People = z.object({ ...Import, afterOrdinal: AfterOrdinal,
  limit: z.number().int().min(1).max(PeopleLimit).default(PeopleLimit) })
const SignIn = z.object({
  sessionId: z.string().uuid().describe('The session id from nessie_clients_import_source_connect.'),
})
const { options: [upload, document, text, mailchimp, linkedin] } = CommsCustomerImportCreateSchema.shape.source
const Create = CommsCustomerImportCreateSchema.omit({ teamId: true })
  .extend({ source: z.discriminatedUnion('kind', [upload, document, text, mailchimp, linkedin]) })

type ImportRuntime = NonNullable<McpClientsRuntime['imports']>
type ImportCall = ImportRuntime & {
  actor: McpToolContext['actorContext']
  teamId: string
  publicOrigin?: McpToolContext['publicOrigin']
}
const importTool = (
  definition: Omit<McpToolDefinition, 'run'>,
  run: (context: ImportCall, input: Record<string, unknown>) => Promise<unknown>,
): McpToolDefinition => ({
  ...definition,
  run: async (context, input) => {
    requireScope(context.scopes, definition.effect === 'read' ? 'clients_read' : 'clients_write')
    const imports = context.clients?.imports
    if (!imports) return CLIENTS_UNAVAILABLE
    return clientsCall(async () => {
      const actor = context.actorContext
      const [teamId] = await visibleCommsTeamIds(context.prisma, actor)
      if (!teamId) return NOT_IN_CLIENTS
      return run({ ...imports, actor, teamId, publicOrigin: context.publicOrigin }, input)
    })
  },
})

export const clientsImportTools = (): McpToolDefinition[] => [
  importTool({
    name: 'nessie_clients_import_documents_list', title: 'Find spreadsheets for contact import', effect: 'read',
    inputSchema: Sources.shape,
    description: 'List readable Documents spreadsheets and their saved version ids for nessie_clients_import_create.',
  }, ({ service, actor }, input) => {
    const { query, cursor } = Sources.parse(input)
    return listCustomerImportSources(service.source, actor, query, cursor)
  }),
  importTool({
    name: 'nessie_clients_import_source_connect', title: 'Start contact source sign-in', effect: 'write',
    openWorld: true, inputSchema: { provider: CommsImportSourceProviderSchema },
    description: 'Return the Mailchimp or LinkedIn sign-in address for the person to open. '
      + 'Check the returned session id with nessie_clients_import_source_get after they sign in.',
  }, async ({ service, apps, actor, teamId, publicOrigin }, input) =>
    publicOrigin ? connectImportSource(service.prisma, apps, actor, teamId,
      CommsImportSourceProviderSchema.parse(input.provider), () => publicOrigin) : CLIENTS_UNAVAILABLE),
  importTool({
    name: 'nessie_clients_import_source_get', title: 'Read contact source sign-in status', effect: 'read',
    inputSchema: SignIn.shape,
    description: 'Read the status of a sign-in started by nessie_clients_import_source_connect.',
  }, ({ service, actor }, input) => readImportSourceSession(service.prisma, actor, SignIn.parse(input).sessionId)),
  importTool({
    name: 'nessie_clients_import_source_audiences_list', title: 'List Mailchimp audiences', effect: 'read',
    openWorld: true, inputSchema: SignIn.shape,
    description: 'List the audiences available from a completed Mailchimp sign-in for nessie_clients_import_create.',
  }, ({ service, secretResolver, actor, teamId }, input) => readImportSourceAudiences(
    { prisma: service.prisma, secretResolver }, actor, teamId, SignIn.parse(input).sessionId)),
  importTool({
    name: 'nessie_clients_import_create', title: 'Stage a contact import', effect: 'write', openWorld: true,
    inputSchema: Create.shape,
    description: 'Stage people from a base64 CSV or XLSX upload up to 8 MiB, pasted text, '
      + 'a saved Documents spreadsheet, a Mailchimp audience or LinkedIn. '
      + 'Confirm the selected team is the destination. Use nessie_clients_import_documents_list to find a spreadsheet, '
      + 'or nessie_clients_import_source_connect to start provider sign-in.',
  }, ({ service, actor, teamId }, input) => createCustomerImport(service, actor, { ...Create.parse(input), teamId })),
  importTool({
    name: 'nessie_clients_import_get', title: 'Read a contact import', effect: 'read',
    inputSchema: Progress.shape,
    description: 'Read the staged source, mapping, progress and paged row receipts for a contact import.',
  }, ({ service, actor }, input) => {
    const { importId, afterOrdinal, limit } = Progress.parse(input)
    return readCustomerImport(service, actor, importId, afterOrdinal, limit)
  }),
  importTool({
    name: 'nessie_clients_import_read_next', title: 'Continue reading the contact source', effect: 'write',
    openWorld: true, inputSchema: Import,
    description: 'Read the next page from Mailchimp or LinkedIn while nessie_clients_import_get shows the batch is reading.',
  }, ({ service, actor }, input) => continueCustomerImportRead(service, actor, input.importId as string)),
  importTool({
    name: 'nessie_clients_import_prepare', title: 'Prepare a contact import mapping', effect: 'write',
    openWorld: true, inputSchema: Import,
    description: 'Detect the worksheet and header row, suggest a mapping, and save and check it if complete. '
      + 'Use nessie_clients_import_map if columns still need a destination.',
  }, ({ service, actor }, input) => prepareCustomerImport(service, actor, input.importId as string)),
  importTool({
    name: 'nessie_clients_import_preview', title: 'Preview a contact import', effect: 'write', openWorld: true,
    inputSchema: { ...Import, selection: CommsCustomerImportSelectionSchema.optional() },
    description: 'Preview the selected worksheet and header row with suggested destinations. '
      + 'Omit selection to refresh the suggestion for the current worksheet and header row.',
  }, ({ service, actor }, { importId, selection }) => previewCustomerImport(service, actor, importId as string,
    CommsCustomerImportSelectionSchema.optional().parse(selection))),
  importTool({
    name: 'nessie_clients_import_map', title: 'Set contact import columns', effect: 'write', openWorld: true,
    inputSchema: { ...Import, ...CommsCustomerImportMappingBodySchema.shape },
    description: 'Set the destination for each zero-based source column returned by nessie_clients_import_preview.',
  }, ({ service, actor }, { importId, ...body }) => mapCustomerImport(service, actor, importId as string,
    CommsCustomerImportMappingBodySchema.parse(body).mappings)),
  importTool({
    name: 'nessie_clients_import_people_list', title: 'List people staged for import', effect: 'read',
    inputSchema: People.shape,
    description: 'List staged people, their source row numbers and any conflicts before choosing who to import.',
  }, async ({ service, actor }, input) => {
    const { importId, afterOrdinal, limit } = People.parse(input)
    return CommsCustomerImportPeopleSchema.parse(
      await listCustomerImportPeople(service, actor, importId, afterOrdinal, limit))
  }),
  importTool({
    name: 'nessie_clients_import_choose', title: 'Choose people and a contact list', effect: 'write',
    inputSchema: { ...Import, ...CommsCustomerImportChoiceSchema.shape },
    description: 'Choose source row numbers from nessie_clients_import_people_list, or null for every row. '
      + 'Use an id from nessie_clients_contactlists_list or nessie_clients_contactlist_create, or null for no list.',
  }, ({ service, actor }, { importId, ...body }) => chooseCustomerImportPeople(service, actor, importId as string,
    CommsCustomerImportChoiceSchema.parse(body))),
  importTool({
    name: 'nessie_clients_import_confirm', title: 'Confirm the reviewed contact import', effect: 'write',
    openWorld: true, inputSchema: Import,
    description: 'Confirm the reviewed column mapping and people after nessie_clients_import_choose. '
      + 'Pass the returned mapping hash to nessie_clients_import_execute_next_page.',
  }, ({ service, actor }, input) => confirmCustomerImport(service, actor, input.importId as string)),
  importTool({
    name: 'nessie_clients_import_execute_next_page', title: 'Run a page of contact import', effect: 'write',
    openWorld: true, inputSchema: { ...Import, ...CommsCustomerImportExecuteSchema.shape },
    description: 'Import the next page using the exact mapping hash returned by nessie_clients_import_confirm.',
  }, ({ service, actor }, { importId, ...body }) => executeCustomerImportPage(service, actor, importId as string,
    CommsCustomerImportExecuteSchema.parse(body).mappingHash)),
  importTool({
    name: 'nessie_clients_import_retry_row', title: 'Retry one contact import row', effect: 'write',
    openWorld: true, inputSchema: { ...Import, ...CommsCustomerImportRetrySchema.shape },
    description: 'Retry a row marked retryEligible in nessie_clients_import_get using its ordinal and the exact mapping hash.',
  }, ({ service, actor }, { importId, ...body }) => {
    const { mappingHash, ordinal } = CommsCustomerImportRetrySchema.parse(body)
    return executeCustomerImportPage(service, actor, importId as string, mappingHash, ordinal)
  }),
  importTool({
    name: 'nessie_clients_import_cancel', title: 'Cancel a contact import', effect: 'write',
    inputSchema: Import,
    description: 'Cancel the contact import. People already imported stay in the CRM.',
  }, ({ service, actor }, input) => cancelCustomerImport(service, actor, input.importId as string)),
  importTool({
    name: 'nessie_clients_import_issues_read', title: 'Read contact import issues', effect: 'read',
    inputSchema: Import,
    description: 'Read the CSV of contact import issues, with source row numbers, outcomes and reasons.',
  }, async ({ service, actor }, input) => ({
    csv: await exportCustomerImportIssues(service, actor, input.importId as string),
  })),
]
