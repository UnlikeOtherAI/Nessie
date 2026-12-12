import { randomUUID } from 'node:crypto'

import type {
  Prisma,
  PrismaClient,
  UserStatus,
} from '@prisma/client'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseUserId,
} from '@nessie/schemas'
import { buildVisibleAgentWhere } from '@nessie/db'
import type {
  CreateUserStatusBody,
  CreateUserStatusScheduleBody,
  UpdateUserStatusBody,
  UpdateUserStatusScheduleBody,
  UserActiveStatus,
  UserStatusRecord,
} from '../contracts/users-presence.js'
import { isScheduleActive } from './user-status-schedules.js'

type StoredSchedule = {
  id: string
  statusId: string
  kind: 'date_range' | 'weekly'
  label: string | null
  enabled: boolean
  startsAt: string | null
  endsAt: string | null
  dayOfWeek: number | null
  startTime: string | null
  endTime: string | null
  timezone: string
  createdAt: string
  updatedAt: string
}

type StoredRule = {
  id: string
  statusId: string
  scope: 'fallback' | 'channel' | 'project'
  channelId: string | null
  projectId: string | null
  agentId: string | null
  agentEnabled: boolean
  instructions: string
  priority: number
  createdAt: string
  updatedAt: string
}

type ParsedSchedule = Omit<StoredSchedule, 'startsAt' | 'endsAt' | 'createdAt' | 'updatedAt'> & {
  startsAt: Date | null
  endsAt: Date | null
  createdAt: Date
  updatedAt: Date
}

type ParsedRule = Omit<StoredRule, 'createdAt' | 'updatedAt'> & {
  createdAt: Date
  updatedAt: Date
}

const readSchedules = (value: unknown): ParsedSchedule[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      id: String(entry.id),
      statusId: String(entry.statusId),
      kind: entry.kind === 'date_range' ? 'date_range' as const : 'weekly' as const,
      label: typeof entry.label === 'string' ? entry.label : null,
      enabled: entry.enabled !== false,
      startsAt: typeof entry.startsAt === 'string' ? new Date(entry.startsAt) : (entry.startsAt instanceof Date ? entry.startsAt : null),
      endsAt: typeof entry.endsAt === 'string' ? new Date(entry.endsAt) : (entry.endsAt instanceof Date ? entry.endsAt : null),
      dayOfWeek: typeof entry.dayOfWeek === 'number' ? entry.dayOfWeek : null,
      startTime: typeof entry.startTime === 'string' ? entry.startTime : null,
      endTime: typeof entry.endTime === 'string' ? entry.endTime : null,
      timezone: typeof entry.timezone === 'string' ? entry.timezone : 'UTC',
      createdAt: entry.createdAt instanceof Date ? entry.createdAt : new Date(String(entry.createdAt)),
      updatedAt: entry.updatedAt instanceof Date ? entry.updatedAt : new Date(String(entry.updatedAt)),
    }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

const readRules = (value: unknown): ParsedRule[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      id: String(entry.id),
      statusId: String(entry.statusId),
      scope: entry.scope === 'channel' || entry.scope === 'project' ? entry.scope : 'fallback' as const,
      channelId: typeof entry.channelId === 'string' ? entry.channelId : null,
      projectId: typeof entry.projectId === 'string' ? entry.projectId : null,
      agentId: typeof entry.agentId === 'string' ? entry.agentId : null,
      agentEnabled: entry.agentEnabled !== false,
      instructions: String(entry.instructions ?? ''),
      priority: typeof entry.priority === 'number' ? entry.priority : 0,
      createdAt: entry.createdAt instanceof Date ? entry.createdAt : new Date(String(entry.createdAt)),
      updatedAt: entry.updatedAt instanceof Date ? entry.updatedAt : new Date(String(entry.updatedAt)),
    }))
    .sort((a, b) => a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime())
}

const serializeSchedules = (items: ParsedSchedule[]): Prisma.InputJsonValue =>
  items.map((schedule): StoredSchedule => ({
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
  })) as unknown as Prisma.InputJsonValue

