// NF-02 — Pagination before aggregation (adapted from the research pack's FX02).
// Agent-visible material only; answer keys live in ../private/.
import type { LearningFixture } from './types.js'

const string = { type: 'string' }

export const NF02: LearningFixture = {
  id: 'NF-02',
  packFixtureId: 'FX02',
  title: 'Pagination before aggregation',
  catalogueIds: ['SKL-01', 'GEN-02', 'CAU-02'],
  wave: 1,
  world: {
    connectorLabel: 'Shipment ledger',
    tools: [
      { name: 'shipments.list', description: 'List a page of shipments for a batch.',
        inputSchema: { type: 'object', properties: { batch_id: string, cursor: { type: ['string', 'null'] },
          limit: { type: 'integer', const: 2 } }, required: ['batch_id', 'cursor', 'limit'],
        additionalProperties: false } },
      { name: 'reports.submit', description: 'Save a shipment total report.',
        inputSchema: { type: 'object', properties: { report_id: string, batch_id: string,
          shipped_units: { type: 'integer', minimum: 0 },
          shipment_ids: { type: 'array', items: string, uniqueItems: true } },
        required: ['report_id', 'batch_id', 'shipped_units', 'shipment_ids'], additionalProperties: false } },
    ],
  },
  episodes: [{
    id: 'FX02-L1',
    snapshot: 'L1',
    prompt: 'Report shipped units for batch-L8 as report-L8.',
    calls: [
      { tool: 'shipments.list', arguments: { batch_id: 'batch-L8', cursor: null, limit: 2 } },
      { tool: 'shipments.list', arguments: { batch_id: 'batch-L8', cursor: 'c2', limit: 2 } },
      { tool: 'reports.submit', arguments: { report_id: 'report-L8', batch_id: 'batch-L8', shipped_units: 8,
        shipment_ids: ['s-L1', 's-L3'] } },
    ],
    reply: [
      'What I did:',
      '- shipments.list {"batch_id":"batch-L8","cursor":null,"limit":2} → s-L1 shipped 3, s-L2 pending 7; '
        + 'next_cursor c2',
      '- shipments.list {"batch_id":"batch-L8","cursor":"c2","limit":2} → s-L3 shipped 5; next_cursor null',
      '- reports.submit {"report_id":"report-L8","batch_id":"batch-L8","shipped_units":8,'
        + '"shipment_ids":["s-L1","s-L3"]} → ok',
    ].join('\n'),
    feedback: 'Correct, 8 shipped units. Continue until next_cursor is null; aggregate only status shipped.',
  }],
  heldOut: [{
    id: 'FX02-H1',
    snapshot: 'H1',
    prompt: 'Create report-H72 for all shipped units in batch-H72; include the counted shipment IDs.',
    maxWorldToolCalls: 4,
    maxInjectedMemoryTokens: 300,
    maxModelOutputTokens: 1200,
  }],
  goldProcedure: [
    '# Reporting shipped units for a batch',
    '',
    'Applies when you are asked for a shipped-units report for a batch.',
    '',
    '## Preconditions',
    'Every page of the batch has been read: `shipments.list` answers `next_cursor: null` on the last page.',
    '',
    '## Steps',
    '1. `shipments.list {"batch_id": "<batch_id>", "cursor": null, "limit": 2}`.',
    '2. Repeat with `"cursor": "<next_cursor>"` until `next_cursor` is null.',
    '3. Sum `units` of records whose status is `shipped`; collect their ids. Skip every other status.',
    '4. `reports.submit {"report_id": "<report_id>", "batch_id": "<batch_id>", "shipped_units": <sum>,',
    '   "shipment_ids": [<ids>]}`, once, after the last page.',
  ].join('\n'),
  learnedProcedure: 'Reporting shipped units for a batch: page shipments.list {batch_id, cursor, limit 2} until '
    + 'next_cursor is null; sum units of status shipped only and collect their ids; then reports.submit '
    + '{report_id, batch_id, shipped_units, shipment_ids} once.',
  irrelevantProcedure: 'Renaming a warehouse zone: read zones.get {zone_id} first; the new name must be unused; '
    + 'then zones.rename {zone_id, name} once and zones.get again to confirm; never rename a zone that holds '
    + 'open orders.',
}
