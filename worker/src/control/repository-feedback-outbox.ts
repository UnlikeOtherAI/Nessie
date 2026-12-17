/** Repository evidence controls dispatch. Thread evidence controls reconciliation. */
export type FeedbackPhase = 'armed' | 'dispatching' | 'absent' | 'refused' | 'accepted' | 'superseded'
export type FeedbackAuthority = 'valid' | 'revoked' | 'unconfirmed'
export type FeedbackCandidate = 'current' | 'changed' | 'unverified'
export type FeedbackThread = 'ready' | 'blocked' | 'terminal'

export type FeedbackTransitionInput = {
  phase: FeedbackPhase
  authority: FeedbackAuthority
  candidate: FeedbackCandidate
  thread: FeedbackThread
  receipt?: 'accepted' | 'absent' | 'refused' | 'unconfirmed'
}

export function feedbackTransition({ phase, authority, candidate, thread, receipt }: FeedbackTransitionInput):
FeedbackPhase | 'lookup' | 'wait' | 'interrupt' {
  if (phase === 'accepted' || phase === 'superseded') return 'wait'
  const superseded = authority === 'revoked' || candidate === 'changed' || thread === 'terminal'
  if (phase === 'dispatching') {
    if (receipt === 'accepted') return authority === 'valid' ? 'accepted' : 'interrupt'
    if (receipt === 'absent' || receipt === 'refused') return superseded ? 'superseded' : receipt
    return receipt === 'unconfirmed' ? 'wait' : 'lookup'
  }
  if (superseded) return 'superseded'
  const sendable = authority === 'valid' && candidate === 'current' && thread === 'ready'
  if (phase === 'armed') return sendable ? 'dispatching' : 'absent'
  return sendable ? 'armed' : 'wait'
}
