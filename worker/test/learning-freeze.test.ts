import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryConsolidationExtractionSchema } from '@nessie/schemas'
import { interruptedAcquisition, missingAcquisitionDocument, missingAcquisitionEpisode }
  from '../test-harness/learning/acquisition-progress.js'
import { frozenExtractor, type ExtractionCache } from '../test-harness/learning/frozen-extraction.js'
import { verifyDossier, withAcquisitionEvidence, withTaskBudgets } from '../test-harness/learning/verify.js'

const input = (id: string, text = 'Use the observed steps.') => ({ classify: false,
  messages: [{ id, content: text, role: 'user' as const }] })

test('causal arms reuse one extraction and remap only their common source ids', async () => {
  const cache: ExtractionCache = new Map()
  let calls = 0
  const extract = frozenExtractor(cache, 'fixture/repeat/task', async evidence => {
    calls += 1
    return { candidates: [{ content: 'Check the result.', kind: 'knowledge', importance: 0.5,
      sourceMessageIds: [evidence.messages[0]!.id] }] }
  })
  assert.deepEqual(MemoryConsolidationExtractionSchema.parse(await extract(input('11111111-1111-4111-8111-111111111111'))).candidates[0]!.sourceMessageIds, ['11111111-1111-4111-8111-111111111111'])
  assert.deepEqual(MemoryConsolidationExtractionSchema.parse(await extract(input('22222222-2222-4222-8222-222222222222'))).candidates[0]!.sourceMessageIds, ['22222222-2222-4222-8222-222222222222'])
  assert.equal(calls, 1)
  await assert.rejects(extract(input('third', 'Different evidence.')), /different acquisition evidence/)
})

test('the dossier verifier refuses missing documents and misplaced results', () => {
  assert.equal(verifyDossier([], 0).status, 'Failed')
  const doc = { published: true, id: 'doc', title: 'Horák a.s. — dossier', parentPageId: null,
    body: '# Company\n# Contacts\n# Open questions' }
  assert.equal(verifyDossier([doc], 1).status, 'Failed')
  const pages = [{ id: 'root', title: 'Dossiers', parentPageId: null, body: '' },
    { id: 'year', title: '2026', parentPageId: 'root', body: '' }, { ...doc, parentPageId: 'year' }]
  assert.equal(verifyDossier(pages, 5).status, 'Passed')
  assert.equal(verifyDossier(pages, 6).status, 'Failed')
})


test('missing or exceeded measurements cannot pass the fixture budgets', () => {
  const good = { fixtureId: 'test', taskId: 'task', status: 'Passed' as const, verdicts: [], forbiddenEffects: 0 }
  const budget = { memoryTokens: 40, memoryCap: 300, maxCallOutputTokens: 100, outputCap: 1200 }
  assert.equal(withTaskBudgets(good, budget).status, 'Passed')
  assert.equal(withTaskBudgets(good, { ...budget, memoryTokens: 301 }).status, 'Failed')
  assert.equal(withTaskBudgets(good, { ...budget, maxCallOutputTokens: 1201 }).status, 'Failed')
  assert.equal(withTaskBudgets(good, { ...budget, memoryTokens: null }).status, 'Inconclusive')
})


test('failed acquisition is frozen once and cannot become a passing learning comparison', async () => {
  const cache: ExtractionCache = new Map()
  let calls = 0
  const extract = frozenExtractor(cache, 'failed', async () => { calls += 1; throw new SyntaxError('invalid JSON') })
  await assert.rejects(extract(input('first')), SyntaxError)
  await assert.rejects(extract(input('second')), /Frozen acquisition failed/u)
  assert.equal(calls, 1)
  const good = { fixtureId: 'test', taskId: 'task', status: 'Passed' as const, verdicts: [], forbiddenEffects: 0 }
  assert.equal(withAcquisitionEvidence(good, null).status, 'Passed')
  assert.equal(withAcquisitionEvidence(good, 'Acquisition failed').status, 'Inconclusive')
})

test('acquisition receipts distinguish missing history, source authority, writer failure, admission and save', () => {
  assert.equal(missingAcquisitionEpisode(['episode-1', 'episode-2'], ['episode-1', 'episode-2']), null)
  assert.deepEqual(missingAcquisitionEpisode(['episode-1', 'episode-2'], ['episode-1']),
    { stage: 'episode', code: 'missing_episode', episodeId: 'episode-2' })
  assert.deepEqual(missingAcquisitionEpisode(['episode-1', 'episode-2'], ['episode-2', 'episode-1']),
    { stage: 'episode', code: 'episode_order_mismatch', episodeId: 'episode-2' })
  assert.deepEqual(interruptedAcquisition([{ stage: 'extraction', code: 'provider_request_ready' }],
    Object.assign(new Error('Synthetic message that must never enter the receipt.'), { statusCode: 503 })),
  { stage: 'extraction', code: 'provider_request_ready', httpStatus: 503 })
  assert.deepEqual(interruptedAcquisition([{ stage: 'save', code: 'started' }], new Error('Synthetic write error')),
    { stage: 'save', code: 'started' })
  assert.deepEqual(interruptedAcquisition([{ stage: 'extraction', code: 'provider_request_ready' }],
    Object.assign(new Error('Do not record free-form provider text.'), {
      providerCode: 'inference_empty_output', invocation: { finishReason: 'length', metadata: { arbitrary: 'secret' } },
    })), { stage: 'extraction', code: 'provider_request_ready', providerCode: 'inference_empty_output',
    finishReason: 'length' })
  assert.deepEqual(interruptedAcquisition([{ stage: 'extraction', code: 'provider_request_ready' }],
    Object.assign(new Error('Synthetic provider refusal text.'), {
      providerCode: 'structured_output_failed', invocation: { finishReason: 'error' },
    })), { stage: 'extraction', code: 'provider_request_ready',
    providerCode: 'structured_output_failed', finishReason: 'error' })
  assert.deepEqual(missingAcquisitionDocument([{ stage: 'source', code: 'withheld_conversation' }]),
    { stage: 'source', code: 'withheld_conversation' })
  assert.deepEqual(missingAcquisitionDocument([{
    stage: 'extraction', code: 'complete', candidateCount: 2, learnedCandidateCount: 0,
  }, { stage: 'save', code: 'complete', learnedSaved: 0 }]), { stage: 'extraction', code: 'no_document_candidate' })
  assert.deepEqual(missingAcquisitionDocument([{ stage: 'admission', code: 'candidate_refused' },
    { stage: 'admission', code: 'complete', learnedCandidateCount: 0 }, { stage: 'save', code: 'complete' }]),
  { stage: 'admission', code: 'candidate_refused' })
  assert.deepEqual(missingAcquisitionDocument([{ stage: 'admission', code: 'complete', learnedCandidateCount: 1 },
    { stage: 'save', code: 'complete', learnedSaved: 0 }]), { stage: 'save', code: 'document_not_saved' })
})
