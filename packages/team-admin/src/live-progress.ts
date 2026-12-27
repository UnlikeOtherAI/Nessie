import { randomBytes } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildEntityPath,
  LIVE_PROGRESS_ACTIVE_MAX,
  LiveProgressContentSchema,
  UoaSessionIdentitySchema,
  UserPreferencesSchema,
  type LiveProgressContent,
  type LiveProgressDeviceReport,
  type LiveProgressRecord,
} from '@nessie/schemas'

/**
 * Starting, listing and stopping live progress, and what a phone reports about
 * it (docs/standards/live-progress.md). One implementation for the agent tools,
 * the API routes and the MCP tools. What it shows is read and sent by the
 * worker alone (`worker/src/control/live-progress`): everything here only
 * changes who follows what and asks it to look at once (`nextCheckAt`).
 */

/** A person's live progress in their selected team; no other team's is ever reached. */
export type LiveProgressOwner = { organizationId: string; teamId: string; userId: string }

/** What is followed: one checklist, or one or more tickets. The caller has checked the person may read it. */
export type LiveProgressSource = { todoId: string } | { ticketIds: readonly string[] }

export type StartLiveProgressResult =
  | { kind: 'started' | 'already_following'; id: string; devices: number }
  /** The person switched live progress, or every push, off. */
  | { kind: 'switched_off' }
  /** No phone of theirs can show it in this team. */
  | { kind: 'no_device' }
  | { kind: 'limit' }

const reportKey = (): string => randomBytes(32).toString('base64url')

/** Live progress is asked for by name, so only its own switch and the one for every push hold it back. */
export const liveProgressSwitchedOff = (preferences: unknown): boolean => {
  const parsed = UserPreferencesSchema.safeParse(preferences ?? {})
  return parsed.success && (parsed.data.pushEnabled === false || parsed.data.pushLiveProgress === false)
}

/**
 * The person's phones that can show it now. A phone signs in to one team, and
 * the worker sends it only that team's content, so a phone in another team is
 * no place to show this.
 */
const capableDeviceIds = async (
  tx: Prisma.TransactionClient, owner: LiveProgressOwner,
): Promise<string[]> => {
  const [team, devices] = await Promise.all([
    tx.team.findUnique({ where: { id: owner.teamId }, select: { externalTeamId: true } }),
    tx.deviceToken.findMany({
      where: { organizationId: owner.organizationId, userId: owner.userId, inactiveAt: null, liveProgress: true,
        OR: [{ platform: 'android' }, { liveActivityStartToken: { not: null } }] },
      select: { id: true, uoaIdentity: true },
    }),
  ])
  if (!team?.externalTeamId) return devices.map((device) => device.id)
  return devices.flatMap((device) => {
    const identity = UoaSessionIdentitySchema.safeParse(device.uoaIdentity)
    return identity.success && identity.data.teamId === team.externalTeamId ? [device.id] : []
  })
}

const sameSource = (row: { todoId: string | null; tickets: { taskId: string }[] }, source: LiveProgressSource) => {
  if ('todoId' in source) return row.todoId === source.todoId
  const wanted = new Set(source.ticketIds)
  return row.todoId === null && row.tickets.length === wanted.size
    && row.tickets.every((ticket) => wanted.has(ticket.taskId))
}

/**
 * Put one piece of work on the person's phones. Asking again for the same work
 * is no second one: it comes back on a phone where it was swiped away.
 */
