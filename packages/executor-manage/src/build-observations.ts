import type { BellaJob, DevBuild } from '@nessie/schemas'

type Observation = { at: number; cpuMs: number; memory: number; step: number | null }
type History = DevBuild['history']

/** A bounded, per-process observation window. A cold reader has no evidence yet.
 * Count independent worker contacts only, reset across gaps, counter resets and steps. */
export class BuildObservations {
  private readonly readings = new Map<string, { last: Observation; history: History }>()
  sample(key: string, next: Observation | null): History {
    const previous = this.readings.get(key)
    if (!next) { this.readings.delete(key); return [] }
    if (previous && previous.last.at === next.at) return previous.history
    const delta = previous && next.at - previous.last.at
    const history = previous && delta && delta > 0 && delta <= 15_000
      && previous.last.cpuMs <= next.cpuMs && previous.last.step === next.step
      ? [...previous.history.filter(s => next.at - s.at <= 75_000), {
        at: next.at, cpu: (next.cpuMs - previous.last.cpuMs) / delta, memory: next.memory,
      }].slice(-32) : []
    this.readings.delete(key)
    if (this.readings.size >= 2048) this.readings.delete(this.readings.keys().next().value!)
    this.readings.set(key, { last: next, history })
    return history
  }
}

export const signs = (input: Pick<DevBuild, 'phase' | 'uncertain' | 'requested' | 'released' | 'quiet'
  | 'history' | 'cpu' | 'memory' | 'reserved'>, blocked: boolean, cancelled: boolean): DevBuild['sign'] => {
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
    return input.phase === 'executing' && points.length >= 5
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
          : code === 'machine_paused' || code === 'machine_draining' ? 'paused' : 'other'
    results.set(kind + String(permanent), { kind, permanent })
  }
  return [...results.values()]
}
