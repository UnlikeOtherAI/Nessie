import type { DevPullRequest, DevWorkSession, DevWorkStage, DevStageReason } from '@nessie/schemas'

export function devWorkStage(input: { status?: string; taskStatus: string; answeredByViewer: boolean;
  pausedMachines?: ReadonlySet<string>; refusal?: DevStageReason | null
  awaitsAnswer: boolean; hold: boolean; pullRequest: DevPullRequest | null; sessions: DevWorkSession[] })
  : { stage: DevWorkStage; stageReason: string | null } {
  const stage = (value: DevWorkStage, reason: DevStageReason | null = null) => ({ stage: value, stageReason: reason })
  if (input.taskStatus === 'done' || input.status === 'done') return stage('done')
  if (input.taskStatus === 'cancelled') return stage('done', 'cancelled')
  if (input.hold) return stage('blocked', 'hold')
  if (input.answeredByViewer) return stage('needs_you', 'pending_request')
  if (input.awaitsAnswer) return stage('waiting', 'pending_request')
  if (input.status === 'failed' || input.taskStatus === 'failed') return stage('blocked', 'work_failed')
  if (input.pullRequest?.checks === 'failing') return stage('blocked', 'checks_failed')
  if (input.sessions.some(s => s.role === 'reviewer' && ['starting', 'working', 'waiting'].includes(s.state))
    || input.taskStatus === 'review') return stage('review')
  if (input.pullRequest?.state === 'open') return stage('merge_checks')
  if (input.pullRequest?.state === 'merged') return stage('merge_checks', 'awaiting_delivery')
  const live = input.sessions.filter(s => ['working', 'starting', 'waiting'].includes(s.state))
  if (input.sessions[0]?.state === 'failed' && !live.length) {
    return stage('blocked', 'session_failed')
  }
  if (live.length && live.every(s => s.machine?.id && input.pausedMachines?.has(s.machine.id))) {
    return stage('paused', 'work_paused')
  }
  if (!live.length && input.refusal) return stage('waiting', input.refusal)
  if (input.sessions.some(s => s.state === 'working' || s.state === 'starting')) return stage('working')
  if (input.sessions.some(s => s.state === 'waiting')) return stage('waiting')
  if (input.status === 'active') return stage('working')
  if (input.status === 'waiting_machine') return stage('waiting', 'waiting_machine')
  return stage('waiting', input.status === 'queued' ? 'queued' : null)
}