export const startLiveProgress = async (
  prisma: PrismaClient,
  input: LiveProgressOwner & { agentId: string; channelId: string; threadId: string; source: LiveProgressSource },
): Promise<StartLiveProgressResult> => prisma.$transaction(async (tx) => {
  const { organizationId, teamId, userId, source } = input
  // Two asks at once never make two of the same, and never pass the limit together.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`live-progress:${userId}`}, 0))`)
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { preferences: true } })
  if (liveProgressSwitchedOff(user.preferences)) return { kind: 'switched_off' }
  const deviceIds = await capableDeviceIds(tx, { organizationId, teamId, userId })
  if (deviceIds.length === 0) return { kind: 'no_device' }
  const active = await tx.liveProgress.findMany({
    where: { organizationId, teamId, userId, endedAt: null },
    select: { id: true, todoId: true, tickets: { select: { taskId: true } },
      devices: { select: { deviceTokenId: true, endedAt: true } } },
  })
  const existing = active.find((row) => sameSource(row, source))
  if (existing) {
    const showing = new Set(existing.devices.flatMap((device) => device.endedAt ? [] : [device.deviceTokenId]))
    const missing = deviceIds.filter((id) => !showing.has(id))
    await tx.liveProgressDevice.deleteMany({ where: { liveProgressId: existing.id, deviceTokenId: { in: missing } } })
    await tx.liveProgressDevice.createMany({ data: missing.map((deviceTokenId) => (
      { liveProgressId: existing.id, deviceTokenId, reportKey: reportKey() })) })
    if (missing.length) await tx.liveProgress.update({ where: { id: existing.id }, data: { nextCheckAt: new Date() } })
    return { kind: 'already_following', id: existing.id, devices: deviceIds.length }
  }
  if (active.length >= LIVE_PROGRESS_ACTIVE_MAX) return { kind: 'limit' }
  const created = await tx.liveProgress.create({
    data: {
      organizationId, teamId, userId, agentId: input.agentId, channelId: input.channelId, threadId: input.threadId,
      ...('todoId' in source ? { todoId: source.todoId }
        : { tickets: { create: [...new Set(source.ticketIds)].map((taskId) => ({ taskId })) } }),
      devices: { create: deviceIds.map((deviceTokenId) => ({ deviceTokenId, reportKey: reportKey() })) },
    },
    select: { id: true },
  })
  return { kind: 'started', id: created.id, devices: deviceIds.length }
})

/** `content` as stored, or null before the worker first read the work. */
export const readLiveProgressContent = (value: unknown): LiveProgressContent | null => {
  const parsed = LiveProgressContentSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** What the person has on their phones from this team, newest first. */
export const listLiveProgress = async (
  prisma: Pick<PrismaClient, 'liveProgress'>, owner: LiveProgressOwner,
): Promise<LiveProgressRecord[]> => {
  const rows = await prisma.liveProgress.findMany({
    where: { organizationId: owner.organizationId, teamId: owner.teamId, userId: owner.userId, endedAt: null },
    orderBy: { startedAt: 'desc' },
    select: { id: true, content: true, startedAt: true, changedAt: true, threadId: true, channelId: true,
      agent: { select: { name: true } }, _count: { select: { tickets: true } } },
  })
  return rows.map((row) => ({
    id: row.id,
    agentName: row.agent.name,
    ticketCount: row._count.tickets,
    content: readLiveProgressContent(row.content),
    startedAt: row.startedAt.toISOString(),
    changedAt: row.changedAt.toISOString(),
    path: liveProgressPath(row),
  }))
}

/** The conversation it was asked for in: where a tap and the settings row lead. */
export const liveProgressPath = (row: { channelId: string; threadId: string }): string =>
  buildEntityPath('conversation', { id: row.threadId, channelId: row.channelId }) ?? `/channels/${row.channelId}`

/** Stop what the person follows: one of them, one agent's, or all. Returns how many it stopped. */
export const stopLiveProgress = async (
  prisma: Pick<PrismaClient, 'liveProgress'>, owner: LiveProgressOwner, which: { id?: string; agentId?: string },
): Promise<number> => {
  const now = new Date()
  const stopped = await prisma.liveProgress.updateMany({
    where: { organizationId: owner.organizationId, teamId: owner.teamId, userId: owner.userId, endedAt: null,
      ...which },
    // The worker takes it off the phones.
    data: { endedAt: now, nextCheckAt: now },
  })
  return stopped.count
}

/**
 * What a phone says about the one live progress its key speaks for. Returns
 * whether the key names one. Swiping it off the last phone that shows it ends it.
 */
export const reportLiveProgressDevice = async (
  prisma: PrismaClient, report: LiveProgressDeviceReport,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const now = new Date()
  const device = await tx.liveProgressDevice.findUnique({ where: { reportKey: report.key },
    select: { id: true, liveProgressId: true } })
  if (!device) return false
  // The progress row orders this against another phone's report and the worker's own write.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM live_progress WHERE id = ${device.liveProgressId}::uuid FOR UPDATE`)
  if ('activityToken' in report) {
    await tx.liveProgressDevice.update({ where: { id: device.id }, data: { activityToken: report.activityToken } })
    // Whatever changed before the token arrived is still to be sent, the end included.
    await tx.liveProgress.update({ where: { id: device.liveProgressId }, data: { nextCheckAt: now } })
    return true
  }
  await tx.liveProgressDevice.updateMany({ where: { id: device.id, endedAt: null }, data: { endedAt: now } })
  const showing = await tx.liveProgressDevice.count({ where: { liveProgressId: device.liveProgressId, endedAt: null } })
  if (showing === 0) {
    await tx.liveProgress.updateMany({ where: { id: device.liveProgressId, endedAt: null },
      data: { endedAt: now, nextCheckAt: null } })
  }
  return true
})
