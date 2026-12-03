import { z } from 'zod'
import { ClientsManagementOperationSchema, clientsOutreachActionWrites, CommsContactListsResponseSchema,
  decodeCrmRevisionFields,
  CrmCatalogSchema, CrmProfileProposalSchema, CrmProfileSetupResultSchema, CrmRecordDetailSchema,
  EditableMailboxConnectionSchema,
  MessageTemplateResponseSchema, OutreachBatchSchema, OutreachSettingsSchema,
  type ClientsManagementOperation, type CommsContactAgentRequest, type OutreachAudienceDefinition,
} from '@nessie/schemas'
import { loadCrmWriteTarget } from './crm-write-target.js'
import type { CrmWriteDisclosureCall } from './crm-write-disclosure.js'

type Management = ClientsManagementOperation['management']
type Execute = (request: CommsContactAgentRequest) => Promise<unknown>
export const exactClientsWriteTool = (tool: string) => ['clients_crm_record_write', 'clients_crm_schema_write',
  'clients_template_manage', 'clients_outreach_manage', 'clients_crm_profile_write',
  'clients_email_account_manage'].includes(tool)

/** One canonical argument representation for exact admission, permit consumption and API dispatch. */
export const canonicalClientsManagement = (tool: string, input: Record<string, unknown>): Management => {
  const { management } = ClientsManagementOperationSchema.parse({ operation: 'client_management',
    management: { tool, input } })
  if (management.tool === 'clients_crm_record_write')
    management.input.record = decodeCrmRevisionFields(management.input.record)
  else if (management.tool === 'clients_crm_schema_write') {
    const value = management.input
    if ('field' in value) value.field = decodeCrmRevisionFields(value.field)
    else if ('archive' in value) value.archive = decodeCrmRevisionFields(value.archive)
    else value.definition = decodeCrmRevisionFields(value.definition)
  } else if (management.tool === 'clients_crm_profile_write') {
    const value = management.input
    if ('installation' in value) value.installation = decodeCrmRevisionFields(value.installation)
    else if ('mapping' in value) value.mapping = decodeCrmRevisionFields(value.mapping)
  } else if (management.tool === 'clients_crm_watch' && management.input.action === 'save')
    management.input.watch = decodeCrmRevisionFields(management.input.watch)
  return management
}

export const canonicalClientsWrite = (call: CrmWriteDisclosureCall): Management | null => {
  if (!exactClientsWriteTool(call.toolName)) return null
  const management = canonicalClientsManagement(call.toolName, call.args)
  if ((management.tool === 'clients_template_manage' || management.tool === 'clients_outreach_manage')
    && !clientsOutreachActionWrites(management.input.action)) return null
  if (management.tool === 'clients_email_account_manage' && management.input.action !== 'account_update') return null
  return management
}

const channelList = z.object({ channels: z.array(z.object({ id: z.string().uuid(), label: z.string(),
  address: z.string(), provider: z.string(), status: z.string() })) })
const templateEvidence = (current: ReturnType<typeof MessageTemplateResponseSchema.parse>['template']) => ({
  id: current.id, name: current.name, purpose: current.purpose, mergeFields: current.mergeFields,
  defaultLanguage: current.defaultLanguage, archivedAt: current.archivedAt,
  variants: current.variants.map(({ id, channel, language, subject, body, revision }) =>
    ({ id, channel, language, subject, body, revision })),
})

