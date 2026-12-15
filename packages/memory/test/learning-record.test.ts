import assert from 'node:assert/strict'
import test from 'node:test'
import { renderProcedureMarkdown, validateProcedureMarkdown } from '@remember-ninja/learning'

import { canonicalLearningMarkdown } from '../src/learning-markdown.js'
import { extractConsolidationCandidates } from '../src/consolidation-candidates.js'
import type { ConsolidationProgress } from '../src/consolidation-progress.js'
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

test('consolidation reports document admission and citation refusals without exposing their evidence', async () => {
  const progress: ConsolidationProgress[] = []
  const base = { evidence, messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }],
    observe: (step: ConsolidationProgress) => progress.push(step) }
  const refused = await extractConsolidationCandidates({ ...base,
    extract: async () => ({ candidates: [{ ...candidate, procedure: { toolNames: ['unobserved_tool'] } }] }) })
  assert.deepEqual(refused, [])
  assert.deepEqual(progress, [{ stage: 'extraction', code: 'started' },
    { stage: 'extraction', code: 'complete', candidateCount: 1, learnedCandidateCount: 1, procedureCount: 1, knowledgeCount: 0 },
    { stage: 'admission', code: 'checking' }, { stage: 'admission', code: 'candidate_refused' }])
  await assert.rejects(extractConsolidationCandidates({ ...base,
    extract: async () => ({ candidates: [{ ...candidate, sourceMessageIds: ['00000000-0000-4000-8000-000000000099'] }] }) }),
  /cited unavailable source message/)
  assert.deepEqual(progress.at(-1), { stage: 'source', code: 'citation_outside_input' })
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

test('complete model sections receive canonical anchors without another inference or broader source', async () => {
  const plain = body.replace(/^<a id="[^"]+"><\/a>\n/gmu, '')
  const privateBody = plain.replace('Observed once;', 'Observed folder Dossiers/2026;')
  let calls = 0
  const [learned] = await extractConsolidationCandidates({ evidence, classify: true,
    extract: async () => {
      calls += 1
      return { candidates: [{ ...candidate, content: privateBody, generalised: plain,
        namesPrivate: true, usableInFrontOfOthers: true }] }
    }, messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }] })
  assert.equal(calls, 1)
  assert.ok(learned)
  assert.deepEqual(validateProcedureMarkdown(learned.content, 'procedure'), [])
  assert.match(learned.content, /Dossiers\/2026/u)
  assert.equal(learned.classification?.generalised, body)
  assert.doesNotMatch(learned.classification!.generalised!, /Dossiers\/2026/u)
  assert.deepEqual(learned.sourceMessageIds, [MESSAGE])
  assert.deepEqual(learned.learning?.evidence, { runIds: ['run'], toolCallIds: ['call'] })
  assert.equal(canonicalLearningMarkdown(learned.content, 'procedure'), learned.content)
  const partial = '<a id="applicability"></a>\n' + plain
  assert.equal(canonicalLearningMarkdown(partial, 'procedure'), body)
  const template = renderProcedureMarkdown({ applicability: 'For an approved export.',
    steps: 'Use the approved export tool.', 'evidence-and-limitations': 'Observed once.' })
  assert.equal(canonicalLearningMarkdown(template.replace(/^<a id="[^"]+"><\/a>\n/gmu, ''), 'template'), template)
})

test('missing, duplicated, conflicting and fenced sections are never repaired into a procedure', () => {
  const plain = body.replace(/^<a id="[^"]+"><\/a>\n/gmu, '')
  const invalid = [
    plain.replace('## Recovery\nStop if access is refused.\n\n', ''),
    plain + '\n## Inputs\nA second ambiguous input section.',
    plain.replace('## Inputs', '<a id="steps"></a>\n## Inputs'),
    '~~~markdown\n' + plain + '\n~~~',
    '<!--\n' + plain + '\n-->',
  ]
  for (const content of invalid) {
    assert.equal(canonicalLearningMarkdown(content, 'procedure'), content)
    assert.equal(validateLearningCandidate({ ...candidate, content }, evidence), null)
  }
})

test('adding structural anchors cannot bypass the final content-size limit', async () => {
  const plain = body.replace(/^<a id="[^"]+"><\/a>\n/gmu, '')
  const content = plain + 'x'.repeat(1590 - plain.length)
  const result = await extractConsolidationCandidates({ evidence,
    extract: async () => ({ candidates: [{ ...candidate, content }] }),
    messages: [{ id: MESSAGE, role: 'user', content: 'Export this document.' }] })
  assert.deepEqual(result, [])
})
