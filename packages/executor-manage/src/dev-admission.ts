import { DEV_MAX_SESSIONS_LIMIT, workingIntervals, type DevAdmissionReason, type DevMachineSettings,
  type DevPlatform, type DevUse, type DevUseNow } from '@nessie/schemas'

export const defaultDevSettings = (cores?: number, memoryBytes?: number): DevMachineSettings => ({
  kind: 'personal', sessions: { enabled: true, hours: null }, builds: { enabled: true, hours: null },
  lendToTeam: false, maxSessions: Math.max(1, Math.min(DEV_MAX_SESSIONS_LIMIT,
    Math.floor((cores ?? 1) / 4), Math.floor((memoryBytes ?? 1) / (8 * 1024 ** 3)))),
})

export type DevAdmissionInput = {
  settings: DevMachineSettings
  use: DevUse
  status: string
  ownerPausedAt: Date | null
  pausedAt: Date | null
  pausedUntil: Date | null
  ownsWork: boolean
  hasAccess: boolean
  running: number
  platform: DevPlatform | null
  pinnedElsewhere?: boolean
  requiredPlatform?: DevPlatform | null
}

const denied = (reason: DevAdmissionReason, next?: Date | null): DevUseNow =>
  ({ available: false, reason, changesAt: next?.toISOString() ?? null })

export const evaluateDevAdmission = (machine: DevAdmissionInput, now: Date): DevUseNow => {
  const { settings, use } = machine
  if (!machine.hasAccess) return denied('no_access')
  if (machine.pinnedElsewhere) return denied('pinned_elsewhere')
  if (machine.requiredPlatform && machine.platform !== machine.requiredPlatform) return denied('platform_mismatch')
  if (machine.status === 'paused') return denied('turned_off')
  if (machine.ownerPausedAt) return denied('owner_paused')
  if (machine.status !== 'online') return denied('offline')
  if (machine.pausedAt && (!machine.pausedUntil || machine.pausedUntil > now)) {
    return denied('work_paused', machine.pausedUntil)
  }
  if (settings.kind === 'personal' && !machine.ownsWork && !settings.lendToTeam) return denied('not_lent')
  const availability = settings[use]
  if (!availability.enabled) return denied(use === 'sessions' ? 'sessions_off' : 'builds_off')
  if (use === 'sessions' && machine.running >= settings.maxSessions) return denied('slots_full')

  const hours = availability.hours
  if (!hours) return { available: true, reason: null, changesAt: null }
  const next = workingIntervals(hours.hours, now, new Date(now.getTime() + 9 * 86_400_000))[0]
  const inside = next?.start.getTime() === now.getTime()
  const change = inside ? next.end : next?.start
  return inside === (hours.mode === 'within')
    ? { available: true, reason: null, changesAt: change?.toISOString() ?? null }
    : denied('outside_hours', change)
}
