import { selectedTeamIdOf } from '@nessie/db'
import { htmlToPlainText, readableKnowledgePage } from '@nessie/knowledge'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { canReadAgentMailbox } from '@nessie/runtime'
import { CustomerProviderError } from '@nessie/team-admin'
import { CrmRecordDetailSchema, type AuthorizedActionContext, type ReferenceListDetail,
  type ReferenceListRow, type StoredReferenceList } from '@nessie/schemas'
import { createKnowledgeReader } from './knowledge-reader.js'
import type { RouteDeps } from '../routes/types.js'
import { createCrmRecordService } from './comms/crm-records/service.js'
import { CrmRecordError } from './comms/crm-records/provider.js'
import { deepCrmConnectionFor } from './comms/customer-provider-resolution.js'
import { checkPolicy } from './policy.js'

type Result = ReferenceListRow | ReferenceListDetail

// Re-read only the selected detail on open. A guessed id outside the tool's
// result has no source locator, even if this person can open that record elsewhere.
export const projectReferenceRows = async <T>(
  sources: readonly T[], item: string | undefined, key: (source: T) => string,
  read: (source: T) => Promise<Result | null>,
): Promise<Result[]> => {
  const ids = new Set<string>()
  const selected = sources.filter(source => {
    const id = key(source)
    if ((item !== undefined && id !== item) || ids.has(id)) return false
    ids.add(id)
    return true
  })
  const visible: Result[] = []
  for (let offset = 0; offset < selected.length; offset += 3) {
    const rows = await Promise.all(selected.slice(offset, offset + 3).map(read))
    for (const row of rows) if (row) visible.push(row)
  }
  return visible
}

export const readReferenceRows = async (deps: RouteDeps, actor: AuthorizedActionContext,
  sources: StoredReferenceList, item?: string): Promise<Result[]> => {
  const { organizationId } = actor.tenant
  const teamId = selectedTeamIdOf(actor.tenant)
  if (sources.kind === 'documents') {
    if (!(await checkPolicy(deps.prisma, actor, 'knowledge_page', 'read')).allowed) return []
    const access = createKnowledgeReader(deps)
    const viewer = await access.buildViewer(actor)
    return projectReferenceRows(sources.pageIds, item, id => id, async id => {
      const page = await access.provider.getPage(organizationId, id)
      if (!page || page.deletedAt) return null
      const decision = await access.resolvePageSpace(actor, page, viewer, 'read', true)
      if ('denied' in decision) return null
      const readable = await readableKnowledgePage(access.provider, page, access.buildDisclosureViewer(viewer),
        sources.publishedOnly)
      if (!readable) return null
      const row = { id, title: readable.title, spaceId: readable.spaceId }
      if (!item) return row
      const version = readable.publishedReadOnly ? readable.publishedVersion : readable.latestVersion
      return { ...row, kind: 'documents',
        text: htmlToPlainText(version?.body || readable.summary || '').slice(0, 4000) }
    })
  }
  if (sources.kind === 'email') {
    const viewer = { organizationId, teamId: actor.tenant.teamId ?? null, userId: actor.actor.actorId,
      mailboxId: sources.mailboxId, uoaIdentity: actor.actionContext.uoaIdentity }
    const allowed = () => canReadAgentMailbox(deps.prisma, viewer,
      { actorContext: actor, assuranceResolver: deps.uoaAssuranceResolver })
    if (!await allowed()) return []
    const ids = sources.messageIds.filter(id => item === undefined || id === item)
    const records = await deps.prisma.emailMessage.findMany({
      where: { id: { in: ids }, mailboxId: sources.mailboxId, deletedAt: null, folder: { in: ['inbox', 'sent'] } },
      select: { id: true, subject: true, conversationId: true, textBody: Boolean(item), snippet: Boolean(item) },
    })
    if (!await allowed()) return []
    const byId = new Map(records.map(row => [row.id, row]))
    return [...new Set(ids)].flatMap(id => {
      const message = byId.get(id)
      if (!message) return []
      const row = { id, title: message.subject, agentId: sources.agentId }
      return [item ? { ...row, kind: 'email' as const, conversationId: message.conversationId,
        text: (message.textBody || message.snippet || '').slice(0, 4000) } : row]
    })
  }
  const crm = createCrmRecordService({ prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing), deepCrm: deepCrmConnectionFor(deps) })
  return projectReferenceRows(sources.records, item, source => source.recordId, async source => {
    if (source.teamId !== teamId) return null
    const { authorityId, authorityVersion, recordId, ...scope } = source
    try {
      const { schema, record } = CrmRecordDetailSchema.parse(await crm.get(actor, scope, recordId))
      if (schema.kind !== scope.kind || schema.provider !== scope.provider || schema.teamId !== teamId
        || schema.authorityId !== authorityId || schema.authorityVersion !== authorityVersion
        || schema.objectId !== scope.objectId || record.id !== recordId
        || record.deletedAt) return null
      const row = { id: record.id, title: record.displayName }
      if (!item) return row
      const fields = schema.fields.filter(field => !record.redactedKeys.includes(field.key)
        && record.values[field.key] != null).map(field => ({ label: field.label, value: record.values[field.key] }))
      return { ...row, kind: 'crm', scope, fields }
    } catch (error) {
      if (error instanceof CrmRecordError && [403, 404].includes(error.status)) return null
      if (error instanceof CustomerProviderError && (error.code === 'UNAUTHORIZED' || error.upstreamStatus === 404)) return null
      throw error
    }
  })
}
