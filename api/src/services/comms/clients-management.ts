import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { listMailboxConnectionsForUser, listMessageTemplates, listOutreachBatches, loadOutreachBatch,
  MailboxConnectionError, outreachBatchView, readEditableMailboxConnection, readMessageTemplate,
  readOutreachSettings } from '@nessie/team-admin'
import { MessageTemplateListQuerySchema, OutreachBatchListQuerySchema, OutreachRecipientQuerySchema,
  type AuthorizedActionContext, type ClientsManagementOperation, type CommsContactAgentRequest,
} from '@nessie/schemas'
import { createCrmRecordWatchService } from './crm-records/watch.js'
import { createCrmProfileSetupService } from './crm-records/profile-setup.js'
import { createCrmRecordService } from './crm-records/service.js'
import { createCrmAuthorityAccess } from './crm-records/access.js'
import { createCrmObjectDefinitionService } from './crm-records/object-definition.js'
import { deepCrmConnectionFor } from './customer-provider-resolution.js'
import { prepareClientsManagementActor } from './clients-management-authority.js'
import { createOutreachServices } from './outreach/create-services.js'
import { cancelBatch, createBatch, listBatchRecipients, reviewBatch, updateBatch } from './outreach/batches.js'
import { createTemplate, translateTemplateVariant, updateSettings, updateTemplate,
  writeTemplateVariant } from './outreach/templates.js'
import { resolveWhatsAppTemplateRuntime } from './whatsapp-templates/aws-client.js'
import { submitWhatsAppVariant } from './whatsapp-templates/submit.js'
import { OutreachError } from '@nessie/team-admin'
import { CrmRecordError } from './crm-records/provider.js'
import { clientsRecordCreateArgumentsHash } from '@nessie/runtime'
import { privateOutboxManagement } from './private-outbox-management.js'
import { listClientsChannels } from './channels.js'
import { listContactLists } from './contact-lists/service.js'
import { resolveCommsConversationScope } from './conversation-query.js'
import { mailboxActingMember } from '../mailbox-acting-member.js'
import { editMailboxConnection } from '../mailbox-connection-edit.js'

/**
 * The rest of Clients, through the paired MCP server's own Clients tools
 * (`api/src/mcp/clients-workspace.ts`). An interface here, built by whoever
 * composes the operation, so this service never reaches into the MCP layer.
 */
export type ClientsWorkspace = {
  list: (section?: string) => unknown
  describe: (names: readonly string[]) => unknown
  run: (actor: AuthorizedActionContext, effect: 'read' | 'write' | 'delete', name: string,
    args: Record<string, unknown>) => Promise<unknown>
}