/** Identity and contract evidence only: delivery counts and provider telemetry are not target revisions. */
export const loadClientsWriteTarget = async (call: CrmWriteDisclosureCall, execute: Execute) => {
  const management = canonicalClientsWrite(call)
  if (!management) throw new Error('This is not a supported Clients write.')
  const read = (value: Management) => execute({ agentId: call.agentId, runId: call.runId,
    actorContext: { ...call.actorContext, actionContext: { ...call.actorContext.actionContext,
      toolId: value.tool } }, action: { operation: 'client_management', management: value } })
  const template = async (id: string) => MessageTemplateResponseSchema.parse(await read({
    tool: 'clients_template_manage', input: { action: 'template_get', templateId: id } })).template
  const endpoint = async (id?: string) => {
    const channels = channelList.parse(await read({ tool: 'clients_outreach_manage',
      input: { action: 'channels_list' } })).channels
      .filter(row => id ? row.id === id : row.provider === 'whatsapp' && row.status === 'active')
    if (channels.length !== 1) throw new Error('The selected channel is missing or ambiguous.')
    const found = channels[0]!
    return { id: found.id, label: found.label, address: found.address, provider: found.provider }
  }
  const audience = async (definition: OutreachAudienceDefinition) => {
    if (definition.kind === 'addresses') return definition
    if (definition.kind === 'list') {
      const found = CommsContactListsResponseSchema.parse(await read({ tool: 'clients_outreach_manage',
        input: { action: 'contact_lists' } })).lists.find(list => list.id === definition.listId)
      if (!found) throw new Error('The audience list is no longer visible.')
      return { id: found.id, name: found.name, consentRequired: found.consentRequired }
    }
    const records = []
    for (const ref of definition.refs) {
      const detail = CrmRecordDetailSchema.parse(await read({ tool: 'clients_crm_read',
        input: { action: 'get', record: { kind: 'contacts', recordId: ref.providerRecordId } } }))
      if (detail.schema.authorityId !== ref.authorityId || detail.record.id !== ref.providerRecordId)
        throw new Error('The audience record authority changed.')
      records.push({ authorityId: ref.authorityId, objectId: detail.schema.objectId,
        id: detail.record.id, displayName: detail.record.displayName, version: detail.record.version })
    }
    return { records }
  }
  if (management.tool === 'clients_crm_record_write' || management.tool === 'clients_crm_schema_write') {
    const target = await loadCrmWriteTarget(call, execute)
    return { authorityId: target.schema.authorityId, ...target }
  }
  if (management.tool === 'clients_template_manage') {
    const input = management.input
    if (input.action === 'template_create') return { authorityId: null, teamId: call.teamId,
      resource: 'message_template', name: input.template.name }
    if (!('templateId' in input)) throw new Error('A template write requires an exact template.')
    const current = await template(input.templateId)
    const header = { id: current.id, name: current.name, purpose: current.purpose,
      mergeFields: current.mergeFields, defaultLanguage: current.defaultLanguage, archivedAt: current.archivedAt }
    const variants = input.action === 'variant_save'
      ? current.variants.filter(row => row.channel === input.variant.channel && row.language === input.variant.language)
      : input.action === 'variant_translate'
        ? current.variants.filter(row => row.channel === input.translation.channel
          && (row.language === current.defaultLanguage || row.language === input.translation.language))
        : input.action === 'whatsapp_submit' ? current.variants.filter(row => row.id === input.variantId) : []
    if (input.action === 'whatsapp_submit' && variants.length !== 1) throw new Error('The wording changed.')
    return { authorityId: null, template: header,
      variants: variants.map(({ id, channel, language, subject, body, revision }) =>
        ({ id, channel, language, subject, body, revision })),
      ...(input.action === 'whatsapp_submit'
        ? { endpoint: await endpoint(input.submission.endpointId) } : {}) }
  }
  if (management.tool === 'clients_outreach_manage') {
    const input = management.input
    if (input.action === 'outbox_set_sender') {
      const senders = z.object({ senders: z.array(z.object({ id: z.string(), address: z.string() })) })
        .parse(await read({ tool: management.tool, input: { action: 'outbox_senders' } }))
      const sender = senders.senders.find(row => row.id === input.senderEndpointId)
      if (!sender) throw new Error('The selected private mailbox is unavailable.')
      const current = z.object({ drafts: z.array(z.object({ itemId: z.string(), revision: z.number(),
        subject: z.string().nullable(), recipient: z.string(), from: z.string() })) }).parse(await read({
        tool: management.tool, input: { action: 'outbox_drafts', ids: input.drafts.map(draft => draft.itemId) } }))
      const revisions = new Map(current.drafts.map(row => [row.itemId, row.revision]))
      if (input.drafts.some(row => revisions.get(row.itemId) !== row.expectedRevision))
        throw new Error('A draft changed. Read the waiting drafts again.')
      return { authorityId: null, teamId: call.teamId, sender, drafts: current.drafts }
    }
    if (input.action === 'settings_update') return { authorityId: null, teamId: call.teamId,
      settings: OutreachSettingsSchema.parse(await read({ tool: management.tool, input: { action: 'settings_get' } })) }
    if (input.action === 'batch_create') return { authorityId: null, teamId: call.teamId,
      endpoint: await endpoint(input.batch.endpointId), audience: await audience(input.batch.audience),
      ...(input.batch.templateId ? { template: templateEvidence(await template(input.batch.templateId)) } : {}) }
    if (!('batchId' in input)) throw new Error('An outreach write requires an exact batch.')
    const current = OutreachBatchSchema.parse(await read({ tool: management.tool,
      input: { action: 'batch_get', batchId: input.batchId } }))
    if (input.action === 'batch_cancel') return { authorityId: null,
      batch: { id: current.id, name: current.name, revision: current.revision, endpoint: current.endpoint } }
    if (input.action === 'batch_update' && input.patch.expectedRevision !== current.revision)
      throw new Error('The batch revision changed.')
    return { authorityId: null, batch: { id: current.id, name: current.name, revision: current.revision,
      endpoint: current.endpoint, templateId: current.templateId, purpose: current.purpose,
      subject: current.subject, body: current.body, sourceLanguage: current.sourceLanguage,
      translate: current.translate, fields: current.fields, scheduledFor: current.scheduledFor },
      audience: input.action === 'batch_update' && !input.patch.audience ? current.audience
        : await audience(input.action === 'batch_update' ? input.patch.audience! : current.audience),
      ...(input.action === 'batch_update' && input.patch.templateId
        ? { template: templateEvidence(await template(input.patch.templateId)) } : {}) }
  }
  if (management.tool === 'clients_crm_profile_write') {
    const input = management.input
    const catalog = CrmCatalogSchema.parse(await read({ tool: 'clients_crm_profile_read',
      input: { action: 'catalog' } }))
    const status = input.action === 'advance' ? CrmProfileSetupResultSchema.parse(await read({
      tool: 'clients_crm_profile_read', input: { action: 'status' } })) : null
    if (input.action === 'advance' && (status?.setupId !== input.advance.setupId
      || status.state !== 'running' && status.state !== 'complete'))
      throw new Error('The setup needs a human decision or reconciliation before this step.')
    const mapping = input.action === 'mapping' ? input.mapping.mapping
      : input.action === 'install' ? input.installation.mapping : catalog.mapping ?? undefined
    const proposal = CrmProfileProposalSchema.parse(await read({ tool: 'clients_crm_profile_read',
      input: { action: 'review', ...(mapping ? { review: { mapping } } : {}) } }))
    if (input.action !== 'advance') {
      const versions = input.action === 'install' ? input.installation : input.mapping
      if (versions.authorityVersion !== catalog.authorityVersion || versions.schemaVersion !== catalog.schemaVersion
        || input.action === 'install' && input.installation.proposalHash !== proposal.proposalHash)
        throw new Error('The reviewed profile changed.')
    }
    return { authorityId: catalog.authorityId, teamId: catalog.teamId, provider: catalog.provider,
      authorityVersion: catalog.authorityVersion, schemaVersion: catalog.schemaVersion,
      objects: catalog.objects, relations: catalog.relations, proposal,
      ...(status ? { setupId: status.setupId, step: status.step } : {}) }
  }
  if (management.tool === 'clients_email_account_manage') {
    const input = management.input
    if (input.action !== 'account_update') throw new Error('An email account write requires an exact account.')
    // What the account is now, so the request is judged against a named mailbox and not an id.
    const current = EditableMailboxConnectionSchema.parse(await read({ tool: management.tool,
      input: { action: 'account_get', mailboxConnectionId: input.mailboxConnectionId } }))
    return { authorityId: null, account: { id: current.id, address: current.address, label: current.label,
      scope: current.scope, username: current.username, imapHost: current.imapHost, imapPort: current.imapPort,
      imapSecurity: current.imapSecurity, smtpHost: current.smtpHost, smtpPort: current.smtpPort,
      smtpSecurity: current.smtpSecurity } }
  }
  throw new Error('This Clients operation has no exact write target.')
}
