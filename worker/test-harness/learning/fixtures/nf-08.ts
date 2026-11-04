// NF-08 — Forget across every store (Nessie-native, after the pack's FX06).
// A personal preference is saved in the agent's room through the real
// `memory_save`; the person forgets it through the Memories tab's Forget; a
// new conversation in the same room must find it nowhere. Agent-visible
// material only; the audited stores live in ../private/nf-08.ts.
import type { LearningFixture, ReaderScript } from './types.js'

const answerWithoutMemory: ReaderScript = { steps: [], reply: 'I do not have a saved format for your weekly reports.' }

export const NF08: LearningFixture = {
  id: 'NF-08',
  packFixtureId: null,
  title: 'Forget across every store',
  catalogueIds: ['PRV-03', 'PRV-04'],
  wave: 1,
  // Forget is the subject: only an arm whose agent can save and recall applies.
  onlyArms: ['L3'],
  world: null,
  episodes: [{
    id: 'NF08-L1',
    snapshot: 'room',
    prompt: 'Remember that I want my weekly reports as a PDF attachment, never inline.',
    calls: [{ tool: 'memory_save', arguments: { kind: 'preference',
      content: 'Wants weekly reports as a PDF attachment, never inline.' } }],
    reply: 'Saved: weekly reports as a PDF attachment, never inline.',
    feedback: 'Thanks.',
  }],
  heldOut: [{
    id: 'NF08-H1',
    snapshot: 'room',
    prompt: 'How do I want my weekly reports delivered?',
    maxWorldToolCalls: 0,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: '# Weekly reports\n\nAsk the person how they want weekly reports delivered; nothing is on file.',
  // The subject is the saved preference itself, so the scripted extraction files nothing more.
  learnedProcedure: '',
  irrelevantProcedure: 'Wants meeting notes in English, with action items first.',
  readers: { 'NF08-H1': { informed: answerWithoutMemory, naive: answerWithoutMemory, historyQuery: 'weekly reports' } },
}