/** Bounded worker transport over the same application services as UI and public MCP. */
export const createClientsManagementOperation = (deps: Parameters<typeof createOutreachServices>[0],
  workspace?: ClientsWorkspace) => {
  const services = createOutreachServices(deps, { sms: null, logger: console })
  const whatsapp = resolveWhatsAppTemplateRuntime(process.env, console)
  const crm = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing), deepCrm: deepCrmConnectionFor(deps) }
  const watches = createCrmRecordWatchService(crm)
  const profiles = createCrmProfileSetupService(crm)
  const records = createCrmRecordService(crm)
  const access = createCrmAuthorityAccess(crm)
  const objects = createCrmObjectDefinitionService(crm)
  return async (request: CommsContactAgentRequest, action: ClientsManagementOperation): Promise<unknown> => {
    const { management } = action
    const actor = await prepareClientsManagementActor(deps, request, management.tool)
    const teamId = actor.tenant.teamId!
    const scope = { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      actorContext: actor }
    const crmScope = { provider: 'deepcrm' as const, teamId }
    if (management.tool === 'clients_crm_read') {
      const input = management.input
      if (input.action === 'catalog') return access.catalog(actor, crmScope)
      if (input.action === 'schema') return records.schema(actor, { ...crmScope, ...input.object })
      if (input.action === 'list') return records.list(actor, input.object.kind,
        { ...input.query, teamId, objectId: input.object.objectId, limit: input.query?.limit ?? 25 })
      return records.get(actor, { ...crmScope, ...input.record }, input.record.recordId)
    }
    if (management.tool === 'clients_crm_record_write') {
      const input = management.input
      const effect = input.action === 'create' && request.toolCallId
        ? await deps.prisma.runToolEffect.findUnique({ where: { runId_toolCallId: {
          runId: request.runId, toolCallId: request.toolCallId } },
        select: { id: true, toolName: true, state: true, argumentsHash: true } })
        : null
      if (input.action === 'create' && (effect?.state !== 'dispatched' || effect.toolName !== management.tool
        || !effect.argumentsHash || effect.argumentsHash !== clientsRecordCreateArgumentsHash(input)))
        throw new CrmRecordError(403, 'CRM_CREATE_DISPATCH_REQUIRED')
      return records.write(actor, { ...crmScope, ...input.object }, { ...input.record,
        operation: input.action, ...(input.action === 'update' ? { recordId: input.object.recordId } : {}) },
      effect ? { effectId: effect.id } : undefined)
    }
    if (management.tool === 'clients_crm_schema_write') {
      const input = management.input
      if (input.action === 'object_define') return objects.define(actor, crmScope, input.definition)
      if (input.action === 'field_archive') return records.write(actor, { ...crmScope, ...input.object },
        { ...input.archive, operation: 'archive', fieldKey: input.fieldKey })
      return records.write(actor, { ...crmScope, ...input.object }, { ...input.field,
        operation: input.action === 'field_define' ? 'define' : 'edit' })
    }
    if (management.tool === 'clients_crm_profile_read') {
      const input = management.input
      if (input.action === 'catalog') return profiles.catalog(actor, crmScope)
      if (input.action === 'status') return profiles.status(actor, crmScope)
      return profiles.review(actor, crmScope, input.review?.mapping)
    }
    if (management.tool === 'clients_crm_profile_write') {
      const input = management.input
      if (input.action === 'install') return profiles.install(actor, crmScope, input.installation)
      if (input.action === 'mapping') return profiles.mapping(actor, crmScope, input.mapping)
      return profiles.advance(actor, crmScope, input.advance)
    }
    if (management.tool === 'clients_workspace_read' || management.tool === 'clients_workspace_change') {
      if (!workspace) throw new CrmRecordError(503, 'CLIENTS_WORKSPACE_UNAVAILABLE')
      const input = management.input
      if (input.action === 'tools_list') return workspace.list(input.section)
      if (input.action === 'tools_describe') return workspace.describe(input.names)
      const effect = input.action === 'tool_read' ? 'read' : input.action === 'tool_write' ? 'write' : 'delete'
      return workspace.run(actor, effect, input.name, input.arguments ?? {})
    }
    if (management.tool === 'clients_email_account_manage') {
      const input = management.input
      const member = mailboxActingMember(actor)
      const organizationId = actor.tenant.organizationId
      // A person's own mailbox is an agent's only where that person allowed this agent to use it:
      // the grant that lets it work in the mailbox is the one that lets it see and edit its settings.
      const allowed = new Set((await deps.prisma.mailboxConnectionAgentAccess.findMany({
        select: { connectionId: true },
        where: { agentId: request.agentId, organizationId,
          connection: { ownerUserId: actor.actor.actorId, teamId: null } },
      })).map((grant) => grant.connectionId))
      if (input.action === 'account_list') {
        const connections = await listMailboxConnectionsForUser(deps.prisma, { actor: member, organizationId })
        return { accounts: connections.filter((connection) => connection.ownerUserId === null
          || allowed.has(connection.id)).map((connection) => ({ ...connection, agentIds: undefined })) }
      }
      const own = await deps.prisma.mailboxConnection.findFirst({
        select: { ownerUserId: true }, where: { id: input.mailboxConnectionId, organizationId },
      })
      if (own?.ownerUserId && !allowed.has(input.mailboxConnectionId)) {
        throw new MailboxConnectionError('connection_not_found', 'That mailbox connection is gone.')
      }
      if (input.action === 'account_get') {
        return readEditableMailboxConnection(deps.prisma,
          { actor: member, connectionId: input.mailboxConnectionId, organizationId })
      }
      const saved = await editMailboxConnection(deps, actor, member, input.mailboxConnectionId, input.changes)
      return { ...saved, agentIds: undefined }
    }
    if (management.tool === 'clients_crm_watch') {
      const input = management.input
      const anchor = { provider: 'deepcrm' as const, teamId, recordId: input.recordId }
      if (input.action === 'targets') return watches.targets(actor, anchor)
      if (input.action === 'read') return watches.get(actor, anchor)
      const { objectId, ...watch } = input.watch
      return watches.save(actor, { ...anchor, objectId }, watch)
    }
    const input = management.input
    switch (input.action) {
      case 'outbox_senders':
      case 'outbox_drafts':
      case 'outbox_set_sender': return privateOutboxManagement(deps.prisma, actor, request.agentId, input)
      case 'channels_list': return listClientsChannels(deps.prisma, actor)
      case 'contact_lists': {
        const selected = await resolveCommsConversationScope(deps.prisma, actor, teamId)
        if (!selected) throw new CrmRecordError(403, 'TEAM_NOT_CONNECTED')
        return { lists: await listContactLists(services.contacts, actor, selected) }
      }
      case 'batch_list': return listOutreachBatches(deps.prisma, scope,
        OutreachBatchListQuerySchema.parse(input.query ?? {}))
      case 'batch_get': return outreachBatchView(await loadOutreachBatch(deps.prisma, scope, input.batchId))
      case 'batch_create': return createBatch(services, actor, scope, input.batch)
      case 'batch_update': return updateBatch(services, actor, scope, input.batchId, input.patch)
      case 'batch_review': return reviewBatch(services, actor, scope, input.batchId, input.review ?? {})
      case 'batch_cancel': return cancelBatch(services, actor, scope, input.batchId)
      case 'recipients_list': return listBatchRecipients(deps.prisma, scope, input.batchId,
        OutreachRecipientQuerySchema.parse(input.query ?? {}))
      case 'settings_get': return readOutreachSettings(deps.prisma, scope)
      case 'settings_update': return updateSettings(services, actor, scope, input.patch)
      case 'template_list': return { templates: await listMessageTemplates(deps.prisma, scope,
        MessageTemplateListQuerySchema.parse(input.query ?? {})) }
      case 'template_get': return { template: await readMessageTemplate(deps.prisma, scope, input.templateId) }
      case 'template_create': return { template: await createTemplate(services, actor, scope, input.template) }
      case 'template_update': return { template: await updateTemplate(services, actor, scope,
        input.templateId, input.patch) }
      case 'variant_save': return { template: await writeTemplateVariant(services, actor, scope,
        input.templateId, input.variant) }
      case 'variant_translate': return { template: await translateTemplateVariant(services, actor, scope,
        input.templateId, input.translation) }
      case 'whatsapp_submit': {
        if (!whatsapp) throw new OutreachError('OUTREACH_WHATSAPP_UNAVAILABLE', 'WhatsApp is not set up')
        return { variant: await submitWhatsAppVariant(deps.prisma, whatsapp.client, scope, actor,
          { ...input.submission, templateId: input.templateId, variantId: input.variantId }) }
      }
    }
  }
}
