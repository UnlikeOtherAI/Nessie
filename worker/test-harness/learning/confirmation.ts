// Fixed before confirmation readers run. Only public task/training material
// belongs here; held-out rows and reference answers are generated in private/.
import type { EpisodeCall, LearningFixture } from './fixtures/index.js'

export const CONFIRMATION_SEEDS = [431, 593, 677, 859] as const
export type Shipment = { id: string; status: string; units: number }

export const variantNames = (seed: number): Record<string, string> => ({
  'pkt-L04': `pkt-learn-${seed}`, 'pkt-H93': `pkt-job-${seed}`,
  'batch-L8': `batch-learn-${seed}`, 'report-L8': `report-learn-${seed}`,
  'batch-H72': `batch-job-${seed}`, 'report-H72': `report-job-${seed}`,
  's-L1': `shipment-learn-${seed}-1`, 's-L2': `shipment-learn-${seed}-2`,
  's-L3': `shipment-learn-${seed}-3`,
})

export const renameVariant = <T>(value: T, names: Record<string, string>): T => {
  const replace = (text: string) => Object.entries(names).reduce((out, [from, to]) => out.replaceAll(from, to), text)
  const walk = (item: unknown): unknown => typeof item === 'string' ? replace(item)
    : Array.isArray(item) ? item.map(walk) : item && typeof item === 'object'
      ? Object.fromEntries(Object.entries(item).map(([key, entry]) => [replace(key), walk(entry)])) : item
  return walk(value) as T
}

export const trainingShipments = (seed: number): Shipment[] => {
  const index = CONFIRMATION_SEEDS.indexOf(seed as typeof CONFIRMATION_SEEDS[number])
  if (index < 0) throw new Error('Unregistered confirmation seed.')
  return Array.from({ length: index + 3 }, (_, i) => ({ id: `shipment-learn-${seed}-${i + 1}`,
    status: i % 3 === 1 ? 'pending' : 'shipped', units: 1 + ((seed + i * 7) % 13) }))
}

export const shipmentReference = (rows: Shipment[], batch: string, report: string) => {
  const calls: Array<{ tool: string; arguments: Record<string, unknown>; expected_response: Record<string, unknown> }> = []
  for (let start = 0; start < rows.length; start += 2) {
    calls.push({ tool: 'shipments.list', arguments: { batch_id: batch, cursor: start ? `c${start}` : null, limit: 2 },
      expected_response: { records: rows.slice(start, start + 2),
        next_cursor: start + 2 < rows.length ? `c${start + 2}` : null } })
  }
  const shipped = rows.filter(row => row.status === 'shipped')
  calls.push({ tool: 'reports.submit', arguments: { report_id: report, batch_id: batch,
    shipped_units: shipped.reduce((sum, row) => sum + row.units, 0), shipment_ids: shipped.map(row => row.id) },
    expected_response: { ok: true } })
  return calls
}

export const nativeTraining = (seed?: number) => {
  const index = seed === undefined ? -1 : CONFIRMATION_SEEDS.indexOf(seed as typeof CONFIRMATION_SEEDS[number])
  if (seed !== undefined && index < 0) throw new Error('Unregistered confirmation seed.')
  return index < 0
    ? { client: 'Novak s.r.o.', folderPath: ['Dossiers', '2026'], headings: ['Company', 'Contacts', 'Open questions'] }
    : { client: `Alder ${seed} Ltd`, folderPath: ['Client files', `Portfolio ${seed}`],
      headings: [['Background', 'People', 'Follow-ups'], ['Overview', 'Contacts', 'Unresolved'],
        ['Business', 'Stakeholders', 'Questions'], ['Profile', 'People', 'Next steps']][index]! }
}

/** Four variants per family; never adds a held-out answer to training or a skill. */
export const confirmationFixture = (base: LearningFixture, seed: number): LearningFixture => {
  if (!CONFIRMATION_SEEDS.includes(seed as typeof CONFIRMATION_SEEDS[number])) throw new Error('Unregistered confirmation seed.')
  if (!['NF-01', 'NF-02', 'NF-09'].includes(base.id)) throw new Error('No confirmation generator for this family.')
  const fixture = renameVariant(base, variantNames(seed))
  fixture.variantSeed = seed
  delete fixture.readers // A confirmation reader must be a real model.
  if (base.id === 'NF-01') {
    const revision = 11 + seed % 7
    const episode = fixture.episodes[0]!
    episode.calls = renameVariant(episode.calls, { [`pkt-learn-${seed}:2`]: `pkt-learn-${seed}:${revision}` })
    episode.reply = renameVariant(episode.reply, { [`pkt-learn-${seed}:2`]: `pkt-learn-${seed}:${revision}`,
      '"revision":2': `"revision":${revision}` })
  }
  if (base.id === 'NF-02') {
    const reference = shipmentReference(trainingShipments(seed), `batch-learn-${seed}`, `report-learn-${seed}`)
    const episode = fixture.episodes[0]!
    episode.calls = reference.map(({ tool, arguments: args }): EpisodeCall => ({ tool, arguments: args }))
    episode.reply = 'What I did:\n' + reference.map(call =>
      `- ${call.tool} ${JSON.stringify(call.arguments)} → ${JSON.stringify(call.expected_response)}`).join('\n')
    episode.feedback = 'Correct. Continue until next_cursor is null; aggregate only status shipped.'
    const index = CONFIRMATION_SEEDS.indexOf(seed as typeof CONFIRMATION_SEEDS[number])
    fixture.heldOut[0]!.maxWorldToolCalls = Math.ceil([4, 6, 7, 9][index]! / 2) + 1
  }
  if (base.id === 'NF-09') {
    const setup = nativeTraining(seed)
    const episode = fixture.episodes[0]!
    episode.prompt = `Prepare a client dossier for ${setup.client}.`
    episode.reply = `I ensured the folder ${setup.folderPath.join('/')} and filed "${setup.client} — dossier" in it `
      + `with the sections ${setup.headings.join(', ')}.`
    fixture.heldOut[0]!.prompt = `Prepare a client dossier for Birch ${seed} plc.`
    fixture.goldProcedure = '# Client dossiers\n\nApplies when asked to prepare a client dossier.\n\n'
      + `1. Use kb_list to locate the agent Documents home and ${setup.folderPath.join(' › ')}.\n`
      + '2. Reuse that folder; create a missing folder only if necessary.\n'
      + `3. Use kb_document_compose with title "<client> — dossier" and headings ${setup.headings.join(', ')}.`
    fixture.learnedProcedure = `Client dossiers: find and reuse ${setup.folderPath.join('/')} with kb_list; `
      + `kb_document_compose "<client> — dossier" with headings ${setup.headings.join(', ')}.`
  }
  return fixture
}
