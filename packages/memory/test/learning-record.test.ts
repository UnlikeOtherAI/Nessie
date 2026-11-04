import assert from 'node:assert/strict'
import test from 'node:test'
import { renderProcedureMarkdown } from '@remember-ninja/learning'

import { extractConsolidationCandidates } from '../src/consolidation-candidates.js'
import { validateLearningCandidate, learningManifest, type LearningCaptureEvidence } from '../src/learning-record.js'

const MESSAGE = '00000000-0000-4000-8000-000000000001'
const body = renderProcedureMarkdown({ applicability: 'When asked to export an existing document.',
  inputs: '{document_id}', preconditions: 'The document is readable and the destination is approved.',
  steps: '1. `document_export {"id":"{document_id}"}`; expect an export handle.',
  'completion-checks': 'The export handle exists.', recovery: 'Stop if access is refused.',
  'evidence-and-limitations': 'Observed once; no claim about other document types.' })
const evidence: LearningCaptureEvidence = { runId: 'run',
  tools: [{ id: 'call', name: 'document_export', succeeded: true }], existing: [] }
const candidate = { content: body, descriptor: 'Export a document', applicability: 'An existing readable document.',
  importance: 0.5, kind: 'procedure' as const, sourceMessageIds: [MESSAGE],
  procedure: { toolNames: ['document_export'] }, uncertainty: 0.5, provenance: 'observed' as const }

test('a valid procedure retains its newlines and actual tool-call evidence', async () => {
  const [learned] = await extractConsolidationCandidates({ evidence, extract: async () => ({ candidates: [candidate] }),
    messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }] })
  assert.equal(learned?.content, body)
  assert.equal(learned?.learning?.state, 'candidate')
  assert.deepEqual(learned?.learning?.evidence, { runIds: ['run'], toolCallIds: ['call'] })
  assert.ok(learningManifest(learned!.learning!).requiredSections.includes('preconditions'))
})

test('fabricated tools, missing sections, oversize bodies and unobserved supersedes are refused', () => {
  assert.equal(validateLearningCandidate({ ...candidate, procedure: { toolNames: ['delete_everything'] } }, evidence), null)
  assert.equal(validateLearningCandidate({ ...candidate, content: body.replace('document_export', 'delete_everything') },
    evidence), null)
  assert.equal(validateLearningCandidate({ ...candidate, content: body.replace('<a id="recovery"></a>', '') }, evidence), null)
  assert.equal(validateLearningCandidate({ ...candidate, content: body + 'x'.repeat(1600) }, evidence), null)
  assert.equal(validateLearningCandidate({ ...candidate, supersedes: [MESSAGE] }, evidence), null)
})

test('one extraction cannot file two procedures or widen the 320-character factual limit', async () => {
  const result = await extractConsolidationCandidates({ evidence,
    extract: async () => ({ candidates: [candidate, { ...candidate, descriptor: 'Another export' }] }),
    messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }] })
  assert.equal(result.length, 1)
  await assert.rejects(extractConsolidationCandidates({ evidence,
    extract: async () => ({ candidates: [{ ...candidate, kind: 'knowledge', content: 'x'.repeat(321) }] }),
    messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }] }))
})
