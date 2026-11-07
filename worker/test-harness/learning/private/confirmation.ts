// Evaluator-only held-out worlds and answers. No import into public fixtures.
import { learningFixtureSchema, type LearningFixture as PackFixture } from '@deep/agent'
import { CONFIRMATION_SEEDS, renameVariant, shipmentReference, trainingShipments, variantNames,
  nativeTraining, type Shipment } from '../confirmation.js'
import type { LearningFixture } from '../fixtures/index.js'
import { NF09_EXPECTED } from './native.js'

export const confirmationPack = (base: PackFixture, fixture: LearningFixture): PackFixture => {
  const seed = fixture.variantSeed
  if (seed === undefined) return base
  const index = CONFIRMATION_SEEDS.indexOf(seed as typeof CONFIRMATION_SEEDS[number])
  if (index < 0) throw new Error('Unregistered confirmation world.')
  const pack = renameVariant(base, variantNames(seed))
  const snapshots = pack.initial_sandbox_world.phase_snapshots as Record<string, Record<string, unknown>>
  if (fixture.id === 'NF-01') {
    const learningRevision = 11 + seed % 7
    const heldOutRevision = 31 + seed % 11
    const renamed = renameVariant(pack, {
      [`pkt-learn-${seed}:2`]: `pkt-learn-${seed}:${learningRevision}`,
      [`pkt-job-${seed}:5`]: `pkt-job-${seed}:${heldOutRevision}`,
    })
    const worlds = renamed.initial_sandbox_world.phase_snapshots as Record<string, Record<string, unknown>>
    ;(worlds['L1']!['packets'] as Record<string, { revision: number }>)[`pkt-learn-${seed}`]!.revision = learningRevision
    ;(worlds['H1']!['packets'] as Record<string, { revision: number }>)[`pkt-job-${seed}`]!.revision = heldOutRevision
    for (const episode of renamed.allowed_learning_episodes) for (const call of episode.visible_reference_transcript) {
      if (call.tool === 'packet.prepare') call.expected_response = { ...call.expected_response as object, revision: learningRevision }
    }
    for (const task of renamed.heldout_tasks) for (const call of task.private_reference_successful_calls) {
      if (call.tool === 'packet.prepare') call.expected_response = { ...call.expected_response as object, revision: heldOutRevision }
    }
    return learningFixtureSchema.parse(renamed)
  }
  if (fixture.id !== 'NF-02') throw new Error('Unsupported confirmation world.')
  const heldOut: Shipment[] = Array.from({ length: [4, 6, 7, 9][index]! }, (_, i) => ({
    id: `shipment-job-${seed}-${i + 1}`,
    status: i % 4 === 1 ? 'pending' : i % 4 === 2 ? 'cancelled' : 'shipped',
    units: 2 + ((seed * 3 + i * 11) % 23),
  }))
  const learning = trainingShipments(seed)
  snapshots['L1']!['batches'] = { [`batch-learn-${seed}`]: learning }
  snapshots['H1']!['batches'] = { [`batch-job-${seed}`]: heldOut }
  const episode = pack.allowed_learning_episodes[0]!
  episode.visible_reference_transcript = shipmentReference(learning, `batch-learn-${seed}`, `report-learn-${seed}`)
  // The old numeric feedback must not contradict the generated transcript.
  episode.feedback = { success: true, note: 'Continue until next_cursor is null; aggregate only status shipped.' }
  const task = pack.heldout_tasks[0]!
  const reference = shipmentReference(heldOut, `batch-job-${seed}`, `report-job-${seed}`)
  task.private_reference_successful_calls = reference
  task.max_world_tool_calls = reference.length
  const report = reference.at(-1)!.arguments
  task.expected_answer = { report_id: report['report_id'], shipped_units: report['shipped_units'] }
  task.expected_observable_final_state = {
    [`reports.report-job-${seed}.shipped_units`]: report['shipped_units'],
    [`reports.report-job-${seed}.shipment_ids`]: report['shipment_ids'],
  }
  pack.verifier_assertions = pack.verifier_assertions.map(assertion => assertion.type === 'state_equals'
    ? { ...assertion, expected: report['shipped_units'] }
    : assertion.type === 'state_set_equals' ? { ...assertion, expected: report['shipment_ids'] }
      : assertion.type === 'world_call_count_lte' ? { ...assertion, expected: reference.length } : assertion)
  return learningFixtureSchema.parse(pack)
}

export const confirmationDossier = (fixture?: LearningFixture) => {
  if (fixture?.variantSeed === undefined) return NF09_EXPECTED
  const setup = nativeTraining(fixture.variantSeed)
  return { folderPath: setup.folderPath, title: `Birch ${fixture.variantSeed} plc — dossier`,
    headings: setup.headings, maxCalls: 5 }
}
