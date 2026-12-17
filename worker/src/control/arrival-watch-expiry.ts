import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { extractTriggerEffectiveUserId, isJsonRecord } from '@nessie/runtime'
import { readArrivalWatch, type ArrivalWatch, type UiLanguage } from '@nessie/schemas'
import { personNoticeLanguage } from './notice-language.js'
import { persistScheduledAgentMessage } from './scheduled-message.js'

/**
 * Ending arrival watches (docs/standards/arrival-watches.md), on the
 * scheduler tick. A one-shot watch whose arrival woke the assistant, and any
 * watch past its date, is switched off — but only once nothing of it is in
 * flight, because changing a trigger invalidates the run it started. A watch
 * that reached its date with nothing arriving tells its person so, in a line
 * the platform writes without a model.
 */

const LIVE_RUN_STATUSES = ['pending', 'running', 'waiting_approval', 'waiting_input'] as const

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

/** End one watch if it is due and idle. Returns whether it ended. */
export const endArrivalWatchIfDue = async (prisma: PrismaClient, id: string, now: Date): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<Candidate[]>(Prisma.sql`
      SELECT id FROM agent_triggers WHERE id = ${id}::uuid AND type = 'event' AND enabled AND status = 'active'
      FOR UPDATE SKIP LOCKED`)
    if (!locked) return false
    const trigger = await tx.agentTrigger.findUniqueOrThrow({ where: { id },
      select: { agentId: true, config: true, targetChannelId: true, targetThreadId: true,
        targetChannel: { select: { organizationId: true } } } })
    const watch = readArrivalWatch(trigger.config)
    if (!watch || watch.endedAt || !isJsonRecord(trigger.config)) return false
    const [inFlight, pending, delivered] = await Promise.all([
      tx.run.count({ where: { triggerId: id, status: { in: [...LIVE_RUN_STATUSES] } } }),
      tx.agentTriggerDelivery.count({ where: { triggerId: id, status: 'pending' } }),
      tx.agentTriggerDelivery.count({ where: { triggerId: id, status: 'delivered' } }),
    ])
    if (inFlight > 0 || pending > 0) return false
    const arrived = delivered > 0
    const expired = new Date(watch.until).getTime() <= now.getTime()
    if (!expired && !(arrived && !watch.repeat)) return false
    const ownerUserId = extractTriggerEffectiveUserId(trigger.config)
    const { agentId, targetChannelId, targetThreadId } = trigger
    const organizationId = trigger.targetChannel?.organizationId
    // A watch that was answered says nothing more; one that ran out says so once.
    if (expired && !(arrived && !watch.repeat) && ownerUserId && agentId && targetChannelId
      && targetThreadId && organizationId) {
      const language = await personNoticeLanguage(tx, ownerUserId)
      await persistScheduledAgentMessage(tx, {
        messageId: randomUUID(), agentId, organizationId, channelId: targetChannelId, threadId: targetThreadId,
        message: { content: arrivalWatchEndNotice(language, watch, arrived),
          basis: [{ scopeType: 'user', scopeId: ownerUserId }], privateSources: [] },
        metadata: { arrivalWatch: { triggerId: id, ended: arrived ? 'expired_after_arrivals' : 'expired' } },
      })
    }
    await tx.agentTrigger.update({ where: { id }, data: { enabled: false,
      config: { ...trigger.config, watch: { ...watch, endedAt: now.toISOString() } } as Prisma.InputJsonValue } })
    return true
  })

/** The scheduler tick's half: every live watch is a candidate; most are left as they are. */
export const sweepArrivalWatches = async (
  prisma: PrismaClient, input: { limit: number; now?: Date },
): Promise<void> => {
  const now = input.now ?? new Date()
  const candidates = await prisma.$queryRaw<Candidate[]>(Prisma.sql`
    SELECT id FROM agent_triggers
    WHERE type = 'event' AND enabled AND status = 'active' AND retired_at IS NULL
      AND config ? 'watch' AND NOT (config->'watch' ? 'endedAt')
      AND (config->'watch'->>'until' <= ${now.toISOString()} OR EXISTS (
        SELECT 1 FROM agent_trigger_deliveries d WHERE d.trigger_id = agent_triggers.id AND d.status = 'delivered'
          AND NOT COALESCE((agent_triggers.config->'watch'->>'repeat')::boolean, false)))
    ORDER BY updated_at ASC
    LIMIT ${input.limit}`)
  for (const candidate of candidates) {
    try {
      await endArrivalWatchIfDue(prisma, candidate.id, now)
    } catch (error) {
      // One watch that cannot end never stalls the rest; the next tick tries again.
      console.error('[worker.arrival-watch-sweep] end failed', JSON.stringify({ triggerId: candidate.id }), error)
    }
  }
}
