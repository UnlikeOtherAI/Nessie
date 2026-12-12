import { randomUUID } from 'node:crypto'
import { CronExpressionParser } from 'cron-parser'
import type { Prisma, PrismaClient } from '@prisma/client'

export const schedule = { cron: '0 9 * * 3', timezone: 'Europe/London' }
const hour = 3_600_000
export const canary = 'synthetic-private-weekly'

function autumnWednesdays(year: number) {
  const occurrences = CronExpressionParser.parse(schedule.cron, {
    tz: schedule.timezone,
    currentDate: new Date(Date.UTC(year, 9, 1)),
    endDate: new Date(Date.UTC(year, 10, 8)),
  })
  let earlier = occurrences.next()
  while (occurrences.hasNext()) {
    const later = occurrences.next()
    if (later.getUTCOffset() < earlier.getUTCOffset()) {
      const firstWednesday = earlier.toDate()
      const secondWednesday = later.toDate()
      return { firstWednesday, secondWednesday, additionalStart: new Date(+secondWednesday - 19 * hour) }
    }
    earlier = later
  }
  throw new Error('No autumn offset change between weekly occurrences in ' + schedule.timezone + ' in ' + year)
}

export function nextPublicationDates(now: Date) {
  const year = Math.max(2026, now.getUTCFullYear())
  const dates = autumnWednesdays(year)
  // Allow time to open the consent UI and complete the test before its first occurrence.
  return +dates.firstWednesday > +now + 24 * hour ? dates : autumnWednesdays(year + 1)
}

export function assertDisposableDatabase() {
  const db = new URL(process.env.DATABASE_URL ?? '')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(db.hostname)
    || !/^\/weekly_projection_test(?:_[a-z0-9]+)*$/.test(db.pathname)
    || db.searchParams.has('host')) throw new Error('Use a disposable loopback weekly_projection_test database')
}

export async function seedWeeklyPeople(tx: Prisma.TransactionClient) {
  const org = await tx.organization.create({ data: { name: 'Weekly publication ' + randomUUID() } })
  const organizationId = org.id
  const team = async (name: string) => {
    const project = await tx.project.create({ data: { name, organizationId } })
    const row = await tx.team.create({ data: { projectId: project.id, name } })
    await tx.project.update({ where: { id: project.id }, data: { teamId: row.id } })
    return { organizationId, projectId: project.id, teamId: row.id }
  }
  const selected = await team('Studio')
  const sibling = await team('Workshop')
  const person = async (displayName: string, scope = selected, role: 'member' | 'owner' = 'member') => {
    const user = await tx.user.create({ data: { displayName, uoaSub: null } })
    await tx.organizationMember.create({ data: { organizationId, userId: user.id, role } })
    await tx.teamMember.create({ data: { teamId: scope.teamId, userId: user.id } })
    await tx.projectMember.create({ data: { projectId: scope.projectId, userId: user.id } })
    return user.id
  }
  const ada = await person('Ada')
  const ben = await person('Ben')
  const cy = await person('Cy')
  const fernSponsor = await person('Fern sponsor')
  const dev = await person('Dev', sibling)
  const siblingOwner = await person('Rae', sibling, 'owner')
  return { org, organizationId, selected, sibling, ada, ben, cy, fernSponsor, dev, siblingOwner }
}