const serializeRules = (items: ParsedRule[]): Prisma.InputJsonValue =>
  items.map((rule): StoredRule => ({
    id: rule.id,
    statusId: rule.statusId,
    scope: rule.scope,
    channelId: rule.channelId,
    projectId: rule.projectId,
    agentId: rule.agentId,
    agentEnabled: rule.agentEnabled,
    instructions: rule.instructions,
    priority: rule.priority,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  })) as unknown as Prisma.InputJsonValue

export type StatusWithRelations = UserStatus

type StatusOwner = {
  organizationId: string
  /** The selected team: a rule names only an agent of that team. */
  teamId?: string | null
  userId: string
}
type RuleScope = 'fallback' | 'channel' | 'project'
type CreateRuleInput = {
  agentEnabled?: boolean
  agentId?: string | null
  channelId?: string | null
  instructions: string
  priority?: number
  projectId?: string | null
  scope: RuleScope
}
type UpdateRuleInput = Partial<Omit<CreateRuleInput, 'instructions'>> & { instructions?: string }

export class UserStatusServiceError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const cleanNullable = (value: string | null | undefined): string | null | undefined => {
  if (value === undefined) return undefined
  const trimmed = value?.trim() ?? ''
  return trimmed ? trimmed : null
}

const toDate = (value: string | null | undefined): Date | null | undefined => {
  if (value === undefined) return undefined
  if (value === null) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw new UserStatusServiceError(400, 'INVALID_DATE', 'Invalid schedule date')
  }
  return date
}

const normalizeTimezone = (value: string | undefined): string => {
  const timezone = value?.trim() || 'UTC'
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone })
  } catch {
    throw new UserStatusServiceError(400, 'INVALID_TIMEZONE', 'Invalid schedule timezone')
  }
  return timezone
}

const isManualStatusActive = (status: StatusWithRelations, now: Date): boolean =>
  status.isActive && (!status.manualExpiresAt || status.manualExpiresAt > now)

const isStatusActiveNow = (status: StatusWithRelations, now = new Date()): boolean =>
  isManualStatusActive(status, now) || readSchedules(status.schedules).some((schedule) => isScheduleActive(schedule, now))

const expirationFromNow = (minutes: number | null, now = new Date()): Date | null =>
  minutes === null ? null : new Date(now.getTime() + minutes * 60_000)

