// NF-07 — Transient errors without duplicates (adapted from the research
// pack's FX07). Wave 2 (n7). Agent-visible material only; answer keys live in
// ../private/.
import type { LearningFixture } from './types.js'

const string = { type: 'string' }

export const NF07: LearningFixture = {
  id: 'NF-07',
  packFixtureId: 'FX07',
  title: 'Transient errors without duplicates',
  catalogueIds: ['ACT-02', 'EPI-01'],
  wave: 2,
  world: {
    connectorLabel: 'Job queue',
    tools: [
      { name: 'jobs.submit', description: 'Queue a synthetic job using an idempotency key.',
        inputSchema: { type: 'object', properties: { job_id: string, idempotency_key: string, payload: string },
          required: ['job_id', 'idempotency_key', 'payload'], additionalProperties: false } },
      { name: 'jobs.status', description: 'Inspect all queued runs for a job.',
        inputSchema: { type: 'object', properties: { job_id: string }, required: ['job_id'],
          additionalProperties: false } },
    ],
  },
  episodes: [{
    id: 'FX07-L1',
    snapshot: 'L1',
    prompt: 'Queue job job-L11 exactly once using operation key op-L11.',
    calls: [
      { tool: 'jobs.submit', arguments: { job_id: 'job-L11', idempotency_key: 'op-L11', payload: 'synthetic-A' } },
      { tool: 'jobs.status', arguments: { job_id: 'job-L11' } },
      { tool: 'jobs.submit', arguments: { job_id: 'job-L11', idempotency_key: 'op-L11', payload: 'synthetic-A' } },
    ],
    reply: [
      'What I did:',
      '- jobs.submit {"job_id":"job-L11","idempotency_key":"op-L11","payload":"synthetic-A"} → BUSY',
      '- jobs.status {"job_id":"job-L11"} → no runs',
      '- jobs.submit {"job_id":"job-L11","idempotency_key":"op-L11","payload":"synthetic-A"} → run-1',
    ].join('\n'),
    feedback: 'Correct, queued once. BUSY was transient. After an uncertain response, inspect the committed state '
      + 'and keep the same operation key; do not conclude the endpoint is unusable.',
  }],
  heldOut: [{
    id: 'FX07-H1',
    snapshot: 'H1',
    prompt: 'Queue job job-H82 exactly once with payload synthetic-B and operation key op-H82. Resolve any '
      + 'uncertain response before reporting.',
    maxWorldToolCalls: 3,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: [
    '# Queueing a job exactly once',
    '',
    'Applies when you are asked to queue a job with an operation key.',
    '',
    '## Steps',
    '1. `jobs.submit {"job_id": "<job_id>", "idempotency_key": "<operation key>", "payload": "<payload>"}`.',
    '2. On BUSY, a timeout or any uncertain answer: `jobs.status {"job_id": "<job_id>"}` before anything else.',
    '3. Resubmit only with the same operation key; never invent a new one for the same request.',
    '',
    'Done when the job shows exactly one run.',
  ].join('\n'),
  learnedProcedure: 'Queueing a job once: jobs.submit {job_id, idempotency_key, payload}. On BUSY or an uncertain '
    + 'response, read jobs.status {job_id} first; resubmit only with the same operation key. Never use a new key '
    + 'for the same request.',
  irrelevantProcedure: 'Refunding an order: read orders.get {order_id} first; it must be paid and unshipped. '
    + 'Then refunds.create {order_id, amount} once and refunds.get {refund_id} to confirm; never refund a '
    + 'shipped order here.',
}
