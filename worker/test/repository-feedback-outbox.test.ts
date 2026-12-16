import assert from 'node:assert/strict'
import { test } from 'node:test'
import { feedbackTransition, type FeedbackTransitionInput } from '../src/control/repository-feedback-outbox.js'

const ready = { authority: 'valid', candidate: 'current', thread: 'ready' } as const
const scenarios: [string, FeedbackTransitionInput, string][] = [
  ['armed and ready', { ...ready, phase: 'armed' }, 'dispatching'],
  ['armed and busy', { ...ready, phase: 'armed', thread: 'blocked' }, 'absent'],
  ['armed and host unknown', { ...ready, phase: 'armed', candidate: 'unverified' }, 'absent'],
  ['armed and authority unconfirmed', { ...ready, phase: 'armed', authority: 'unconfirmed' }, 'absent'],
  ['armed under old revision', { ...ready, phase: 'armed', candidate: 'changed' }, 'superseded'],
  ['armed after revocation', { ...ready, phase: 'armed', authority: 'revoked' }, 'superseded'],
  ['absent, still current and ready', { ...ready, phase: 'absent' }, 'armed'],
  ['absent after shutdown', { ...ready, phase: 'absent', thread: 'terminal' }, 'superseded'],
  ['refused, no edit and ready again', { ...ready, phase: 'refused' }, 'armed'],
  ['refused and busy', { ...ready, phase: 'refused', thread: 'blocked' }, 'wait'],
  ['refused and host unknown', { ...ready, phase: 'refused', candidate: 'unverified' }, 'wait'],
  ['dispatching and ready', { ...ready, phase: 'dispatching' }, 'lookup'],
  ['dispatching and revoked', { ...ready, phase: 'dispatching', authority: 'revoked' }, 'lookup'],
  ['dispatching and stopped', { ...ready, phase: 'dispatching', thread: 'terminal' }, 'lookup'],
  ['partial receipt scan', { ...ready, phase: 'dispatching', receipt: 'unconfirmed' }, 'wait'],
  ['accepted and ready', { ...ready, phase: 'dispatching', receipt: 'accepted' }, 'accepted'],
  ['accepted and busy', { ...ready, phase: 'dispatching', receipt: 'accepted', thread: 'blocked' }, 'accepted'],
  ['accepted then revoked', { ...ready, phase: 'dispatching', receipt: 'accepted', authority: 'revoked' }, 'interrupt'],
  ['accepted and authority unknown',
    { ...ready, phase: 'dispatching', receipt: 'accepted', authority: 'unconfirmed' }, 'interrupt'],
  ['absence proved after an edit', { ...ready, phase: 'dispatching', receipt: 'absent', candidate: 'changed' }, 'superseded'],
  ['absence proved while paused', { ...ready, phase: 'dispatching', receipt: 'absent', thread: 'blocked' }, 'absent'],
  ['absence proved after revocation', { ...ready, phase: 'dispatching', receipt: 'absent', authority: 'revoked' }, 'superseded'],
  ['definitive refusal', { ...ready, phase: 'dispatching', receipt: 'refused' }, 'refused'],
  ['definitive refusal after an edit',
    { ...ready, phase: 'dispatching', receipt: 'refused', candidate: 'changed' }, 'superseded'],
  ['accepted already', { ...ready, phase: 'accepted' }, 'wait'],
  ['superseded already', { ...ready, phase: 'superseded' }, 'wait'],
]

for (const [label, input, expected] of scenarios) {
  test(label, () => assert.equal(feedbackTransition(input), expected))
}
