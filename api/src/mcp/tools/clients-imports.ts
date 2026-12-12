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

const ImportId = z.string().uuid().describe('An id from nessie_clients_import_create.')
const Sources = z.object({ query: z.string().trim().min(1).max(200).optional(), cursor: z.string().uuid().optional() })
const AfterOrdinal = z.number().int().min(0).default(0)
const PeopleLimit = COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage
const SessionId = z.string().uuid().describe('The session id from nessie_clients_import_source_connect.')
const { options: [upload, document, text, mailchimp, linkedin] } = CommsCustomerImportCreateSchema.shape.source
const Create = CommsCustomerImportCreateSchema.omit({ teamId: true })
  .extend({ source: z.discriminatedUnion('kind', [upload, document, text, mailchimp, linkedin]) })

const SourceReadKind = z.enum(['documents', 'session', 'audiences'])
const ImportReadView = z.enum(['summary', 'people', 'issues']).default('summary')
const ImportConfigureAction = z.enum(['prepare', 'preview', 'map', 'choose'])
const ImportRunAction = z.enum(['read_next', 'confirm', 'execute_next_page', 'retry_row', 'cancel'])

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
    name: 'nessie_clients_import_source_connect', title: 'Start contact source sign-in', effect: 'write',
    openWorld: true, inputSchema: { provider: CommsImportSourceProviderSchema },
    description: 'Return the Mailchimp or LinkedIn sign-in address for the person to open. '
      + 'Check the returned session id with nessie_clients_import_sources_get (kind session) after they sign in.',
  }, async ({ service, apps, actor, teamId, publicOrigin }, input) =>
    publicOrigin ? connectImportSource(service.prisma, apps, actor, teamId,
      CommsImportSourceProviderSchema.parse(input.provider), () => publicOrigin) : CLIENTS_UNAVAILABLE),
  importTool({
    name: 'nessie_clients_import_sources_get', title: 'Read contact import sources or sign-in status', effect: 'read',
    openWorld: true,
    inputSchema: {
      kind: SourceReadKind,
      query: Sources.shape.query,
      cursor: Sources.shape.cursor,
      sessionId: SessionId.optional(),
    },
    description: 'Inspect contact import sources: `kind: "documents"` lists readable Documents spreadsheets; '
      + '`kind: "session"` reads a Mailchimp/LinkedIn sign-in status by `sessionId`; '
      + '`kind: "audiences"` lists Mailchimp audiences for a completed `sessionId`.',
  }, ({ service, secretResolver, actor, teamId }, input) => {
    const kind = SourceReadKind.parse(input.kind)
    if (kind === 'documents') {
      const { query, cursor } = Sources.parse({ query: input.query, cursor: input.cursor })
      return listCustomerImportSources(service.source, actor, query, cursor)
    }
    const sessionId = SessionId.parse(input.sessionId)
    if (kind === 'session') {
      return readImportSourceSession(service.prisma, actor, sessionId)
    }
    return readImportSourceAudiences({ prisma: service.prisma, secretResolver }, actor, teamId, sessionId)
  }),
  importTool({
    name: 'nessie_clients_import_create', title: 'Stage a contact import', effect: 'write', openWorld: true,
    inputSchema: Create.shape,
    description: 'Stage people from a base64 CSV or XLSX upload up to 8 MiB, pasted text, '
      + 'a saved Documents spreadsheet, a Mailchimp audience or LinkedIn. Confirm the selected team is the destination.',
  }, ({ service, actor, teamId }, input) => createCustomerImport(service, actor, { ...Create.parse(input), teamId })),
  importTool({
    name: 'nessie_clients_import_get', title: 'Read a contact import, staged people or issues', effect: 'read',
    inputSchema: {
      importId: ImportId,
      view: ImportReadView.optional(),
      afterOrdinal: AfterOrdinal.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    description: 'Read a contact import: `view: "summary"` (default) reads source, mapping, progress and row receipts; '
      + '`view: "people"` lists staged people and conflicts before choosing; `view: "issues"` exports the issues CSV.',
  }, async ({ service, actor }, input) => {
    const importId = ImportId.parse(input.importId)
    const view = ImportReadView.parse(input.view)
    if (view === 'issues') {
      return { csv: await exportCustomerImportIssues(service, actor, importId) }
    }
    const afterOrdinal = AfterOrdinal.parse(input.afterOrdinal)
    if (view === 'people') {
      const limit = z.number().int().min(1).max(PeopleLimit).default(PeopleLimit).parse(input.limit)
      const page = await listCustomerImportPeople(service, actor, importId, afterOrdinal, limit)
      return CommsCustomerImportPeopleSchema.parse(page)
    }
    const limit = z.number().int().min(1).max(200).default(200).parse(input.limit)
    return readCustomerImport(service, actor, importId, afterOrdinal, limit)
  }),
  importTool({
    name: 'nessie_clients_import_configure', title: 'Prepare, preview, map or choose a contact import', effect: 'write',
    openWorld: true,
    inputSchema: {
      action: ImportConfigureAction,
      importId: ImportId,
      selection: CommsCustomerImportSelectionSchema.optional(),
      mappings: CommsCustomerImportMappingBodySchema.shape.mappings.optional(),
      includedOrdinals: CommsCustomerImportChoiceSchema.shape.includedOrdinals.optional(),
      listId: CommsCustomerImportChoiceSchema.shape.listId.optional(),
    },
    description: 'Configure a staged contact import (`action`: prepare to auto-detect/suggest mapping; preview with '
      + 'optional `selection`; map with `mappings`; choose with `includedOrdinals` and `listId`).',
  }, ({ service, actor }, input) => {
    const action = ImportConfigureAction.parse(input.action)
    const importId = ImportId.parse(input.importId)
    if (action === 'prepare') return prepareCustomerImport(service, actor, importId)
    if (action === 'preview') {
      const selection = CommsCustomerImportSelectionSchema.optional().parse(input.selection)
      return previewCustomerImport(service, actor, importId, selection)
    }
    if (action === 'map') {
      return mapCustomerImport(service, actor, importId,
        CommsCustomerImportMappingBodySchema.parse({ mappings: input.mappings }).mappings)
    }
    return chooseCustomerImportPeople(service, actor, importId, CommsCustomerImportChoiceSchema.parse({
      includedOrdinals: input.includedOrdinals,
      listId: input.listId,
    }))
  }),
  importTool({
    name: 'nessie_clients_import_run', title: 'Read source, confirm, execute, retry or cancel an import', effect: 'write',
    openWorld: true,
    inputSchema: {
      action: ImportRunAction,
      importId: ImportId,
      mappingHash: CommsCustomerImportExecuteSchema.shape.mappingHash.optional(),
      ordinal: CommsCustomerImportRetrySchema.shape.ordinal.optional(),
    },
    description: 'Run lifecycle steps on a contact import (`action`: read_next to continue reading Mailchimp/LinkedIn; '
      + 'confirm to lock the reviewed mapping and get `mappingHash`; execute_next_page with `mappingHash`; '
      + 'retry_row with `mappingHash` + `ordinal`; cancel to stop remaining rows).',
  }, ({ service, actor }, input) => {
    const action = ImportRunAction.parse(input.action)
    const importId = ImportId.parse(input.importId)
    if (action === 'read_next') return continueCustomerImportRead(service, actor, importId)
    if (action === 'confirm') return confirmCustomerImport(service, actor, importId)
    if (action === 'execute_next_page') {
      return executeCustomerImportPage(service, actor, importId,
        CommsCustomerImportExecuteSchema.parse({ mappingHash: input.mappingHash }).mappingHash)
    }
    if (action === 'retry_row') {
      const { mappingHash, ordinal } = CommsCustomerImportRetrySchema.parse({
        mappingHash: input.mappingHash, ordinal: input.ordinal,
      })
      return executeCustomerImportPage(service, actor, importId, mappingHash, ordinal)
    }
    return cancelCustomerImport(service, actor, importId)
  }),
]