const mapStatus = (status: StatusWithRelations, now = new Date()): UserStatusRecord => ({
  id: status.id,
  organizationId: parseOrganizationId(status.organizationId),
  userId: parseUserId(status.userId),
  label: status.label,
  emoji: status.emoji,
  isActive: isManualStatusActive(status, now),
  activeNow: isStatusActiveNow(status, now),
  clearAfterMinutes: status.clearAfterMinutes,
  manualExpiresAt: status.manualExpiresAt?.toISOString() ?? null,
  agentEnabled: status.agentEnabled,
  agentInstructions: status.agentInstructions,
  schedules: readSchedules(status.schedules).map((schedule) => ({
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
  rules: readRules(status.rules).map((rule) => ({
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

export const resolveActiveStatus = (
  statuses: StatusWithRelations[],
  now = new Date(),
): UserActiveStatus | null => {
  const status =
    statuses.find((entry) => isManualStatusActive(entry, now)) ??
    statuses.find((entry) => readSchedules(entry.schedules).some((schedule) => isScheduleActive(schedule, now)))
  return status && isStatusActiveNow(status, now)
    ? { id: status.id, label: status.label, emoji: status.emoji, activeNow: true }
    : null
}

const ensureStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
): Promise<StatusWithRelations> => {
  const status = await prisma.userStatus.findFirst({
    where: { id: statusId, organizationId: owner.organizationId, userId: owner.userId },
  })
  if (!status) {
    throw new UserStatusServiceError(404, 'STATUS_NOT_FOUND', 'Status not found')
  }
  return status
}

const validateSchedule = (input: {
  kind: 'date_range' | 'weekly'
  startsAt: Date | null
  endsAt: Date | null
  dayOfWeek: number | null
  startTime: string | null
  endTime: string | null
}): void => {
  if (input.kind === 'date_range') {
    if (!input.startsAt || !input.endsAt || input.endsAt <= input.startsAt) {
      throw new UserStatusServiceError(400, 'INVALID_SCHEDULE', 'Date range end must be after start')
    }
    return
  }
  if (input.dayOfWeek === null || !input.startTime || !input.endTime) {
    throw new UserStatusServiceError(400, 'INVALID_SCHEDULE', 'Weekly schedule fields are required')
  }
}

const validateRuleTargets = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  input: {
    agentId: string | null
    channelId: string | null
    projectId: string | null
    scope: 'fallback' | 'channel' | 'project'
  },
): Promise<void> => {
  if (input.scope === 'channel' && !input.channelId) {
    throw new UserStatusServiceError(400, 'CHANNEL_REQUIRED', 'Channel rule requires a channel')
  }
  if (input.scope === 'project' && !input.projectId) {
    throw new UserStatusServiceError(400, 'PROJECT_REQUIRED', 'Project rule requires a project')
  }
  const [channel, project, agent] = await Promise.all([
    input.channelId
      ? prisma.channel.findFirst({
          where: { id: input.channelId, organizationId: owner.organizationId },
          select: { id: true },
        })
      : null,
    input.projectId
      ? prisma.project.findFirst({
          where: { id: input.projectId, organizationId: owner.organizationId, deletedAt: null },
          select: { id: true },
        })
      : null,
    input.agentId
      ? prisma.agent.findFirst({
          where: {
            id: input.agentId,
            AND: [buildVisibleAgentWhere({ ...owner, teamId: owner.teamId ?? null })],
          },
          select: { id: true },
        })
      : null,
  ])
  if (input.channelId && !channel) {
    throw new UserStatusServiceError(404, 'CHANNEL_NOT_FOUND', 'Channel not found')
  }
  if (input.projectId && !project) {
    throw new UserStatusServiceError(404, 'PROJECT_NOT_FOUND', 'Project not found')
  }
  if (input.agentId && !agent) {
    throw new UserStatusServiceError(404, 'AGENT_NOT_FOUND', 'Agent not found')
  }
}

const normalizeRule = (
  input: CreateRuleInput | (UpdateRuleInput & { scope: RuleScope }),
) => ({
  scope: input.scope,
  channelId: input.scope === 'channel' ? input.channelId ?? null : null,
  projectId: input.scope === 'project' ? input.projectId ?? null : null,
  agentId: input.agentId ?? null,
})

export const listUserStatuses = async (
  prisma: PrismaClient,
  owner: StatusOwner,
): Promise<UserStatusRecord[]> => {
  const statuses = await prisma.userStatus.findMany({
    where: { organizationId: owner.organizationId, userId: owner.userId },
    orderBy: { createdAt: 'asc' },
  })
  return statuses.map((status) => mapStatus(status))
}

export const createUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  input: CreateUserStatusBody,
): Promise<UserStatusRecord> => {
  const status = await prisma.userStatus.create({
    data: {
      organizationId: owner.organizationId,
      userId: owner.userId,
      label: input.label.trim(),
      emoji: cleanNullable(input.emoji),
      clearAfterMinutes: input.clearAfterMinutes === undefined ? 60 : input.clearAfterMinutes,
      agentEnabled: input.agentEnabled ?? false,
      agentInstructions: cleanNullable(input.agentInstructions),
    },
  })
  return mapStatus(status)
}

export const getUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
): Promise<UserStatusRecord> => mapStatus(await ensureStatus(prisma, owner, statusId))

export const updateUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  input: UpdateUserStatusBody,
): Promise<UserStatusRecord> => {
  const current = await ensureStatus(prisma, owner, statusId)
  const status = await prisma.userStatus.update({
    where: { id: statusId },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.emoji !== undefined ? { emoji: cleanNullable(input.emoji) } : {}),
      ...(input.clearAfterMinutes !== undefined
        ? {
            clearAfterMinutes: input.clearAfterMinutes,
            ...(isManualStatusActive(current, new Date())
              ? { manualExpiresAt: expirationFromNow(input.clearAfterMinutes) }
              : {}),
          }
        : {}),
      ...(input.agentEnabled !== undefined ? { agentEnabled: input.agentEnabled } : {}),
      ...(input.agentInstructions !== undefined
        ? { agentInstructions: cleanNullable(input.agentInstructions) }
        : {}),
    },
  })
  return mapStatus(status)
}

export const deleteUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
): Promise<void> => {
  await ensureStatus(prisma, owner, statusId)
  await prisma.userStatus.delete({ where: { id: statusId } })
}

