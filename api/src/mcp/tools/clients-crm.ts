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
const List = z.object({ kind: CrmRecordKindSchema, objectId: objectId.optional(),
  role: ClientProfileRoleSchema.optional(), query: z.string().trim().min(1).max(200).optional(),
  recordState: CrmRecordStateSchema.default('active'),
  cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).default(25) }).strict()
const taskId = z.string().uuid().describe('The taskId nessie_clients_crm_records_bulk_upsert returned.')
const Relations = z.object({ relationId: z.string().min(1).max(200), direction: z.enum(['from', 'to']),
  history: z.boolean().optional(), cursor: z.string().max(2048).optional(),
  limit: z.number().int().min(1).max(100).default(25) }).strict()

/** Dynamic object/field values follow the live schema; no café-specific or duplicate CRM model. */
export const clientsCrmTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_crm_catalog_get', title: 'Read the CRM model', effect: 'read', inputSchema: {},
    description: 'Read this selected team’s native CRM objects, fields, relations and authority/schema revisions. '
      + 'Start here, then read an object schema before writing. CRM values remain in DeepCRM.',
    run: context => withCrm(context, 'clients_read', (crm, scope) =>
      crm.authority.catalog(context.actorContext, scope).then(presentCrmCatalog)),
  },
  {
    name: 'nessie_clients_crm_schema_get', title: 'Read a CRM object schema', effect: 'read',
    inputSchema: Scope.shape,
    description: 'Read editable fields, typed value constraints, redaction and current revisions for a CRM object. '
      + 'Use kind objects with objectId for custom objects; contacts and businesses use the team’s standard mapping.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.records.schema(context.actorContext, { ...scope, ...Scope.parse(input) }).then(presentCrmObject)),
  },
  {
    name: 'nessie_clients_crm_revisions_get', title: 'Read CRM write revisions', effect: 'read',
    inputSchema: Scope.shape,
    description: 'Read only the authorityVersion and schemaVersion a write to this CRM object needs, without its '
      + 'fields. Use it before each write after the first schema read: every write moves authorityVersion on.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.records.revisions(context.actorContext, { ...scope, ...Scope.parse(input) }).then(presentCrmRevisions)),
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
  ...(['delete', 'restore'] as const).map((operation): McpToolDefinition => ({
    name: `nessie_clients_crm_record_${operation}`,
    title: operation === 'delete' ? 'Soft-delete a CRM record' : 'Restore a deleted CRM record',
    effect: operation === 'delete' ? 'delete' : 'write', openWorld: true,
    inputSchema: { ...Record.shape, record: CrmRecordLifecycleSchema },
    description: (operation === 'delete'
      ? 'Soft-delete an active CRM record. Read it with nessie_clients_crm_record_get.'
      : 'Restore a deleted CRM record. Read it with nessie_clients_crm_record_get and includeDeleted:true.')
      + ' Pass its current revisions and explicit confirmed:true. '
      + 'A person answers a sealed confirmation with nessie_clients_crm_record_confirm or an available native '
      + 'approval with nessie_clients_crm_decision_answer.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => {
      const { recordId: id, ...object } = Record.parse({
        kind: input.kind, objectId: input.objectId, recordId: input.recordId,
      })
      return crm.records.write(context.actorContext, { ...scope, ...object }, {
        ...decodeCrmRevisionFields(CrmRecordLifecycleSchema.parse(input.record)), operation, recordId: id,
      })
    }),
  })),
  {
    name: 'nessie_clients_crm_record_create', title: 'Create a CRM record', effect: 'write',
    inputSchema: { ...Scope.shape, record: Create },
    description: 'Create a record using fields and authority/schema revisions from the live object schema. '
      + 'Structured opening hours, JSON and custom fields retain their schema types. Nothing is sent to customers. '
      + 'Reuse its UUID idempotencyKey and exact original body after a lost response; do not issue a second key. '
      + 'A granting human may use record_confirm for its sealed confirmation; native approval uses decision_answer.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, { ...decodeCrmRevisionFields(Create.parse(input.record)), operation: 'create' })),
  },
  {
    name: 'nessie_clients_crm_records_bulk_upsert', title: 'Create or update many CRM records', effect: 'write',
    inputSchema: { ...Scope.shape, upsert: CrmBulkUpsertSchema },
    description: 'Queue 1–10,000 rows of one CRM object as a single write, matched on a unique field: a row whose '
      + 'matchField value already exists updates that record, any other row creates one. Uses one authority/schema '
      + 'revision for all rows. Linked-record fields are refused; link them with relation_write. Each row is '
      + 'checked against the live schema first, then the CRM applies its own policy per row. Returns a task; read '
      + 'its progress and per-row result with nessie_clients_crm_records_bulk_status_get. Reuse the '
      + 'idempotencyKey with the identical body after a lost response. Nothing is sent to customers.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.bulkUpsert(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, decodeCrmRevisionFields(CrmBulkUpsertSchema.parse(input.upsert)))),
  },
  {
    name: 'nessie_clients_crm_records_bulk_status_get', title: 'Read a CRM bulk upsert', effect: 'read',
    inputSchema: { ...Scope.shape, taskId },
    description: 'Read a bulk upsert started with nessie_clients_crm_records_bulk_upsert: working, completed, failed '
      + 'or cancelled, with its suggested poll interval. Once completed, also returns how many records were created '
      + 'and updated and which rows failed, by row index.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.records.bulkTask(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, taskId.parse(input.taskId))),
  },
  {
    name: 'nessie_clients_crm_record_confirm', title: 'Confirm an exact CRM change', effect: 'write',
    inputSchema: { ...Scope.shape, confirmation: CrmContinuationSchema },
    description: 'Explicitly confirm only the sealed pending product-record change as its granting human. '
      + 'The canonical service rechecks actor/subject, selected scope, native target/schema and current rights. '
      + 'It cannot change frozen arguments, answer another person’s decision or accept an arbitrary native tool.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => crm.records.confirm(
      context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind, objectId: input.objectId }) },
      CrmContinuationSchema.parse(input.confirmation).continuation)),
  },
  {
    name: 'nessie_clients_crm_record_update', title: 'Update a CRM record', effect: 'write',
    inputSchema: { ...Record.shape, record: CrmRecordWriteSchema },
    description: 'Change only the named CRM values using the authority/schema and record versions last read. '
      + 'Native schema, redaction, identity and conflict checks are the same as the record editor’s. '
      + 'A granting human may use record_confirm for its sealed confirmation; native approval uses decision_answer.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, { ...decodeCrmRevisionFields(CrmRecordWriteSchema.parse(input.record)),
        operation: 'update',
        recordId: recordId.parse(input.recordId) })),
  },
  ...(['define', 'edit'] as const).map((operation): McpToolDefinition => ({
    name: operation === 'define' ? 'nessie_clients_crm_field_define' : 'nessie_clients_crm_field_update',
    title: operation === 'define' ? 'Define a CRM field' : 'Edit a CRM field', effect: 'write',
    inputSchema: { ...Scope.shape, field: CrmFieldWriteSchema },
    description: operation === 'define'
      ? 'Define a new native typed field on a CRM object with current authority/schema revisions: its key, label, '
        + 'type and, for a choice field, its choices. Requires the same CRM manager authority as Fields. A field '
        + 'with that key already exists is refused, so change an existing field with '
        + 'nessie_clients_crm_field_update. After a lost Hours-definition response, read fresh schema and repeat '
        + 'the exact reviewed definition with fresh revisions to reconcile product presentation; existing raw '
        + 'JSON alone is not completion. Native confirmations and approvals retain their human decision checks.'
      : 'Change an existing custom CRM field with current authority/schema revisions: its label, description, '
        + 'choices or the records a link field may point to. The field’s type and whether it holds several '
        + 'values cannot change. Requires the same CRM manager authority as Fields; to add a field, use '
        + 'nessie_clients_crm_field_define. Native confirmations and approvals retain their human decision checks.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, {
        ...decodeCrmRevisionFields(CrmFieldWriteSchema.parse(input.field)), operation })),
  })),
  {
    name: 'nessie_clients_crm_field_archive', title: 'Archive a CRM field', effect: 'write',
    inputSchema: { ...Scope.shape, fieldKey: z.string().min(1).max(200), archive: CrmFieldArchiveSchema },
    description: 'Archive an archivable CRM field with explicit confirmed:true and current revisions. '
      + 'The canonical field rules still protect standard and required fields.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.records.write(context.actorContext, { ...scope, ...Scope.parse({ kind: input.kind,
        objectId: input.objectId }) }, { ...decodeCrmRevisionFields(CrmFieldArchiveSchema.parse(input.archive)),
        operation: 'archive',
        fieldKey: z.string().min(1).max(200).parse(input.fieldKey) })),
  },
  {
    name: 'nessie_clients_crm_object_define', title: 'Define a CRM object', effect: 'write',
    inputSchema: { definition: CrmObjectDefineWriteSchema },
    description: 'Define a custom CRM object with the same manager authority and schema revision checks as Fields. '
      + 'Use object_confirm for its sealed human confirmation, or decision_answer for native approval.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.objects.define(context.actorContext, scope,
        decodeCrmRevisionFields(CrmObjectDefineWriteSchema.parse(input.definition)))),
  },
  {
    name: 'nessie_clients_crm_object_confirm', title: 'Confirm a CRM object definition', effect: 'write',
    inputSchema: { confirmation: CrmContinuationSchema },
    description: 'Explicitly confirm the granting human’s exact sealed object definition. '
      + 'Canonical admin, subject/team, authority/schema and expiry checks remain; no definition can be substituted.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => crm.objects.confirm(
      context.actorContext, scope, CrmContinuationSchema.parse(input.confirmation).continuation)),
  },
  {
    name: 'nessie_clients_crm_relations_list', title: 'Read CRM relationships', effect: 'read',
    inputSchema: { ...Anchor.shape, query: Relations },
    description: 'Read permitted links from one CRM record by a live catalogue relation and direction, '
      + 'with cursor pagination.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.relations.list(context.actorContext, scope, objectId.parse(input.objectId), recordId.parse(input.recordId),
        Relations.parse(input.query))),
  },
  {
    name: 'nessie_clients_crm_relation_write', title: 'Change a CRM relationship', effect: 'write',
    inputSchema: { ...Anchor.shape, relation: CrmRelationWriteSchema },
    description: 'Link, unlink or replace a relationship using the catalogue schema and revision checks. '
      + 'Use relation_confirm for its sealed human confirmation; read pending for an interrupted change.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.relations.write(context.actorContext, scope, objectId.parse(input.objectId), recordId.parse(input.recordId),
        decodeCrmRevisionFields(CrmRelationWriteSchema.parse(input.relation)))),
  },
  {
    name: 'nessie_clients_crm_relation_confirm', title: 'Confirm a CRM relationship change', effect: 'write',
    inputSchema: { ...Anchor.shape, confirmation: CrmContinuationSchema },
    description: 'Explicitly confirm only the granting human’s sealed relationship change at this exact record. '
      + 'Canonical subject/team, target, current native relationship policy, revisions and expiry remain required.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => crm.relations.confirm(
      context.actorContext, scope, objectId.parse(input.objectId), recordId.parse(input.recordId),
      CrmContinuationSchema.parse(input.confirmation).continuation)),
  },
  {
    name: 'nessie_clients_crm_relation_pending_get', title: 'Read pending CRM relationship work', effect: 'read',
    inputSchema: Anchor.shape,
    description: 'Read the canonical pending relationship state without cancelling, confirming or replaying it.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.relations.pending(context.actorContext, scope, objectId.parse(input.objectId),
        recordId.parse(input.recordId))),
  },
  ...(['timeline', 'context'] as const).map((kind): McpToolDefinition => ({
    name: `nessie_clients_crm_${kind}_get`,
    title: kind === 'timeline' ? 'Read a CRM timeline' : 'Read CRM relationship context',
    effect: 'read', inputSchema: { ...Anchor.shape, query: CrmJournalQuerySchema.optional() },
    description: kind === 'timeline'
      ? 'Read one CRM record’s notes and interactions, such as calls, meetings, emails and messages, a page at a '
        + 'time, each with its kind and time. Text the person may not read is marked redacted, not shown. Add a '
        + 'note or interaction with nessie_clients_crm_journal_add; to see which records this one is linked to, '
        + 'use nessie_clients_crm_context_get.'
      : 'Read which records one CRM record is linked to, in either direction, each with its relationship and '
        + 'display name, a page at a time. Current links only. Change them with nessie_clients_crm_relation_write; '
        + 'to page through one relation’s links, use nessie_clients_crm_relations_list.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.journal.read(context.actorContext, { ...scope, ...Anchor.parse({ objectId: input.objectId,
        recordId: input.recordId }) }, kind, CrmJournalQuerySchema.parse(input.query ?? {}))),
  })),
  {
    name: 'nessie_clients_crm_journal_add', title: 'Add a CRM note or interaction', effect: 'write',
    inputSchema: { ...Anchor.shape, entry: CrmJournalWriteSchema },
    description: 'Record a native note or interaction with its idempotency key and current revisions. '
      + 'Logging an email does not send mail. Use journal_confirm for its sealed human confirmation, '
      + 'or decision_answer for native approval.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) =>
      crm.journal.write(context.actorContext, { ...scope, ...Anchor.parse({ objectId: input.objectId,
        recordId: input.recordId }) }, decodeCrmRevisionFields(CrmJournalWriteSchema.parse(input.entry)))),
  },
  {
    name: 'nessie_clients_crm_journal_confirm', title: 'Confirm a CRM journal entry', effect: 'write',
    inputSchema: { ...Anchor.shape, confirmation: CrmContinuationSchema },
    description: 'Explicitly confirm the granting human’s sealed note/interaction for this exact record. '
      + 'Canonical subject/team, current record visibility, authority/schema and expiry checks remain.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => crm.journal.confirm(
      context.actorContext, { ...scope, ...Anchor.parse({ objectId: input.objectId, recordId: input.recordId }) },
      CrmContinuationSchema.parse(input.confirmation).continuation)),
  },
]
