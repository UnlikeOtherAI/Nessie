import { TIME_ZONE_SETTING_KEY, timeZoneInForce } from '@nessie/schemas/time-zone'
import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { fieldsOf, readData, ReadRefusedError, rowsOf } from '../navigation/read'
import { SessionEndedError } from '../session/request'
import { startPulse, type Front, type Report } from './pulse'

export const RECORD_MS = 15_000

/**
 * Reads the person's record again while the app is in front of them: their
 * rights in the team, their sections and their choices also change elsewhere.
 */
export class RecordReader {
  private core: Pick<AppCore, 'record'> | null = null

  constructor(private readonly parts: { front: Front; report: Report }) {}

  attach(core: Pick<AppCore, 'record'>): void { this.core = core }

  readonly service: CoreService = { name: 'record', start: context => {
    const { core } = this
    if (!core) throw new Error('The record is read before the core that keeps it.')
    return startPulse({ context, ...this.parts, every: RECORD_MS, run: () => core.record.read() }).stop
  } }
}

const SETTINGS = '/api/v1/workflows/settings/scoped'

type Level = Parameters<typeof timeZoneInForce>[0]['setAtScope']
const levelOf = (value: unknown): Level =>
  value === 'organization' || value === 'team' || value === 'user' ? value : null

/**
 * Keeps the person's time zone without asking (docs/standards/person-settings.md,
 * "Time zone"): whoever has none of their own gets this device's, and one that
 * follows the device moves with it. A zone the person chose is never changed.
 */
export const timeZoneService = (
  { deviceZone, report }: { deviceZone(): string | null; report: Report },
): CoreService => ({ name: 'time zone', start: context => {
  /** Settled once for each zone the device reports, so a refusal is not repeated for ever. */
  let settledFor: string | null = null
  let ended = false

  const settle = async (zone: string): Promise<void> => {
    if (!await isDue(context, zone) || ended) return
    await readData(context.request, `${SETTINGS}/${encodeURIComponent(TIME_ZONE_SETTING_KEY)}`, {
      method: 'PUT', body: { scope: 'user', locked: false, value: { timeZone: zone, followsDevice: true } },
    })
  }
  const look = (): void => {
    const zone = deviceZone()
    if (zone === null || zone === settledFor) return
    settledFor = zone
    settle(zone).catch((error: unknown) => {
      if (ended || error instanceof SessionEndedError) return
      // Nobody asked for this, so nobody is told. Coming to the front tries again, unless the server said no.
      if (!(error instanceof ReadRefusedError && error.status < 500)) settledFor = null
      report(error)
    })
  }
  const stop = context.onForeground(foreground => { if (foreground) look() })
  look()
  return () => {
    ended = true
    stop()
  }
} })

const isDue = async ({ request, session }: CoreServiceContext, zone: string): Promise<boolean> => {
  const query = new URLSearchParams({
    keys: TIME_ZONE_SETTING_KEY, scope: 'user', teamId: session().me.context.teamId,
  })
  const { settings } = fieldsOf(await readData(request, `${SETTINGS}?${query}`))
  const setting = rowsOf(settings).find(({ key }) => key === TIME_ZONE_SETTING_KEY)
  // An answer about something else is no reason to write.
  if (!setting) return false
  const kept = timeZoneInForce({ value: setting.value ?? null, setAtScope: levelOf(setting.setAtScope) })
  return kept.setAtScope !== 'user' || (kept.followsDevice && kept.timeZone !== zone)
}
