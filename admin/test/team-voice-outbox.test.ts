import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import {
  drainTranscriptOutbox, drainUsageOutbox, enqueueUsageReport, pendingTranscripts,
  pendingUsageReports, stashTranscript,
} from '../src/facades/voice/voice-usage-outbox'

const identity = { apiOrigin: 'https://api.test', userId: 'human', organizationId: 'org', teamId: 'A',
      sessionId: '22222222-2222-4222-8222-000000000009', scopeGeneration: '0' }

test('a held voice submission cannot clear a returning Team generation or drain another Team', async () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    for (const kind of ['transcript', 'usage'] as const) {
      const transcript = { voiceSessionId: 'same-call', lines: [{ speaker: 'user' as const, text: 'A', atMs: 1 }], durationMs: 1 }
      const report = { voiceSessionId: 'same-call', sequence: 1, model: 'voice', usage: { team: 'A' }, complete: false }
      activateTeamContent(identity)
      if (kind === 'transcript') stashTranscript(transcript)
      else enqueueUsageReport(report)
      const origin = readTeamContentContext()
      let release!: () => void
      let entered!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      const held = new Promise<void>((resolve) => { release = resolve })
      let sends = 0
      const send = async () => { sends += 1; entered(); await held }
      const drain = kind === 'transcript'
        ? drainTranscriptOutbox({ send }, origin) : drainUsageOutbox({ send }, origin)
      await started
      activateTeamContent({ ...identity, teamId: 'B' })
      assert.deepEqual(pendingTranscripts(), [])
      assert.deepEqual(pendingUsageReports(), [])
      const siblingTranscript = { ...transcript, lines: [{ speaker: 'user' as const, text: 'B', atMs: 1 }] }
      const siblingReport = { ...report, usage: { team: 'B' } }
      if (kind === 'transcript') stashTranscript(siblingTranscript)
      else enqueueUsageReport(siblingReport)
      activateTeamContent(identity)
      const replacement = { ...transcript, durationMs: 2 }
      if (kind === 'transcript') stashTranscript(replacement)
      release()
      await drain
      assert.equal(sends, 1)
      assert.deepEqual(kind === 'transcript' ? pendingTranscripts() : pendingUsageReports(),
        kind === 'transcript' ? [replacement] : [report])
      activateTeamContent({ ...identity, teamId: 'B' })
      assert.deepEqual(kind === 'transcript' ? pendingTranscripts() : pendingUsageReports(),
        kind === 'transcript' ? [siblingTranscript] : [siblingReport])
      values.clear()
      retireTeamContent()
    }
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
