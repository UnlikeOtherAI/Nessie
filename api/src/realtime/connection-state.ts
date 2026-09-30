import { requireAdmittedTeamScope, type AdmittedTeamScope } from '@nessie/db'
import { currentTeamAuthority, withoutTeamAuthority, withTeamAuthority, type TeamAdmission,
  type RealtimeNotificationPayload, type RealtimeReplayEvent, type WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

export type SseResponseSink = {
  once: (event: 'drain', listener: () => void) => unknown
  write: (chunk: string) => boolean
  end?: () => unknown
  writableEnded?: boolean
}
export type ConnectionTeamBinding = {
  readonly teamScope: AdmittedTeamScope
  readonly teamAuthority: TeamAdmission
  retired: boolean
  deliveryChain: Promise<void>
  queuedReferences: number
}
export type ThreadSseConnection = ConnectionTeamBinding & {
  kind: 'thread'; lastSequence: number; pending: Extract<RealtimeNotificationPayload, { kind: 'sse' }>[]
  response: SseResponseSink; hydrating: boolean; saturated: boolean; threadId: string
  viewer: { organizationId: string; userId: string } | null; channelId: string | null
}
export type AddThreadSseConnectionInput = { kind: 'thread'; organizationId: string; threadId: string; userId: string }
export type UserSseConnection = ConnectionTeamBinding & {
  kind: 'user'; channelIds: Set<string>; hydrating: boolean; lastEventId: bigint; organizationId: string
  pending: RealtimeReplayEvent[]; response: SseResponseSink; scopes: WsScope[]; userId: string
}
export type AddUserSseConnectionInput = {
  kind: 'user'; channelIds: string[]; organizationId: string; scopes: WsScope[]; userId: string
}
export type SseConnection = ThreadSseConnection | UserSseConnection
export type WsConnection = ConnectionTeamBinding & {
  close: (code: number, reason: string) => void; organizationId: string; scopes: WsScope[]
  send: (message: WsEventMessage) => void; userId: string
}

export const captureConnectionTeam = (identity?: { organizationId: string; userId: string }): ConnectionTeamBinding => {
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (!authority || authority.scope !== scope) throw new Error('The subscription needs its original verified authority.')
  if (scope.principalKind !== 'user' || (identity && (identity.organizationId !== scope.organizationId
    || identity.userId !== scope.principalId))) throw new Error('The subscription needs its admitted human authority.')
  return { teamScope: scope, teamAuthority: authority,
    retired: false, deliveryChain: Promise.resolve(), queuedReferences: 0 }
}
export const connectionMatchesCurrentScope = (connection: ConnectionTeamBinding): boolean => {
  if (connection.retired) return false
  const scope = requireAdmittedTeamScope()
  return scope.organizationId === connection.teamScope.organizationId
    && scope.teamId === connection.teamScope.teamId && scope.principalId === connection.teamScope.principalId
    && scope.subjectVersion === connection.teamScope.subjectVersion
    && scope.authorityRef === connection.teamScope.authorityRef
    && scope.authorityFence === connection.teamScope.authorityFence
    && scope.authorityKind === connection.teamScope.authorityKind
    && scope.principalKind === connection.teamScope.principalKind
    && scope.externalOrganizationId === connection.teamScope.externalOrganizationId
    && scope.externalTeamId === connection.teamScope.externalTeamId
}
/** Retired generations never flush pending content after a network or authority wait. */
export const runInConnectionTeam = async <T>(connection: ConnectionTeamBinding, body: () => Promise<T>): Promise<T> => {
  if (connection.retired) return Promise.reject(new Error('The subscription was retired.'))
  const inherited = currentTeamAuthority()
  if (inherited && inherited !== connection.teamAuthority) throw new Error('A different subscription authority is active.')
  const renewed = await withoutTeamAuthority(() => connection.teamAuthority.refresh())
  return withoutTeamAuthority(() => withTeamAuthority(renewed, async () => {
    if (!connectionMatchesCurrentScope(connection)) throw new Error('The subscription authority changed.')
    return body()
  }))
}
export const formatSseEvent = (event: Extract<RealtimeNotificationPayload, { kind: 'sse' }>): string =>
  `${event.ephemeral ? '' : `id: ${event.sequence}\n`}event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`
export const formatUserSseEvent = (event: RealtimeReplayEvent): string =>
  `id: ${event.id.toString()}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event.payload)}\n\n`
export const formatLiveUserSseEvent = (event: WsEventMessage): string =>
  `event: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`
export const REALTIME_GAP_EVENT = 'realtime.gap'
export const formatRealtimeGapEvent = (): string =>
  `event: ${REALTIME_GAP_EVENT}\ndata: {"reason":"replay_truncated"}\n\n`
/** Overflow forces the existing bootstrap path; it never silently advances a cursor. */
export const retireRealtimeConnection = (connection: ConnectionTeamBinding, reason = 'scope_changed'): void => {
  if (connection.retired) return
  connection.retired = true
  if ('pending' in connection) connection.pending = []
  if ('close' in connection && typeof connection.close === 'function') connection.close(1008, reason)
  if ('response' in connection) {
    const response = connection.response as SseResponseSink
    if (reason === 'replay_gap') response.write(formatRealtimeGapEvent())
    response.end?.()
  }
}
export const writeThreadSseEvent = (
  connection: ThreadSseConnection, event: Extract<RealtimeNotificationPayload, { kind: 'sse' }>,
): void => {
  if (!connectionMatchesCurrentScope(connection) || (event.ephemeral && connection.saturated)) return
  if (!connection.response.write(formatSseEvent(event)) && !connection.saturated) {
    connection.saturated = true
    connection.response.once('drain', () => { if (!connection.retired) connection.saturated = false })
  }
}
export const endSseConnectionForShutdown = (response: SseResponseSink): void => {
  try {
    if (response.writableEnded) return
    response.write('retry: 2000\nevent: shutdown\ndata: {}\n\n')
    response.end?.()
  } catch { /* A disconnected peer has nothing to drain. */ }
}
