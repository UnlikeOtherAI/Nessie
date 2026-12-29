import type { BellaJob, DevBuild } from '@nessie/schemas'

export type BuildPoint = { at: number; cpuMs: number; memory: number }

/** Use contacts from one controller epoch, attempt, generation and step only.
 * A duplicate is not evidence of progress. Gaps and resets break the whole window. */
export const measureBuild = (points: readonly BuildPoint[], current: BuildPoint): DevBuild['history'] => {
  const history: DevBuild['history'] = []
  let previous: BuildPoint | undefined
  for (const next of [...points, current]) {
    if (current.at - next.at > 85_000 || next.at > current.at) continue
    if (previous) {
      const delta = next.at - previous.at
      if (!delta) continue
      // A heartbeat can replay the last successful measurement. Only a change
      // in a counter proves a new reading, even on a connected worker.
      if (delta > 0 && next.cpuMs === previous.cpuMs && next.memory === previous.memory) continue
      if (delta < 0 || delta > 15_000 || previous.cpuMs > next.cpuMs) history.length = 0
      else history.push({ at: next.at, cpu: (next.cpuMs - previous.cpuMs) / delta, memory: next.memory })
    }
    previous = next
  }
  return previous?.at === current.at ? history.slice(-32) : []
}

export const signs = (input: Pick<DevBuild, 'phase' | 'uncertain' | 'requested' | 'released' | 'quiet'
  | 'history' | 'cpu' | 'memory' | 'reserved' | 'quietSeconds'>, blocked: boolean, cancelled: boolean): DevBuild['sign'] => {
  if (input.phase === 'finished') return !input.released ? 'cleanup' : cancelled ? 'stopped' : 'finished'
  if (input.uncertain) return 'silent'
  if (input.phase === 'quarantined') return 'cleanup'
  if (input.requested) return 'stopping'
  if (input.phase === 'queued' || input.phase === 'capturing') return blocked ? 'blocked' : 'waiting'
  if (input.phase === 'cleaning') return 'cleanup'
  if ((input.cpu !== null && input.cpu > input.reserved.cpu)
    || (input.memory !== null && input.memory > input.reserved.memory)) return 'over'
  if (input.quiet) {
    const points = input.history
    const ram = points.map(s => s.memory)
    const min = Math.min(...ram)
    return input.phase === 'executing' && (input.quietSeconds ?? 0) >= 60 && points.length >= 5
      && input.cpu !== null && input.cpu < 0.05
      && points[points.length - 1]!.at - points[0]!.at >= 60_000
      && points.every(s => s.cpu < 0.05) && min > 0 && Math.max(...ram) - min < min * 0.01
      ? 'idle' : 'quiet'
  }
  return input.cpu === null ? 'unknown' : 'running'
}

export const currentAttempt = (job: BellaJob) => {
  const attempts = [...job.attempts].sort((a, b) => b.generation - a.generation)
  if (new Set(attempts.map(a => a.generation)).size !== attempts.length
    || new Set(attempts.map(a => a.id)).size !== attempts.length) throw new Error('Ambiguous attempt')
  return attempts[0]
}

export const buildReasons = (job: BellaJob): DevBuild['reasons'] => {
  const reason = job.queue_reason
  if (!reason) return []
  const results = new Map<string, DevBuild['reasons'][number]>()
  const blockers = reason.blockers.length ? reason.blockers : [{ code: reason.code, permanent: false }]
  for (const { code, permanent } of blockers) {
    const kind = code === 'waiting_for_capacity' ? 'capacity' : code === 'wrong_platform' ? 'platform'
      : code === 'machine_too_small' ? 'size' : code === 'placement_constraint' ? 'placement'
        : code === 'missing_capability' || code === 'missing_dependency' ? 'dependency'
          : code === 'external_reservation' ? 'reserved'
            : code === 'machine_paused' || code === 'machine_draining' ? 'paused' : 'other'
    results.set(kind + String(permanent), { kind, permanent })
  }
  return [...results.values()]
}
