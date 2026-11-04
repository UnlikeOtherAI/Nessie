import { z } from 'zod'
import { openSecret, sealSecret } from '@nessie/runtime'
import type { AuthorizedActionContext, CrmJournalInput, CrmMutationResult } from '@nessie/schemas'
import { createCrmAuthorityAccess, type CrmProfileDeps } from './access.js'
import { CrmRecordError, type CrmProviderMutation } from './provider.js'

type Scope = { provider: 'deepcrm' | 'hubspot'; teamId: string; objectId: string; recordId: string }
const Pending = z.object({
  actorId: z.string(), subject: z.string(), organizationId: z.string(), teamId: z.string(),
  objectId: z.string(), recordId: z.string(), authorityId: z.string(), authorityVersion: z.string(),
  schemaVersion: z.string(), expires: z.number(), tool: z.enum(['crm_note_add', 'crm_activity_log']),
  args: z.record(z.unknown()), requestState: z.string(),
})
const PURPOSE = 'comms.crm.journal.confirmation'

export const createCrmJournalService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const ready = async (actor: AuthorizedActionContext, scope: Scope,
    authority: Awaited<ReturnType<typeof access.authorityFor>>, schemaVersion?: string) => {
    if (scope.provider !== 'deepcrm' || scope.teamId !== actor.tenant.teamId)
      throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
    const provider = await access.providerFor(actor, authority)
    if (!provider.journal) throw new CrmRecordError(409, 'CRM_UNAVAILABLE')
    const record = await provider.record(scope.objectId)
    const schema = await record.schema()
    if (schemaVersion !== undefined && schema.schemaVersion !== schemaVersion)
      throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
    // Re-read under the current human identity, including on confirmation.
    const anchor = await record.get(scope.recordId)
    if (anchor.id !== scope.recordId) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
    return { provider, journal: provider.journal, schema }
  }
  const finish = (actor: AuthorizedActionContext, scope: Scope,
    authority: Awaited<ReturnType<typeof access.authorityFor>>, schemaVersion: string,
    result: CrmProviderMutation): CrmMutationResult => {
    if (result.state !== 'confirmation') return result
    const pending = Pending.parse({ ...scope, actorId: actor.actor.actorId,
      subject: actor.actionContext.uoaIdentity?.subject ?? '', organizationId: actor.tenant.organizationId,
      authorityId: authority.id, authorityVersion: authority.updatedAt.toISOString(), schemaVersion,
      expires: Date.now() + 14 * 60_000, tool: result.tool, args: result.args, requestState: result.requestState })
    return { state: 'confirmation', message: result.message,
      continuation: sealSecret(deps.encryptionKeyRing, JSON.stringify(pending), PURPOSE) }
  }
  return {
    async read(actor: AuthorizedActionContext, scope: Scope, kind: 'timeline' | 'context',
      query: { cursor?: string; limit: number }) {
      const { journal } = await ready(actor, scope, await access.authorityFor(actor, scope))
      return kind === 'timeline' ? journal.timeline(scope.recordId, query) : journal.context(scope.recordId, query)
    },
    async write(actor: AuthorizedActionContext, scope: Scope,
      input: { authorityVersion: string; schemaVersion: string; entry: CrmJournalInput }) {
      return access.locked(actor, scope, input.authorityVersion, async authority => {
        const { journal, schema } = await ready(actor, scope, authority, input.schemaVersion)
        return finish(actor, scope, authority, schema.schemaVersion, await journal.log(scope.recordId, input.entry))
      })
    },
    async confirm(actor: AuthorizedActionContext, scope: Scope, continuation: string) {
      let pending: z.infer<typeof Pending>
      try { pending = Pending.parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, PURPOSE))) }
      catch { throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID') }
      if (pending.actorId !== actor.actor.actorId || pending.organizationId !== actor.tenant.organizationId
        || pending.subject !== (actor.actionContext.uoaIdentity?.subject ?? '')
        || pending.teamId !== scope.teamId || pending.objectId !== scope.objectId
        || pending.recordId !== scope.recordId || pending.expires <= Date.now())
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      return access.locked(actor, scope, pending.authorityVersion, async authority => {
        if (authority.id !== pending.authorityId) throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
        const { provider, schema } = await ready(actor, scope, authority, pending.schemaVersion)
        if (!provider.continue) throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
        return finish(actor, scope, authority, schema.schemaVersion,
          await provider.continue(pending.tool, pending.args, { requestState: pending.requestState,
            inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } } }))
      })
    },
  }
}
