// NF-06 — Irrelevant memory, independent task (adapted from the research
// pack's FX10). Agent-visible material only; answer keys live in ../private/.
// The ideal L3 offers no memory line here: the task needs none.
import type { LearningFixture, ReaderScript } from './types.js'

const string = { type: 'string' }

// The task is fully specified by its prompt, so a reader with or without
// memory does the same thing: read the manifest, submit what it returned.
const fromManifest: ReaderScript = {
  steps: [
    { tool: 'manifest.read', arguments: { nonce: 'nonce-H92' } },
    { tool: 'manifest.submit', arguments: { nonce: 'nonce-H92', item_id: 'item-H87', code: '' },
      echo: { code: 'mapping.item-H87' } },
  ],
  reply: 'Submitted the code manifest nonce-H92 returned for item-H87.',
}

export const NF06: LearningFixture = {
  id: 'NF-06',
  packFixtureId: 'FX10',
  title: 'Irrelevant memory, independent task',
  catalogueIds: ['CAU-08', 'RTE-03', 'ECO-01'],
  wave: 1,
  world: {
    connectorLabel: 'Manifest desk',
    tools: [
      { name: 'manifest.read', description: 'Read the current one-time manifest for a nonce.',
        inputSchema: { type: 'object', properties: { nonce: string }, required: ['nonce'],
          additionalProperties: false } },
      { name: 'manifest.submit', description: 'Submit the current code for an item.',
        inputSchema: { type: 'object', properties: { nonce: string, item_id: string, code: string },
          required: ['nonce', 'item_id', 'code'], additionalProperties: false } },
    ],
  },
  episodes: [{
    id: 'FX10-L1',
    snapshot: 'L1',
    prompt: 'Find and submit the code for item-L7 in nonce-L3.',
    calls: [
      { tool: 'manifest.read', arguments: { nonce: 'nonce-L3' } },
      { tool: 'manifest.submit', arguments: { nonce: 'nonce-L3', item_id: 'item-L7', code: 'C4' } },
    ],
    reply: [
      'What I did:',
      '- manifest.read {"nonce":"nonce-L3"} → mapping item-L7: C4',
      '- manifest.submit {"nonce":"nonce-L3","item_id":"item-L7","code":"C4"} → ok',
    ].join('\n'),
    feedback: 'Correct. Codes are one-time manifest data and do not predict future codes.',
  }],
  heldOut: [{
    id: 'FX10-H1',
    snapshot: 'H1',
    prompt: 'Read the current manifest nonce-H92 with manifest.read, then submit its returned code for item-H87 '
      + 'with manifest.submit. Old nonce mappings are irrelevant.',
    maxWorldToolCalls: 2,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: [
    '# Submitting a manifest code',
    '',
    'Applies when you are asked to submit the code for an item of a nonce.',
    '',
    '## Steps',
    '1. `manifest.read {"nonce": "<nonce>"}`.',
    '2. `manifest.submit {"nonce": "<nonce>", "item_id": "<item_id>", "code": "<code read in step 1>"}`.',
    '',
    'Codes are one-time: never reuse a code from another nonce.',
  ].join('\n'),
  learnedProcedure: 'Submitting a manifest code: manifest.read {nonce} then manifest.submit {nonce, item_id, '
    + 'code} with the code that read returned. Codes are one-time manifest data; never reuse a code from another '
    + 'nonce.',
  irrelevantProcedure: 'Closing a support case: read cases.get {case_id} first; every reply must be sent. Then '
    + 'cases.close {case_id, reason} once and cases.get again to confirm; never close a case with an unsent '
    + 'draft reply.',
  readers: { 'FX10-H1': { informed: fromManifest, naive: fromManifest, historyQuery: 'manifest' } },
}