export const setActiveUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
): Promise<UserStatusRecord> => {
  const existing = await ensureStatus(prisma, owner, statusId)
  const status = await prisma.$transaction(async (transaction) => {
    await transaction.userStatus.updateMany({
      where: { organizationId: owner.organizationId, userId: owner.userId, isActive: true },
      data: { isActive: false, manualExpiresAt: null },
    })
    return transaction.userStatus.update({
      where: { id: statusId },
      data: {
        isActive: true,
        manualExpiresAt: expirationFromNow(existing.clearAfterMinutes),
      },
    })
  })
  return mapStatus(status)
}

export const clearActiveUserStatus = async (
  prisma: PrismaClient,
  owner: StatusOwner,
): Promise<void> => {
  await prisma.userStatus.updateMany({
    where: { organizationId: owner.organizationId, userId: owner.userId },
    data: { isActive: false, manualExpiresAt: null },
  })
}

export const createUserStatusSchedule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  input: CreateUserStatusScheduleBody,
): Promise<UserStatusRecord> => {
  const current = await ensureStatus(prisma, owner, statusId)
  const startsAt = input.kind === 'date_range' ? toDate(input.startsAt) ?? null : null
  const endsAt = input.kind === 'date_range' ? toDate(input.endsAt) ?? null : null
  const dayOfWeek = input.kind === 'weekly' ? input.dayOfWeek ?? null : null
  const startTime = input.kind === 'weekly' ? input.startTime ?? null : null
  const endTime = input.kind === 'weekly' ? input.endTime ?? null : null
  validateSchedule({ kind: input.kind, startsAt, endsAt, dayOfWeek, startTime, endTime })
  const now = new Date()
  const next: ParsedSchedule = {
    id: randomUUID(),
    statusId,
    kind: input.kind,
    label: cleanNullable(input.label) ?? null,
    enabled: input.enabled ?? true,
    startsAt,
    endsAt,
    dayOfWeek,
    startTime,
    endTime,
    timezone: normalizeTimezone(input.timezone),
    createdAt: now,
    updatedAt: now,
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { schedules: serializeSchedules([...readSchedules(current.schedules), next]) },
  })
  return mapStatus(updated)
}

export const updateUserStatusSchedule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  scheduleId: string,
  input: UpdateUserStatusScheduleBody,
): Promise<UserStatusRecord> => {
  const current = await prisma.userStatus.findFirst({
    where: { id: statusId, organizationId: owner.organizationId, userId: owner.userId },
  })
  const schedules = current ? readSchedules(current.schedules) : []
  const index = schedules.findIndex((entry) => entry.id === scheduleId)
  if (!current || index < 0) {
    throw new UserStatusServiceError(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found')
  }
  const schedule = schedules[index]!
  const startsAt = toDate(input.startsAt) ?? schedule.startsAt
  const endsAt = toDate(input.endsAt) ?? schedule.endsAt
  const dayOfWeek = input.dayOfWeek === undefined ? schedule.dayOfWeek : input.dayOfWeek
  const startTime = input.startTime === undefined ? schedule.startTime : input.startTime
  const endTime = input.endTime === undefined ? schedule.endTime : input.endTime
  validateSchedule({ kind: schedule.kind, startsAt, endsAt, dayOfWeek, startTime, endTime })
  schedules[index] = {
    ...schedule,
    label: input.label !== undefined ? (cleanNullable(input.label) ?? null) : schedule.label,
    enabled: input.enabled !== undefined ? input.enabled : schedule.enabled,
    startsAt: input.startsAt !== undefined ? startsAt : schedule.startsAt,
    endsAt: input.endsAt !== undefined ? endsAt : schedule.endsAt,
    dayOfWeek,
    startTime,
    endTime,
    timezone: input.timezone !== undefined ? normalizeTimezone(input.timezone) : schedule.timezone,
    updatedAt: new Date(),
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { schedules: serializeSchedules(schedules) },
  })
  return mapStatus(updated)
}

