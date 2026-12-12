import { deepCrmToolArguments } from '@nessie/runtime'
import { CrmWatchFeedSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { CommsCrmAuthority, CommsCrmRecordWatch } from '@prisma/client'
import { z } from 'zod'
import { callDeepCrmTool, deepCrmCallTransport, readDeepCrmAnswer,
  type DeepCrmConnection, type DeepCrmToolCaller } from '../run/deepcrm-transport.js'

export type CrmWatchWithAuthority = CommsCrmRecordWatch & { authority: CommsCrmAuthority }
/** Every read delegates as this watch's current human, never a team's broad subscriber. */
const readWatchTool = async (connection: DeepCrmConnection, watch: CrmWatchWithAuthority,
  actor: AuthorizedActionContext, tool: string, input: Record<string, unknown>, call = callDeepCrmTool) => {
  const { externalOrgId, externalTeamId } = watch.authority
  const uoa = actor.actionContext.uoaIdentity
  if (!connection.identity || !externalOrgId || !externalTeamId || !uoa
    || typeof uoa.tokenVersion !== 'number' || uoa.organizationId !== externalOrgId || uoa.teamId !== externalTeamId)
    throw new Error('CRM_WATCH_IDENTITY_REQUIRED')
  const args = deepCrmToolArguments(input)
  const headers = await connection.identity.humanToolCallHeaders({
    identity: { ...uoa, tokenVersion: uoa.tokenVersion },
    team: { externalOrgId, externalTeamId }, audience: connection.mcpUrl,
    tool, args, requestId: `crm-watch:${watch.id}:${Date.now()}`,
  })
  const answer = readDeepCrmAnswer(await call({
    transport: deepCrmCallTransport({ identity: connection.identity, mcpUrl: connection.mcpUrl, headers }),
    toolName: tool, args, timeoutMs: 20_000,
  }))
  if (tool === 'crm_record_get' && answer.kind === 'error'
    && (answer.code === 'NOT_FOUND' || answer.code === 'ERASED')) return null
  if (answer.kind !== 'complete' || answer.structured === null
    || Buffer.byteLength(JSON.stringify(answer.structured)) > 1_048_576)
    throw new Error('CRM_WATCH_FEED_UNAVAILABLE')
  return answer.structured
}

export const readCrmWatchFeed = async (connection: DeepCrmConnection, watch: CrmWatchWithAuthority,
  actor: AuthorizedActionContext, cursor: string) => CrmWatchFeedSchema.parse(await readWatchTool(
  connection, watch, actor, 'crm_changes_since', { record_ids: [watch.recordId], cursor, limit: 200 },
))

/** Schema events intentionally carry no CRM values; resolve a current authorized label only when needed. */
export const readCrmWatchRecordLabel = async (connection: DeepCrmConnection, watch: CrmWatchWithAuthority,
  actor: AuthorizedActionContext, call?: DeepCrmToolCaller) => {
  const answer = await readWatchTool(connection, watch, actor, 'crm_record_get', { id: watch.recordId }, call)
  if (answer === null) return null
  const result = z.object({ record: z.object({ id: z.string().uuid(), display_name: z.string(),
    redirected_from: z.string().uuid().optional() }) }).parse(answer)
  if (result.record.id !== watch.recordId) {
    if (result.record.redirected_from === watch.recordId) return null
    throw new Error('CRM_WATCH_RECORD_MISMATCH')
  }
  return result.record.display_name || watch.recordId
}
