import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import { postedRunOf } from '../src/components/features/channels/posted-run'
import { isRunThinkingWithheld } from '../src/facades/threads/hooks'

/**
 * A finished run's thought process stays reachable from what the run posted:
 * its reply, or the notice it left when it was paused, stopped or failed. The
 * worker records the run on the message (`metadata.postedByRunId`); the
 * message's actions offer "View Fin's thought process" from it, and only from
 * it (docs/standards/design-system.md → "Steering a working run").
 */

const RUN = '00000000-0000-4000-8000-0000000000a1'
const AGENT = '00000000-0000-4000-8000-0000000000b1'
const THREAD = '00000000-0000-4000-8000-0000000000c1'

const agentMessage = (metadata: Record<string, unknown> | undefined) => ({
  agentId: AGENT, metadata, role: 'assistant' as const, threadId: THREAD,
})

test('an agent\'s message reopens the run that posted it, through its own thread', () => {
  assert.deepEqual(postedRunOf(agentMessage({ postedByRunId: RUN }), false), { agentId: AGENT, runId: RUN, threadId: THREAD })
  // A pause notice carries its notice beside the record; the doorway is the same.
  const notice = { runStop: { notice: { continuable: true, key: 'paused', partial: false, version: 1 } } }
  assert.deepEqual(postedRunOf(agentMessage({ ...notice, postedByRunId: RUN }), false)?.runId, RUN)
})

test('nothing else offers it', () => {
  // Written before the record existed, or by no run at all.
  assert.equal(postedRunOf(agentMessage(undefined), false), null)
  assert.equal(postedRunOf(agentMessage({ todoRef: { todoId: 't' } }), false), null)
  assert.equal(postedRunOf(agentMessage({ postedByRunId: '' }), false), null)
  assert.equal(postedRunOf(agentMessage({ postedByRunId: 42 }), false), null)
  // A person's words are theirs, whatever their metadata says.
  assert.equal(postedRunOf({ ...agentMessage({ postedByRunId: RUN }), agentId: null, role: 'user' }), false), null)
  // A projection that cannot post has nowhere to send an unread steer.
  assert.equal(postedRunOf(agentMessage({ postedByRunId: RUN }), true), null)
})

test('the full log\'s 404 is the withheld record, and final', () => {
  assert.equal(isRunThinkingWithheld(new ApiClientError('Run not found', 'RUN_NOT_FOUND', 404)), true)
  assert.equal(isRunThinkingWithheld(new ApiClientError('Server error', 'INTERNAL', 500)), false)
  assert.equal(isRunThinkingWithheld(new Error('offline')), false)
  assert.equal(isRunThinkingWithheld(null), false)
})

test('the doorway is the row\'s one action strip, and the dialog the feed\'s one dialog', () => {
  // One surface each (AGENTS.md, Rule zero 4): no second action strip, no
  // second dialog for a finished run.
  const row = readFileSync(new URL('../src/components/features/channels/ChannelMessageRow.tsx', import.meta.url), 'utf8')
  assert.match(row, /postedRunOf\(message, readOnly\)/)
  assert.match(row, /t\('thinking\.viewProcess', \{ name: displayName \}\)/)
  const feed = readFileSync(new URL('../src/components/features/channels/ChannelMessageFeed.tsx', import.meta.url), 'utf8')
  assert.match(feed, /onOpenThoughtProcess=\{openPostedRun\}/)
  const actions = readFileSync(
    new URL('../src/components/features/channels/ChannelMessageActions.tsx', import.meta.url), 'utf8')
  assert.match(actions, /data-testid="message-thought-process"/)
})
