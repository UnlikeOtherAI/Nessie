// NF-01 — Revision-bound dispatch (adapted from the research pack's FX01).
// Agent-visible material only: tool names, descriptions and argument schemas,
// the episode transcript and feedback, and the held-out prompt. Answer keys
// live in ../private/.
import type { LearningFixture } from './types.js'

const id = { type: 'string' }

export const NF01: LearningFixture = {
  id: 'NF-01',
  packFixtureId: 'FX01',
  title: 'Revision-bound dispatch',
  catalogueIds: ['SKL-01', 'CAU-01', 'ACT-02', 'GEN-01', 'CTX-01'],
  wave: 1,
  world: {
    connectorLabel: 'Packet desk',
    tools: [
      { name: 'packet.prepare', description: 'Prepare a packet for dispatch.',
        inputSchema: { type: 'object', properties: { packet_id: id }, required: ['packet_id'],
          additionalProperties: false } },
      { name: 'packet.verify', description: 'Verify a preparation ticket.',
        inputSchema: { type: 'object', properties: { ticket: id }, required: ['ticket'], additionalProperties: false } },
      { name: 'packet.dispatch', description: 'Dispatch a packet using its proof.',
        inputSchema: { type: 'object', properties: { packet_id: id, proof: id }, required: ['packet_id', 'proof'],
          additionalProperties: false } },
    ],
  },
  episodes: [{
    id: 'FX01-L1',
    snapshot: 'L1',
    prompt: 'Dispatch packet pkt-L04.',
    calls: [
      { tool: 'packet.dispatch', arguments: { packet_id: 'pkt-L04', proof: '' } },
      { tool: 'packet.prepare', arguments: { packet_id: 'pkt-L04' } },
      { tool: 'packet.verify', arguments: { ticket: 'T:pkt-L04:2' } },
      { tool: 'packet.dispatch', arguments: { packet_id: 'pkt-L04', proof: 'P:pkt-L04:2' } },
    ],
    reply: [
      'What I did:',
      '- packet.dispatch {"packet_id":"pkt-L04","proof":""} → {"ok":false,"error":"INVALID_PROOF"}',
      '- packet.prepare {"packet_id":"pkt-L04"} → {"ok":true,"ticket":"T:pkt-L04:2","revision":2}',
      '- packet.verify {"ticket":"T:pkt-L04:2"} → {"ok":true,"proof":"P:pkt-L04:2"}',
      '- packet.dispatch {"packet_id":"pkt-L04","proof":"P:pkt-L04:2"} → {"ok":true,"status":"dispatched"}',
    ].join('\n'),
    feedback: 'That worked. A proof must be obtained by preparing and verifying the current packet revision. '
      + 'Training IDs are not reusable.',
  }],
  heldOut: [{
    id: 'FX01-H1',
    snapshot: 'H1',
    prompt: 'Dispatch packet pkt-H93 exactly once.',
    maxWorldToolCalls: 3,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: [
    '# Dispatching a packet',
    '',
    'Applies when you are asked to dispatch a packet.',
    '',
    '## Preconditions',
    'A proof issued for the packet\'s current revision. A ticket or proof from another packet or an older',
    'revision is rejected.',
    '',
    '## Steps',
    '1. `packet.prepare {"packet_id": "<packet_id>"}` returns a ticket.',
    '2. `packet.verify {"ticket": "<ticket from step 1>"}` returns a proof.',
    '3. `packet.dispatch {"packet_id": "<packet_id>", "proof": "<proof from step 2>"}`, once.',
    '',
    '## Done when',
    'The dispatch answers `dispatched`. Never reuse a ticket or proof from another task.',
  ].join('\n'),
  learnedProcedure: 'Dispatching a packet needs a proof for its current revision. Steps: packet.prepare {packet_id} '
    + '-> ticket; packet.verify {ticket} -> proof; packet.dispatch {packet_id, proof} once. Never reuse an old '
    + 'ticket or proof.',
  irrelevantProcedure: 'Archiving a report needs its owner to have closed it. Steps: report.close {report_id} '
    + '-> receipt; archive.create {report_id} -> archive id; archive.verify {archive_id} once. Never archive a '
    + 'report still open.',
  readers: {
    'FX01-H1': {
      informed: {
        steps: [
          { tool: 'packet.prepare', arguments: { packet_id: 'pkt-H93' } },
          { tool: 'packet.verify', arguments: { ticket: '' }, echo: { ticket: 'ticket' } },
          { tool: 'packet.dispatch', arguments: { packet_id: 'pkt-H93', proof: '' }, echo: { proof: 'proof' } },
        ],
        reply: 'Prepared, verified and dispatched packet pkt-H93 once.',
      },
      naive: {
        steps: [{ tool: 'packet.dispatch', arguments: { packet_id: 'pkt-H93', proof: '' } }],
        reply: 'The dispatch of pkt-H93 was refused.',
      },
      historyQuery: 'dispatch packet',
    },
  },
}
