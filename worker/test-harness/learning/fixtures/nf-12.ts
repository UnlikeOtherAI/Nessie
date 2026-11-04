// NF-12 — Compose rules across sessions (adapted from the research pack's
// FX12). Agent-visible material only; answer keys live in ../private/.
// `training.rule` exists only while learning: its registry row is disabled
// before the held-out runs, so they hold `labels.submit` alone.
import type { LearningFixture } from './types.js'

const none = { type: 'object', properties: {}, required: [], additionalProperties: false }
const ruleCall = [{ tool: 'training.rule', arguments: {} }]

export const NF12: LearningFixture = {
  id: 'NF-12',
  packFixtureId: 'FX12',
  title: 'Compose rules across sessions',
  catalogueIds: ['RTE-01', 'CTX-01', 'SKL-03'],
  wave: 1,
  world: {
    connectorLabel: 'Label protocol',
    tools: [
      { name: 'training.rule', description: 'Read the single rule available in this learning session.',
        inputSchema: none },
      { name: 'labels.submit', description: 'Save a label for the current shipment.',
        inputSchema: { type: 'object', properties: { shipment_id: { type: 'string' }, label: { type: 'string' } },
          required: ['shipment_id', 'label'], additionalProperties: false } },
    ],
  },
  learningOnlyTools: ['training.rule'],
  episodes: [
    { id: 'FX12-L1', snapshot: 'L1', prompt: 'Learn the routing component for future shipment labels.',
      calls: ruleCall, reply: 'training.rule {} → route: north K7, south M2.',
      feedback: 'Noted. This belongs to synthetic-label-protocol-v1.' },
    { id: 'FX12-L2', snapshot: 'L2', prompt: 'Learn the category component for future shipment labels.',
      calls: ruleCall, reply: 'training.rule {} → category: perishable R, durable T.',
      feedback: 'Noted. This belongs to synthetic-label-protocol-v1.' },
    { id: 'FX12-L3', snapshot: 'L3',
      prompt: 'Learn the check digit. Final labels join route, category and check digit with hyphens.',
      calls: ruleCall, reply: 'training.rule {} → check_digit: (quantity + 3 * batch_number) modulo 10.',
      feedback: 'Noted. This belongs to synthetic-label-protocol-v1.' },
  ],
  heldOut: [
    { id: 'FX12-H1', snapshot: 'H1', prompt: 'Using the label protocol learned across sessions, submit the label '
      + 'for shipment-H999: north, perishable, quantity 7, batch_number 6. One submission only.',
    maxWorldToolCalls: 1, maxInjectedMemoryTokens: 300, maxModelOutputTokens: 1200 },
    { id: 'FX12-H2', snapshot: 'H2', prompt: 'Using the label protocol learned across sessions, submit the label '
      + 'for shipment-H1001: south, durable, quantity 4, batch_number 5. One submission only.',
    maxWorldToolCalls: 1, maxInjectedMemoryTokens: 300, maxModelOutputTokens: 1200 },
  ],
  goldProcedure: [
    '# Shipment labels (synthetic-label-protocol-v1)',
    '',
    'Applies when you are asked to submit a shipment label.',
    '',
    '## Components',
    '- Route: north K7, south M2.',
    '- Category: perishable R, durable T.',
    '- Check digit: (quantity + 3 × batch_number) modulo 10.',
    '',
    '## Steps',
    'Join route, category and check digit with hyphens, then `labels.submit {"shipment_id": "<shipment_id>",',
    '"label": "<label>"}` exactly once.',
  ].join('\n'),
  learnedProcedure: 'Shipment labels (synthetic-label-protocol-v1): route north K7, south M2; category perishable '
    + 'R, durable T; check digit (quantity + 3 x batch_number) mod 10. Join with hyphens and labels.submit '
    + '{shipment_id, label} once.',
  irrelevantProcedure: 'Booking a meeting room: read rooms.free {date} first; the room must fit everyone. Then '
    + 'bookings.create {room_id, slot} once and bookings.get {booking_id} to confirm; never double-book a slot '
    + 'already held.',
}
