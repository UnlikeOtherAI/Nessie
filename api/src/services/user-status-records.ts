import type {
  UserStatus,
  UserStatusRule,
  UserStatusSchedule,
} from '@prisma/client'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseUserId,
} from '@nessie/schemas'
import type { UserActiveStatus, UserStatusRecord } from '../contracts/users-presence.js'
import { isScheduleActive } from './user-status-schedules.js'

export type StatusWithRelations = UserStatus & {
  schedules: UserStatusSchedule[]
  rules: UserStatusRule[]
}

type StatusCandidate = Pick<StatusWithRelations,
  'id' | 'createdAt' | 'label' | 'emoji' | 'isActive' | 'manualExpiresAt' | 'schedules'>

export const isManualStatusActive = (status: StatusCandidate, now: Date): boolean =>
  status.isActive && (!status.manualExpiresAt || status.manualExpiresAt > now)

// Profiles, presence and the status picker must agree even when the database
// returns overlapping schedules in a different order. The picker lists the
// oldest status first. A manual choice always takes precedence.
export const resolveActiveStatus = (
  statuses: readonly StatusCandidate[],
  now = new Date(),
): UserActiveStatus | null => {
  const ordered = [...statuses].sort((a, b) =>
    a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
  const status = ordered.find(entry => isManualStatusActive(entry, now))
    ?? ordered.find(entry => entry.schedules.some(schedule => isScheduleActive(schedule, now)))
  return status ? { id: status.id, label: status.label, emoji: status.emoji, activeNow: true } : null
}

export const mapStatuses = (statuses: readonly StatusWithRelations[], now = new Date()): UserStatusRecord[] => {
  const activeId = resolveActiveStatus(statuses, now)?.id
  return statuses.map(status => mapStatus(status, now, status.id === activeId))
}

export const mapStatus = (
  status: StatusWithRelations,
  now = new Date(),
  activeNow = resolveActiveStatus([status], now) !== null,
): UserStatusRecord => ({
  id: status.id,
  organizationId: parseOrganizationId(status.organizationId),
  userId: parseUserId(status.userId),
  label: status.label,
  emoji: status.emoji,
  isActive: isManualStatusActive(status, now),
  activeNow,
  clearAfterMinutes: status.clearAfterMinutes,
  manualExpiresAt: status.manualExpiresAt?.toISOString() ?? null,
  agentEnabled: status.agentEnabled,
  agentInstructions: status.agentInstructions,
  schedules: status.schedules.map((schedule) => ({
    id: schedule.id,
    statusId: schedule.statusId,
    kind: schedule.kind,
    label: schedule.label,
    enabled: schedule.enabled,
    startsAt: schedule.startsAt?.toISOString() ?? null,
    endsAt: schedule.endsAt?.toISOString() ?? null,
    dayOfWeek: schedule.dayOfWeek,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
    timezone: schedule.timezone,
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString(),
  })),
  rules: status.rules.map((rule) => ({
    id: rule.id,
    statusId: rule.statusId,
    scope: rule.scope,
    channelId: rule.channelId ? parseChannelId(rule.channelId) : null,
    projectId: rule.projectId ? parseProjectId(rule.projectId) : null,
    agentId: rule.agentId ? parseAgentId(rule.agentId) : null,
    agentEnabled: rule.agentEnabled,
    instructions: rule.instructions,
    priority: rule.priority,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  })),
  createdAt: status.createdAt.toISOString(),
  updatedAt: status.updatedAt.toISOString(),
})