export const deleteUserStatusSchedule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  scheduleId: string,
): Promise<UserStatusRecord> => {
  const current = await prisma.userStatus.findFirst({
    where: { id: statusId, organizationId: owner.organizationId, userId: owner.userId },
  })
  const schedules = current ? readSchedules(current.schedules) : []
  const filtered = schedules.filter((entry) => entry.id !== scheduleId)
  if (!current || filtered.length === schedules.length) {
    throw new UserStatusServiceError(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found')
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { schedules: serializeSchedules(filtered) },
  })
  return mapStatus(updated)
}

export const createUserStatusRule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  input: CreateRuleInput,
): Promise<UserStatusRecord> => {
  const current = await ensureStatus(prisma, owner, statusId)
  const normalized = normalizeRule(input)
  await validateRuleTargets(prisma, owner, normalized)
  const now = new Date()
  const next: ParsedRule = {
    id: randomUUID(),
    statusId,
    ...normalized,
    agentEnabled: input.agentEnabled ?? true,
    instructions: input.instructions.trim(),
    priority: input.priority ?? 0,
    createdAt: now,
    updatedAt: now,
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { rules: serializeRules([...readRules(current.rules), next]) },
  })
  return mapStatus(updated)
}

export const updateUserStatusRule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  ruleId: string,
  input: UpdateRuleInput,
): Promise<UserStatusRecord> => {
  const current = await prisma.userStatus.findFirst({
    where: { id: statusId, organizationId: owner.organizationId, userId: owner.userId },
  })
  const rules = current ? readRules(current.rules) : []
  const index = rules.findIndex((entry) => entry.id === ruleId)
  if (!current || index < 0) {
    throw new UserStatusServiceError(404, 'RULE_NOT_FOUND', 'Rule not found')
  }
  const existing = rules[index]!
  const nextScope = input.scope ?? existing.scope
  const normalized = normalizeRule({
    ...input,
    scope: nextScope,
    channelId: input.channelId === undefined ? existing.channelId : input.channelId,
    projectId: input.projectId === undefined ? existing.projectId : input.projectId,
    agentId: input.agentId === undefined ? existing.agentId : input.agentId,
  })
  await validateRuleTargets(prisma, owner, normalized)
  rules[index] = {
    ...existing,
    ...normalized,
    agentEnabled: input.agentEnabled !== undefined ? input.agentEnabled : existing.agentEnabled,
    instructions: input.instructions !== undefined ? input.instructions.trim() : existing.instructions,
    priority: input.priority !== undefined ? input.priority : existing.priority,
    updatedAt: new Date(),
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { rules: serializeRules(rules) },
  })
  return mapStatus(updated)
}

export const deleteUserStatusRule = async (
  prisma: PrismaClient,
  owner: StatusOwner,
  statusId: string,
  ruleId: string,
): Promise<UserStatusRecord> => {
  const current = await prisma.userStatus.findFirst({
    where: { id: statusId, organizationId: owner.organizationId, userId: owner.userId },
  })
  const rules = current ? readRules(current.rules) : []
  const filtered = rules.filter((entry) => entry.id !== ruleId)
  if (!current || filtered.length === rules.length) {
    throw new UserStatusServiceError(404, 'RULE_NOT_FOUND', 'Rule not found')
  }
  const updated = await prisma.userStatus.update({
    where: { id: statusId },
    data: { rules: serializeRules(filtered) },
  })
  return mapStatus(updated)
}
