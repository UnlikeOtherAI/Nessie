import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { extractTriggerEffectiveUserId, isJsonRecord } from '@nessie/runtime'
import { readArrivalWatch, type ArrivalWatch, type UiLanguage } from '@nessie/schemas'
import { announceConversationPlaces, triggerConversationPlace, triggerReportThreadId }
  from '@nessie/team-admin/agent-source-conversation'
import { arrivalWakeSql, readArrivalWatchWakes } from './arrival-watch-gate.js'
import { personNoticeLanguage } from './notice-language.js'
import { persistScheduledAgentMessage } from './scheduled-message.js'

/**
 * Ending arrival watches (docs/standards/arrival-watches.md), on the
 * scheduler tick. A one-shot watch whose wake acted on its arrival, and any
 * watch past its date, is switched off — but only once nothing of it is in
 * flight, because changing a trigger invalidates the run it started. A wake
 * that ended quietly leaves a one-shot watch watching. A watch that reached
 * its date with nothing told tells its person so, in a line the platform
 * writes without a model. A watch that is not running ends at its date too,
 * saying nothing: its person paused it, or it stopped on a problem they were
 * already told of. The conversation an ended watch reported into is announced
 * after the commit, as `stop_watch` does.
 */

const COPY: Record<UiLanguage, { nothing: (label: string, date: string) => string;
  ended: (label: string, date: string) => string }> = {
  'en-GB': {
    nothing: (label, date) => `Nothing arrived for “${label}” by ${date}, so I’ve stopped watching for it.`,
    ended: (label, date) => `I’ve stopped watching for “${label}”: it ran until ${date}.`,
  },
  'en-US': {
    nothing: (label, date) => `Nothing arrived for “${label}” by ${date}, so I’ve stopped watching for it.`,
    ended: (label, date) => `I’ve stopped watching for “${label}”: it ran until ${date}.`,
  },
  cs: {
    nothing: (label, date) => `Do ${date} nic nepřišlo pro „${label}“, takže jsem sledování ukončil.`,
    ended: (label, date) => `Sledování „${label}“ jsem ukončil: běželo do ${date}.`,
  },
  de: {
    nothing: (label, date) => `Für „${label}“ ist bis ${date} nichts eingegangen, daher habe ich die Beobachtung beendet.`,
    ended: (label, date) => `Ich habe die Beobachtung von „${label}“ beendet: Sie lief bis ${date}.`,
  },
  fr: {
    nothing: (label, date) => `Rien n’est arrivé pour « ${label} » avant le ${date}, j’ai donc arrêté de surveiller.`,
    ended: (label, date) => `J’ai arrêté de surveiller « ${label} » : la surveillance courait jusqu’au ${date}.`,
  },
  it: {
    nothing: (label, date) => `Per “${label}” non è arrivato nulla entro il ${date}, quindi ho smesso di controllare.`,
    ended: (label, date) => `Ho smesso di controllare “${label}”: era attivo fino al ${date}.`,
  },
  es: {
    nothing: (label, date) => `No llegó nada para «${label}» antes del ${date}, así que he dejado de vigilarlo.`,
    ended: (label, date) => `He dejado de vigilar «${label}»: estaba activo hasta el ${date}.`,
  },
}

/** The label is the person's own words; it must not become a link or formatting. */
const plainLabel = (label: string): string => label.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~]/g, '\\$&')

const noticeDate = (language: UiLanguage, until: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(until))

export const arrivalWatchEndNotice = (language: UiLanguage, watch: ArrivalWatch, arrived: boolean): string =>
  COPY[language][arrived ? 'ended' : 'nothing'](plainLabel(watch.label), noticeDate(language, watch.until))

type Candidate = { id: string }

export type ArrivalWatchExpiryDeps = {
  prisma: PrismaClient
  realtimeTransport: Parameters<typeof announceConversationPlaces>[0]
}

