import {
  ClientProfileRoleSchema, CrmBulkUpsertSchema, CrmFieldArchiveSchema, CrmFieldWriteSchema, CrmJournalQuerySchema,
  CrmJournalWriteSchema, CrmObjectDefineWriteSchema, CrmRecordKindSchema, CrmRecordLifecycleSchema,
  CrmRecordStateSchema, CrmRecordWriteSchema,
  CrmRelationWriteSchema, CrmContinuationSchema,
  decodeCrmRevisionFields, presentCrmCatalog, presentCrmObject, presentCrmDirectory, presentCrmRecordDetail,
  presentCrmRevisions,
} from '@nessie/schemas'
import { z } from 'zod'

import { withCrm } from './clients-crm-access.js'
import type { McpToolDefinition } from '../tool-context.js'

const objectId = z.string().min(1).max(200).describe('An object id from nessie_clients_crm_catalog_get.')
const recordId = z.string().min(1).max(200).describe('A native CRM record id from the record list or create result.')
const Scope = z.object({ kind: CrmRecordKindSchema, objectId: objectId.optional() }).strict()
const Record = Scope.extend({ recordId })
const RecordRead = Record.extend({ includeDeleted: z.boolean().optional() })
const Create = CrmRecordWriteSchema.required({ idempotencyKey: true })
const Anchor = z.object({ objectId, recordId }).strict()
const List = z.object({
  kind: CrmRecordKindSchema, objectId: objectId.optional(),
  role: ClientProfileRoleSchema.optional(), query: z.string().trim().min(1).max(200).optional(),
  recordState: CrmRecordStateSchema.default('active'),
  cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).default(25),
}).strict()
const taskId = z.string().uuid().describe('The taskId nessie_clients_crm_records_bulk_upsert returned.')
const Relations = z.object({
  relationId: z.string().min(1).max(200), direction: z.enum(['from', 'to']),
  history: z.boolean().optional(), cursor: z.string().max(2048).optional(),
  limit: z.number().int().min(1).max(100).default(25),
}).strict()

const LifecycleAction = z.enum(['delete', 'restore'])
const FieldAction = z.enum(['define', 'update', 'archive'])
const ActivityView = z.enum(['timeline', 'context'])
const ConfirmTarget = z.enum(['record', 'object', 'relation', 'journal'])