export async function seedWeeklyPublication(prisma: PrismaClient,
  options: { recipientMatrix?: 'full' | 'quotes'; retirement?: boolean } = {}) {
  assertDisposableDatabase()
  return prisma.$transaction(async tx => {
    const { org, organizationId, selected, sibling, ada, ben, cy, fernSponsor, dev, siblingOwner } = await seedWeeklyPeople(tx)
    const [{ dbNow }] = await tx.$queryRaw<{ dbNow: Date }[]>`SELECT clock_timestamp() AS "dbNow"`
    // Prisma writes @default(now()) with its native engine clock. Include it and the server clock.
    const dates = nextPublicationDates(new Date(Math.max(+dbNow, +org.createdAt, Date.now())))
    const { firstWednesday, secondWednesday } = dates
    const channel = async (scope: typeof selected, label: string, users: string[], type: 'standard' | 'dm' = 'standard',
      slug = 'weekly-review') => {
      const row = await tx.channel.create({ data: { ...scope, label, type, ...(type === 'standard' ? { slug } : { dmKey: randomUUID() }),
        visibility: type === 'dm' ? 'private' : 'protected',
        members: { create: users.map(userId => ({ userId })) } } })
      const thread = await tx.thread.create({ data: { channelId: row.id } })
      return { channelId: row.id, threadId: thread.id }
    }
    const destination = await channel(selected, 'Weekly review', [ada, cy, fernSponsor])
    const twin = await channel(sibling, 'Weekly review', [dev, siblingOwner])
    const twinItem = await tx.message.create({ data: { threadId: twin.threadId, role: 'user', userId: dev, content: '29' } })
    const sameTeamTwin = await channel(selected, 'Weekly review', [ben], 'standard', 'weekly-review-twin')
    const sameTeamTwinItem = await tx.message.create({ data: { threadId: sameTeamTwin.threadId,
      role: 'user', userId: ben, content: '29' } })
    const dm = await channel(selected, 'Ada and Ben', [ada, ben], 'dm')
    await tx.message.create({ data: { threadId: dm.threadId, role: 'user', userId: ben, content: canary + '-dm' } })
    const agent = async (name: string) => {
      const row = await tx.agent.create({ data: { ...selected, name, agentKind: 'shared' } })
      await tx.agentBinding.create({ data: { agentId: row.id, channelId: destination.channelId } })
      return row.id
    }
    const publisher = await agent('Weekly reporter')
    const fern = await agent('Fern')
    const calendar = async (ownerUserId: string, scope = selected) =>
      tx.nessieCalendar.create({ data: { organizationId, teamId: scope.teamId, ownerKind: 'person',
        ownerUserId, createdByUserId: ownerUserId, name: '' } })
    // A run-derived ticket inherits the destination thread's live channel membership.
    const ticketRun = await tx.run.create({ data: { agentId: fern, threadId: destination.threadId, status: 'completed' } })
    const ticket = await tx.task.create({ data: { organizationId, projectId: selected.projectId, runId: ticketRun.id,
      createdByUserId: fernSponsor, ownerUserId: fernSponsor, title: 'Weekly review follow-up' } })
    await tx.scopedSetting.create({ data: { organizationId, scope: 'user', userId: ada, updatedByUserId: ada,
      key: 'calendar.teamVisibility', value: 'nothing' } })
    const source = await calendar(ada)
    const benSource = await calendar(ben)
    const twinSource = await calendar(dev, sibling)
    const event = (start: number, record = source) => ({ organizationId, teamId: record.teamId,
      calendarId: record.id, createdByUserId: record.ownerUserId!, startsAt: new Date(start),
      endsAt: new Date(start + hour), title: canary + '-title', location: canary + '-location', notes: canary + '-notes' })
    const starts = (end: Date, size: number) =>
      Array.from({ length: size }, (_, i) => i === size - 1 ? +end - 1 : +end - 168 * hour + i * hour)
    await tx.nessieCalendarEvent.createMany({ data: [
      ...starts(firstWednesday, 17).map(start => event(start)),
      ...starts(secondWednesday, 29).map(start => event(start)),
      event(+firstWednesday - 168 * hour - 1), event(+firstWednesday), event(+secondWednesday),
      event(+secondWednesday - hour, benSource), event(+secondWednesday - hour, twinSource),
    ] })
    const scheduleFor = (target: typeof destination, nextRunAt = firstWednesday) => tx.agentTrigger.create({
      data: { type: 'scheduled', agentId: publisher, targetChannelId: target.channelId,
        targetThreadId: target.threadId, nextRunAt,
        config: { ...schedule, createdByUserId: ada, launchOrigin: { ...selected, userId: ada } } },
    })
    const trigger = await scheduleFor(destination)
    let activeRoom
    if (options.retirement) {
      const room = await channel(selected, 'Active weekly room', [ada], 'standard', 'active-weekly-room')
      await tx.agentBinding.create({ data: { agentId: publisher, channelId: room.channelId } })
      const scheduled = await scheduleFor(room, secondWednesday)
      activeRoom = { ...room, triggerId: scheduled.id }
    }
    let comparison
    if (options.recipientMatrix) {
      const publication = async (slug: string, users: string[]) => {
        const target = await channel(selected, slug, users, 'standard', slug)
        await tx.agentBinding.create({ data: { agentId: publisher, channelId: target.channelId } })
        const scheduled = await scheduleFor(target)
        return { ...target, triggerId: scheduled.id }
      }
      const restricted = await publication('weekly-review-restricted', [ada])
      const departing = options.recipientMatrix === 'full'
        ? await publication('weekly-review-departing', [ada, cy]) : null
      const ticketSource = await channel(selected, 'Alternate ticket source', [ada], 'standard', 'weekly-ticket-restricted')
      const run = await tx.run.create({ data: { agentId: fern, threadId: ticketSource.threadId, status: 'completed' } })
      const restrictedTicket = await tx.task.create({
        data: { organizationId, projectId: selected.projectId, runId: run.id, createdByUserId: ada,
          ownerUserId: ada, title: 'Alternate weekly follow-up' },
      })
      const calibration = await channel(selected, 'Weekly observer calibration', [cy], 'standard', 'weekly-observer-calibration')
      await tx.agentBinding.create({ data: { agentId: fern, channelId: calibration.channelId } })
      const calibrationTrigger = await tx.agentTrigger.create({
        data: { type: 'scheduled', agentId: fern, targetChannelId: calibration.channelId,
          targetThreadId: calibration.threadId, config: { ...schedule, createdByUserId: cy,
            launchOrigin: { ...selected, userId: cy } } },
      })
      comparison = { restricted, departing, ticketSource, ticketId: restrictedTicket.id,
        calibration: { ...calibration, triggerId: calibrationTrigger.id } }
    }
    return { ...dates, schedule, ada, ben, cy, dev, siblingOwner, fern, fernSponsor, publisher,
      selected, sibling, destination, twin, dm,
      sameTeamTwin, sameTeamTwinMessageId: sameTeamTwinItem.id, twinMessageId: twinItem.id,
      ticketId: ticket.id, triggerId: trigger.id, calendarId: source.id, benCalendarId: benSource.id,
      comparison, activeRoom }
  }, { timeout: 45_000 })
}
