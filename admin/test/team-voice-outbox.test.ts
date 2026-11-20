import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import {
  assertUsageOutboxReadable, drainTranscriptOutbox, drainUsageOutbox, enqueueUsageReport, pendingTranscripts,
  holdLiveTranscript, pendingUsageReports, stashTranscript,
} from '../src/facades/voice/voice-usage-outbox'

const identity = { apiOrigin: 'https://api.test', userId: 'human', organizationId: 'org', teamId: 'A' }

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
      const report = { voiceSessionId: 'same-call', ledgerSessionId: 'ledger-A',
        sequence: 1, model: 'voice', usage: { team: 'A' }, complete: false }
      activateTeamContent(identity)
      if (kind === 'transcript') stashTranscript(transcript)
      else enqueueUsageReport(report)
      const origin = readTeamContentContext()
      let release!: () => void
      let entered!: () => void
      const started = new Promise<void>((resolve) => { entered = resolve })
      const held = new Promise<void>((resolve) => { release = resolve })
      let sends = 0
      const send = async () => { sends += 1; entered(); await held; return { acceptedSequence: 1, complete: false } }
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

test('a rejected old call remains queued while a newer call drains', async () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    activateTeamContent(identity)
    const old = { voiceSessionId: 'old', ledgerSessionId: 'old-ledger', sequence: 1,
      model: 'voice', usage: { promptTokens: 4 }, complete: false }
    const newer = { ...old, voiceSessionId: 'new', ledgerSessionId: 'new-ledger' }
    enqueueUsageReport(old)
    enqueueUsageReport(newer)
    const sent: string[] = []
    await drainUsageOutbox({ send: async (report) => {
      sent.push(report.voiceSessionId)
      if (report.voiceSessionId === 'old') throw { status: 403 }
      return { acceptedSequence: report.sequence, complete: report.complete }
    } })
    assert.deepEqual(sent, ['new', 'old'])
    assert.deepEqual(pendingUsageReports().map((report) => [report.voiceSessionId, report.failureStatus]),
      [['old', 403]])
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('storage quota refusal is returned to the call instead of claiming a durable enqueue', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: () => null,
    setItem: () => { throw new Error('quota') },
  } } })
  try {
    activateTeamContent(identity)
    assert.equal(enqueueUsageReport({ voiceSessionId: 'call', ledgerSessionId: 'ledger',
      sequence: 1, model: 'voice', usage: null, complete: true }), false)
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a corrupt persisted usage queue blocks new calls without overwriting saved evidence', () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    activateTeamContent(identity)
    const key = 'nessie.voice.usage-outbox'
    // The scoped key is discovered by an initial enqueue, then corrupted as
    // it might be after a partial browser-profile restore.
    assert.equal(enqueueUsageReport({ voiceSessionId: 'old', ledgerSessionId: 'ledger',
      sequence: 1, model: 'voice', usage: null, complete: true }), true)
    const scoped = [...values.keys()].find((candidate) => candidate.includes(key))
    assert.ok(scoped)
    values.set(scoped, '{corrupt')
    assert.throws(() => assertUsageOutboxReadable(), /Saved call usage could not be read/)
    assert.throws(() => enqueueUsageReport({ voiceSessionId: 'new', ledgerSessionId: 'ledger-2',
      sequence: 1, model: 'voice', usage: null, complete: true }))
    assert.equal(values.get(scoped), '{corrupt')
    values.set(scoped, '')
    assert.throws(() => assertUsageOutboxReadable(), /Saved call usage could not be read/)
    assert.equal(values.get(scoped), '')
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('unacknowledged responses retain the exact queued report until real acceptance', async () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    activateTeamContent(identity)
    const report = { voiceSessionId: 'call', sequence: 2, model: 'voice', usage: null, complete: true }
    enqueueUsageReport(report)
    for (const response of [undefined, {}, { acceptedSequence: 1, complete: true },
      { acceptedSequence: 2, complete: false }]) {
      await drainUsageOutbox({ send: async () => response as never })
      assert.deepEqual(pendingUsageReports(), [report])
    }
    await drainUsageOutbox({ send: async () => ({ acceptedSequence: 2, complete: true }) })
    assert.deepEqual(pendingUsageReports(), [])
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('transcript replay waits for its own usage and retains retryable responses', async () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    activateTeamContent(identity)
    const a = { voiceSessionId: 'A', durationMs: 1, lines: [{ speaker: 'user' as const, text: 'hello', atMs: 0 }] }
    stashTranscript(a)
    stashTranscript({ ...a, voiceSessionId: 'B' })
    const release = holdLiveTranscript(readTeamContentContext(), 'A')
    const sent: string[] = []
    await drainTranscriptOutbox({ send: async entry => { sent.push(entry.voiceSessionId) } })
    assert.deepEqual(sent, ['B'])
    assert.deepEqual(pendingTranscripts(), [a])
    release()
    enqueueUsageReport({ voiceSessionId: 'A', sequence: 1, complete: true, model: 'voice', usage: null })
    await drainUsageOutbox({ send: async () => { throw { status: 409 } } })
    await drainTranscriptOutbox({ send: async entry => { sent.push(entry.voiceSessionId) } })
    assert.deepEqual(sent, ['B'])
    assert.equal(pendingUsageReports()[0]?.deliveryState, undefined)
    await drainUsageOutbox({ send: async () => ({ acceptedSequence: 1, complete: true }) })
    for (const status of [409, 429]) {
      await drainTranscriptOutbox({ send: async () => { throw { status } } })
      assert.deepEqual(pendingTranscripts(), [a])
    }
    await drainTranscriptOutbox({ send: async () => { throw { status: 409, code: 'VOICE_TRANSCRIPT_ALREADY_RECORDED' } } })
    assert.deepEqual(pendingTranscripts(), [])
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