/** End one watch if it is due and idle. Returns whether it ended. */
export const endArrivalWatchIfDue = async (
  { prisma, realtimeTransport }: ArrivalWatchExpiryDeps, id: string, now: Date,
): Promise<boolean> => {
  const ended = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<Array<Candidate & { live: boolean }>>(Prisma.sql`
      SELECT id, status = 'active' AS "live" FROM agent_triggers
      WHERE id = ${id}::uuid AND type = 'event' AND retired_at IS NULL AND (enabled OR status <> 'active')
      FOR UPDATE SKIP LOCKED`)
    if (!locked) return null
    const trigger = await tx.agentTrigger.findUniqueOrThrow({ where: { id },
      select: { agentId: true, config: true, reportThreadId: true, targetChannelId: true, targetThreadId: true,
        targetChannel: { select: { organizationId: true } } } })
    const watch = readArrivalWatch(trigger.config)
    if (!watch || watch.endedAt || !isJsonRecord(trigger.config)) return null
    const wakes = await readArrivalWatchWakes(tx, id)
    if (wakes.inFlight) return null
    const arrived = wakes.acted
    const expired = new Date(watch.until).getTime() <= now.getTime()
    if (!expired && (!locked.live || !arrived || watch.repeat)) return null
    const ownerUserId = extractTriggerEffectiveUserId(trigger.config)
    const { agentId, targetChannelId } = trigger
    // Where the watch reports now, so a watch the person moved says so there.
    const threadId = triggerReportThreadId(trigger)
    const organizationId = trigger.targetChannel?.organizationId
    // A watch that was answered says nothing more; one that ran out says so once.
    if (expired && locked.live && !(arrived && !watch.repeat) && ownerUserId && agentId && targetChannelId
      && threadId && organizationId) {
      const language = await personNoticeLanguage(tx, ownerUserId)
      await persistScheduledAgentMessage(tx, {
        messageId: randomUUID(), agentId, organizationId, channelId: targetChannelId, threadId,
        message: { content: arrivalWatchEndNotice(language, watch, arrived),
          basis: [{ scopeType: 'user', scopeId: ownerUserId }], privateSources: [] },
        metadata: { arrivalWatch: { triggerId: id, ended: arrived ? 'expired_after_arrivals' : 'expired' } },
      })
    }
    // Read before it ends: an ended watch reports nowhere.
    const place = await triggerConversationPlace(tx, id)
    const endedWatch = { ...watch, endedAt: now.toISOString(),
      ...(arrived && !watch.repeat ? { arrivedAt: now.toISOString() } : {}) }
    await tx.agentTrigger.update({ where: { id }, data: { enabled: false,
      config: { ...trigger.config, watch: endedWatch } as Prisma.InputJsonValue } })
    return { place }
  })
  if (!ended) return false
  await announceConversationPlaces(realtimeTransport, [ended.place])
  return true
}

/**
 * The scheduler tick's half: a watch past its date, live, paused or stopped on
 * a problem, or a live one-shot one whose wake acted. A watch with a wake in
 * flight cannot end yet, and one whose wakes all ended quietly is not due;
 * neither is a candidate, so neither crowds out the ones that are.
 */
export const sweepArrivalWatches = async (
  deps: ArrivalWatchExpiryDeps, input: { limit: number; now?: Date },
): Promise<void> => {
  const now = input.now ?? new Date()
  const wake = arrivalWakeSql(Prisma.sql`agent_triggers.id`)
  const candidates = await deps.prisma.$queryRaw<Candidate[]>(Prisma.sql`
    SELECT id FROM agent_triggers
    WHERE type = 'event' AND (enabled OR status <> 'active') AND retired_at IS NULL
      AND config ? 'watch' AND NOT (config->'watch' ? 'endedAt')
      AND (config->'watch'->>'until' <= ${now.toISOString()}
        OR (status = 'active' AND NOT COALESCE((config->'watch'->>'repeat')::boolean, false) AND ${wake.acted}))
      AND NOT ${wake.inFlight}
    ORDER BY updated_at ASC
    LIMIT ${input.limit}`)
  for (const candidate of candidates) {
    try {
      await endArrivalWatchIfDue(deps, candidate.id, now)
    } catch (error) {
      // One watch that cannot end never stalls the rest; the next tick tries again.
      console.error('[worker.arrival-watch-sweep] end failed', JSON.stringify({ triggerId: candidate.id }), error)
    }
  }
}