export const clientsCrmTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_crm_catalog_get', title: 'Read the CRM model', effect: 'read', inputSchema: {},
    description: 'Read this selected team’s native CRM objects, fields, relations and authority/schema revisions. '
      + 'Start here, then read an object schema before writing. CRM values remain in DeepCRM.',
    run: context => withCrm(context, 'clients_read', (crm, scope) =>
      crm.authority.catalog(context.actorContext, scope).then(presentCrmCatalog)),
  },
  {
    name: 'nessie_clients_crm_schema_get', title: 'Read a CRM object schema or revisions', effect: 'read',
    inputSchema: {
      ...Scope.shape,
      revisionsOnly: z.boolean().optional().describe('Set true to fetch only authorityVersion and schemaVersion without field definitions.'),
    },
    description: 'Read editable fields, typed value constraints, redaction and current revisions for a CRM object '
      + '(or pass `revisionsOnly: true` before subsequent writes to fetch only authorityVersion and schemaVersion).',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) => {
      const target = { ...scope, ...Scope.parse({ kind: input.kind, objectId: input.objectId }) }
      return input.revisionsOnly === true
        ? crm.records.revisions(context.actorContext, target).then(presentCrmRevisions)
        : crm.records.schema(context.actorContext, target).then(presentCrmObject)
    }),
  },
  {
    name: 'nessie_clients_crm_record_list', title: 'Find CRM records', effect: 'read', inputSchema: List.shape,
    description: 'Search or page through records in this selected team’s CRM, including businesses and custom objects. '
      + 'Set recordState to deleted to list deleted records.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) => {
      const { kind, ...query } = List.parse(input)
      return crm.records.list(context.actorContext, kind, { ...query, teamId: scope.teamId }).then(presentCrmDirectory)
    }),
  },
  {
    name: 'nessie_clients_crm_record_get', title: 'Read a CRM record', effect: 'read', inputSchema: RecordRead.shape,
    description: 'Read a permitted CRM record and its live field schema, with version and redacted keys. '
      + 'Set includeDeleted to true to read a deleted record or check the outcome of a delete or restore.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) => {
      const { recordId: id, includeDeleted, ...object } = RecordRead.parse(input)
      return crm.records.get(context.actorContext, { ...scope, ...object }, id, { includeDeleted })
        .then(presentCrmRecordDetail)
    }),
  },
  {
    name: 'nessie_clients_crm_record_create', title: 'Create a CRM record', effect: 'write',
    inputSchema: { ...Scope.shape, record: Create },
    description: 'Create a record using fields and authority/schema revisions from the live object schema. '
      + 'Reuse its UUID idempotencyKey and exact original body after a lost response. '
      + 'Use nessie_clients_crm_confirm (target record) for a sealed confirmation, or decision_answer for native approval.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, { ...decodeCrmRevisionFields(Create.parse(input.record)), operation: 'create' })),
  },
  {
    name: 'nessie_clients_crm_record_update', title: 'Update a CRM record', effect: 'write',
    inputSchema: { ...Record.shape, record: CrmRecordWriteSchema },
    description: 'Change only the named CRM values using the authority/schema and record versions last read. '
      + 'Use nessie_clients_crm_confirm (target record) for a sealed confirmation, or decision_answer for native approval.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, { ...decodeCrmRevisionFields(CrmRecordWriteSchema.parse(input.record)),
        operation: 'update', recordId: recordId.parse(input.recordId) })),
  },
  {
    name: 'nessie_clients_crm_record_lifecycle', title: 'Soft-delete or restore a CRM record', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write', openWorld: true,
    inputSchema: { action: LifecycleAction, ...Record.shape, record: CrmRecordLifecycleSchema },
    description: 'Soft-delete (`action`: delete, delete runner) an active CRM record, or restore (`action`: restore, '
      + 'write runner) a deleted one with current revisions and `confirmed: true`.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => {
      const action = LifecycleAction.parse(input.action)
      const { recordId: id, ...object } = Record.parse({
        kind: input.kind, objectId: input.objectId, recordId: input.recordId,
      })
      return crm.records.write(context.actorContext, { ...scope, ...object }, {
        ...decodeCrmRevisionFields(CrmRecordLifecycleSchema.parse(input.record)), operation: action, recordId: id,
      })
    }),
  },
  {
    name: 'nessie_clients_crm_records_bulk_upsert', title: 'Create or update many CRM records', effect: 'write',
    inputSchema: { ...Scope.shape, upsert: CrmBulkUpsertSchema },
    description: 'Queue 1–10,000 rows of one CRM object as a single write, matched on a unique field. '
      + 'Read progress with nessie_clients_crm_records_bulk_status_get. Reuse idempotencyKey with identical body on retry.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.bulkUpsert(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, decodeCrmRevisionFields(CrmBulkUpsertSchema.parse(input.upsert)))),
  },
  {
    name: 'nessie_clients_crm_records_bulk_status_get', title: 'Read a CRM bulk upsert', effect: 'read',
    inputSchema: { ...Scope.shape, taskId },
    description: 'Read a bulk upsert started with nessie_clients_crm_records_bulk_upsert: working, completed, failed '
      + 'or cancelled, with its suggested poll interval and per-row results once completed.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.records.bulkTask(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, taskId.parse(input.taskId))),
  },
  {
    name: 'nessie_clients_crm_field_write', title: 'Define, update or archive a CRM field', effect: 'write',
    inputSchema: {
      action: FieldAction,
      ...Scope.shape,
      field: CrmFieldWriteSchema.optional(),
      fieldKey: z.string().min(1).max(200).optional(),
      archive: CrmFieldArchiveSchema.optional(),
    },
    description: 'Define (`action`: define with `field`), edit (`action`: update with `field`) or archive '
      + '(`action`: archive with `fieldKey` and `archive`) a custom CRM field with current authority/schema revisions.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => {
      const action = FieldAction.parse(input.action)
      const target = { ...scope, ...Scope.parse({ kind: input.kind, objectId: input.objectId }) }
      if (action === 'archive') {
        return crm.records.write(context.actorContext, target, {
          ...decodeCrmRevisionFields(CrmFieldArchiveSchema.parse(input.archive)),
          operation: 'archive',
          fieldKey: z.string().min(1).max(200).parse(input.fieldKey),
        })
      }
      return crm.records.write(context.actorContext, target, {
        ...decodeCrmRevisionFields(CrmFieldWriteSchema.parse(input.field)),
        operation: action === 'define' ? 'define' : 'edit',
      })
    }),
  },
  {
    name: 'nessie_clients_crm_object_define', title: 'Define a CRM object', effect: 'write',
    inputSchema: { definition: CrmObjectDefineWriteSchema },
    description: 'Define a custom CRM object with manager authority and schema revision checks. '
      + 'Use nessie_clients_crm_confirm (target object) for sealed confirmation, or decision_answer for native approval.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.objects.define(context.actorContext, scope,
        decodeCrmRevisionFields(CrmObjectDefineWriteSchema.parse(input.definition)))),
  },
  {
    name: 'nessie_clients_crm_relations_list', title: 'Read CRM relationships', effect: 'read',
    inputSchema: { ...Anchor.shape, query: Relations },
    description: 'Read permitted links from one CRM record by a live catalogue relation and direction, with cursor pagination.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.relations.list(context.actorContext, scope, objectId.parse(input.objectId), recordId.parse(input.recordId),
        Relations.parse(input.query))),
  },
  {
    name: 'nessie_clients_crm_relation_write', title: 'Change a CRM relationship', effect: 'write',
    inputSchema: { ...Anchor.shape, relation: CrmRelationWriteSchema },
    description: 'Link, unlink or replace a relationship using the catalogue schema and revision checks. '
      + 'Use nessie_clients_crm_confirm (target relation) for sealed confirmation; read pending for an interrupted change.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.relations.write(context.actorContext, scope, objectId.parse(input.objectId), recordId.parse(input.recordId),
        decodeCrmRevisionFields(CrmRelationWriteSchema.parse(input.relation)))),
  },
  {
    name: 'nessie_clients_crm_relation_pending_get', title: 'Read pending CRM relationship work', effect: 'read',
    inputSchema: Anchor.shape,
    description: 'Read the canonical pending relationship state without cancelling, confirming or replaying it.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.relations.pending(context.actorContext, scope, objectId.parse(input.objectId),
        recordId.parse(input.recordId))),
  },
  {
    name: 'nessie_clients_crm_activity_get', title: 'Read a CRM record’s timeline or relationship context', effect: 'read',
    inputSchema: { view: ActivityView, ...Anchor.shape, query: CrmJournalQuerySchema.optional() },
    description: 'Read one CRM record’s notes and interactions (`view`: timeline) or its linked records across '
      + 'relations (`view`: context), a page at a time.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.journal.read(context.actorContext, { ...scope, ...Anchor.parse({ objectId: input.objectId,
        recordId: input.recordId }) }, ActivityView.parse(input.view), CrmJournalQuerySchema.parse(input.query ?? {}))),
  },
  {
    name: 'nessie_clients_crm_journal_add', title: 'Add a CRM note or interaction', effect: 'write',
    inputSchema: { ...Anchor.shape, entry: CrmJournalWriteSchema },
    description: 'Record a native note or interaction with its idempotency key and current revisions. '
      + 'Logging an email does not send mail. Use nessie_clients_crm_confirm (target journal) for sealed confirmation.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.journal.write(context.actorContext, { ...scope, ...Anchor.parse({ objectId: input.objectId,
        recordId: input.recordId }) }, decodeCrmRevisionFields(CrmJournalWriteSchema.parse(input.entry)))),
  },
  {
    name: 'nessie_clients_crm_confirm', title: 'Confirm a sealed CRM change', effect: 'write',
    inputSchema: {
      target: ConfirmTarget,
      kind: CrmRecordKindSchema.optional().describe('Required for target record.'),
      objectId: objectId.optional().describe('Required for target relation or journal, and custom objects on record.'),
      recordId: recordId.optional().describe('Required for target relation or journal.'),
      confirmation: CrmContinuationSchema,
    },
    description: 'Explicitly confirm the granting human’s sealed pending CRM change (`target`: record, object, '
      + 'relation or journal) using the returned `confirmation`. Canonical actor, scope, revisions and expiry are rechecked.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => {
      const target = ConfirmTarget.parse(input.target)
      const continuation = CrmContinuationSchema.parse(input.confirmation).continuation
      if (target === 'object') {
        return crm.objects.confirm(context.actorContext, scope, continuation)
      }
      if (target === 'record') {
        return crm.records.confirm(context.actorContext,
          { ...scope, ...Scope.parse({ kind: input.kind, objectId: input.objectId }) }, continuation)
      }
      const anchor = Anchor.parse({ objectId: input.objectId, recordId: input.recordId })
      if (target === 'relation') {
        return crm.relations.confirm(context.actorContext, scope, anchor.objectId, anchor.recordId, continuation)
      }
      return crm.journal.confirm(context.actorContext, { ...scope, ...anchor }, continuation)
    }),
  },
]
