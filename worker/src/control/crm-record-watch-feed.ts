import { deepCrmToolArguments } from '@nessie/runtime'
import { CrmWatchFeedSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { CommsCrmAuthority, CommsCrmRecordWatch } from '@prisma/client'
import { callDeepCrmTool, deepCrmCallTransport, readDeepCrmAnswer,
  type DeepCrmConnection } from '../run/deepcrm-transport.js'

export type CrmWatchWithAuthority = CommsCrmRecordWatch & { authority: CommsCrmAuthority }
/** Every read delegates as this watch's current human, never a team's broad subscriber. */
export const readCrmWatchFeed = async (connection: DeepCrmConnection, watch: CrmWatchWithAuthority,
  actor: AuthorizedActionContext, cursor: string) => {
  const { externalOrgId, externalTeamId } = watch.authority
  const uoa = actor.actionContext.uoaIdentity
  if (!connection.identity || !externalOrgId || !externalTeamId || !uoa
    || typeof uoa.tokenVersion !== 'number' || uoa.organizationId !== externalOrgId || uoa.teamId !== externalTeamId)
    throw new Error('CRM_WATCH_IDENTITY_REQUIRED')
  const args = deepCrmToolArguments({ record_ids: [watch.recordId], cursor, limit: 200 })
  const headers = await connection.identity.humanToolCallHeaders({
    identity: { ...uoa, tokenVersion: uoa.tokenVersion },
    team: { externalOrgId, externalTeamId }, audience: connection.mcpUrl,
    tool: 'crm_changes_since', args, requestId: `crm-watch:${watch.id}:${Date.now()}`,
  })
  const answer = readDeepCrmAnswer(await callDeepCrmTool({
    transport: deepCrmCallTransport({ identity: connection.identity, mcpUrl: connection.mcpUrl, headers }),
    toolName: 'crm_changes_since', args, timeoutMs: 20_000,
  }))
  if (answer.kind !== 'complete' || Buffer.byteLength(JSON.stringify(answer.structured)) > 1_048_576)
    throw new Error('CRM_WATCH_FEED_UNAVAILABLE')
  return CrmWatchFeedSchema.parse(answer.structured)
}
