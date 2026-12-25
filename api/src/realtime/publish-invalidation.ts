import { selectedTeamIdOf } from '@nessie/db'
import {
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
  type DirectoryUpdatedEvent,
} from '@nessie/schemas'

import type { RealtimeHub } from '../routes/types.js'

const teamScope = (organizationId: string, teamId: string) => ({
  kind: 'team' as const,
  organizationId: parseOrganizationId(organizationId),
  teamId: parseTeamId(teamId),
})

/**
 * Content-free post-commit invalidation helpers for native delta subscribers.
 * Every hint carries IDs/kinds only (never restricted content); recipients
 * re-read through their own live entitlement-checked endpoints.
 */

export const publishDirectoryChange = (
  realtimeHub: Pick<RealtimeHub, 'publishWs'>,
  actor: AuthorizedActionContext,
  data: DirectoryUpdatedEvent,
): void => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId) return
  void realtimeHub.publishWs([teamScope(actor.tenant.organizationId, teamId)], {
    event: 'directory.updated',
    data,
  }).catch(() => {})
}

export const publishUserDirectoryChange = (
  realtimeHub: Pick<RealtimeHub, 'publishWs'>,
  actor: AuthorizedActionContext,
  data: DirectoryUpdatedEvent,
): void => {
  if (actor.actor.actorType !== 'user') return
  const teamId = selectedTeamIdOf(actor.tenant)
  void realtimeHub.publishWs([{
    kind: 'user',
    organizationId: parseOrganizationId(actor.tenant.organizationId),
    userId: parseUserId(actor.actor.actorId),
    ...(teamId ? { teamId: parseTeamId(teamId) } : {}),
  }], {
    event: 'directory.updated',
    data,
  }).catch(() => {})
}

export const publishBoardChange = (
  realtimeHub: Pick<RealtimeHub, 'publishWs'>,
  actor: AuthorizedActionContext,
  projectId: string,
): void => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId) return
  void realtimeHub.publishWs([teamScope(actor.tenant.organizationId, teamId)], {
    event: 'board.updated',
    data: { projectId },
  }).catch(() => {})
}

export const publishCommsTeamHint = (
  realtimeHub: Pick<RealtimeHub, 'publishWs'>,
  actor: AuthorizedActionContext,
): void => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId) return
  void realtimeHub.publishWs([teamScope(actor.tenant.organizationId, teamId)], {
    event: 'comms.updated',
    data: {},
  }).catch(() => {})
}

export const publishContactsTeamHint = (
  realtimeHub: Pick<RealtimeHub, 'publishWs'>,
  actor: AuthorizedActionContext,
): void => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId) return
  void realtimeHub.publishWs([teamScope(actor.tenant.organizationId, teamId)], {
    event: 'comms.contacts.updated',
    data: {},
  }).catch(() => {})
}
