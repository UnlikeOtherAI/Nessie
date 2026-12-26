import type { z } from 'zod'
import type { WsSnapshot } from '@nessie/schemas'
import { WsServerMessageSchema } from '@nessie/schemas'
import { getBaseUrl, type AgentRecord } from '../../lib/api-client'

export type RealtimeConnectionState = 'connected' | 'connecting' | 'disconnected'

export type AgentRealtimeRecord = {
  currentRunId?: AgentRecord['currentRunId']
  currentToolName?: string
  currentToolStartedAt?: string
  since?: string
  status: AgentRecord['status']
}

export type AgentActivityRealtimeState = {
  connectionState: RealtimeConnectionState
  records: Record<string, AgentRealtimeRecord>
}

export type WsServerMessage = z.infer<typeof WsServerMessageSchema>

export const WEBSOCKET_BEARER_SUBPROTOCOL = 'nessie.bearer'

/**
 * Formats the RFC 6455 `Sec-WebSocket-Protocol` offer used to authenticate
 * browser WebSockets without placing bearer tokens in URLs or proxy logs.
 */
export const websocketAuthProtocols = (token: string): [string, string] => [
  WEBSOCKET_BEARER_SUBPROTOCOL,
  token,
]

export const resolveWebSocketUrl = (): string => {
  const baseUrl = getBaseUrl()
  if (baseUrl) {
    const url = new URL(baseUrl)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.pathname = '/api/v1/messaging/activity'
    url.search = ''
    return url.toString()
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const url = new URL(`${protocol}//${window.location.host}/api/v1/messaging/activity`)
  return url.toString()
}

export const mergeAgentSnapshot = (
  agents: AgentRecord[] | undefined,
  snapshot: WsSnapshot,
): AgentRecord[] | undefined => {
  if (!agents?.length || !snapshot.agents.length) return agents
  const byId = new Map(snapshot.agents.map((row) => [row.agentId, row]))
  return agents.map((agent) => {
    const next = byId.get(agent.id)
    if (!next) return agent

    const lastActivityAt = next.currentToolStartedAt ?? next.since ?? agent.lastActivityAt
    if (agent.currentRunId === next.currentRunId && agent.currentToolName === next.currentToolName
      && agent.currentToolStartedAt === next.currentToolStartedAt && agent.lastActivityAt === lastActivityAt
      && agent.status === next.status) return agent
    return {
      ...agent,
      currentRunId: next.currentRunId,
      currentToolName: next.currentToolName,
      currentToolStartedAt: next.currentToolStartedAt,
      lastActivityAt,
      status: next.status,
    }
  })
}

export const snapshotToRecords = (snapshot: WsSnapshot): Record<string, AgentRealtimeRecord> =>
  Object.fromEntries(
    snapshot.agents.map((agent) => [
      agent.agentId,
      {
        currentRunId: agent.currentRunId,
        currentToolName: agent.currentToolName,
        currentToolStartedAt: agent.currentToolStartedAt,
        since: agent.since,
        status: agent.status,
      },
    ]),
  )

export const patchAgentStatusRecord = (
  agents: AgentRecord[] | undefined,
  event: {
    currentRunId?: AgentRecord['currentRunId']
    currentToolName?: string
    currentToolStartedAt?: string
    agentId: string
    status: AgentRecord['status']
    ts?: string
  },
): AgentRecord[] | undefined =>
  agents?.map((agent) =>
    agent.id === event.agentId
      ? {
        ...agent,
        currentRunId: event.currentRunId ?? agent.currentRunId,
        currentToolName:
          event.currentToolName === undefined ? agent.currentToolName : event.currentToolName,
        currentToolStartedAt:
          event.currentToolStartedAt === undefined
            ? agent.currentToolStartedAt
            : event.currentToolStartedAt,
        lastActivityAt: event.currentToolStartedAt ?? event.ts ?? agent.lastActivityAt,
        status: event.status,
      }
      : agent,
  )
