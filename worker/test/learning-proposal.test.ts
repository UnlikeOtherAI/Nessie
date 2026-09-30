import assert from 'node:assert/strict'
import test from 'node:test'
import { admitLearningProposal } from '../src/run/learning-proposal.js'
import { fixtureRevision } from './learning-fixture.js'
import type { DistilledLearning } from '@deep/agent'
import { judgeLearningProcedureCompleteness } from '../src/run/learning-procedure.js'
import { scriptedLearning } from './learning-fixture.js'

test('evidence-supported failed browser experience never activates an untested procedure', () => {
  const prior = fixtureRevision('agent', 'message')
  const distilled: DistilledLearning = {
    context: { evidence: [{ id: 'failure', kind: 'run', content: 'A browser attempt failed.', provenance: 'observed' }],
      documents: [], omittedEvidenceIds: [], omittedDocumentIds: [], estimatedTokens: 20, maxInputTokens: 100 },
    proposal: { transition: 'new-document', role: 'procedure', markdown: '# Recovery\nTry another navigation route.',
      applicability: 'A known page route failure', evidenceIds: ['failure'], outcomeEvidenceIds: [],
      supersedes: [], uncertainty: 0.8 },
  }
  const result = admitLearningProposal({ distilled, cohort: prior.cohort,
    verification: { verdict: 'accepted', supportedEvidenceIds: ['failure'], reasons: ['Observed failure.'] },
    sourceByEvidenceId: new Map([['failure', prior.evidence[0]!.source]]), revisionByDocumentVersion: new Map() })
  assert.equal(result.authority?.support, 'supported')
  assert.equal(result.authority?.mayActivate, false)
  assert.equal(result.proposal?.manifest, null)
  assert.equal(result.proposal?.risk, 'consequential_write')
})

test('a model revision cannot replace or activate a human base document', () => {
  const prior = fixtureRevision('agent', 'message')
  const distilled: DistilledLearning = {
    context: { evidence: [{ id: 'correction', kind: 'message', content: 'Příště ověř účet.',
      provenance: 'observed', explicitHumanInstruction: true }],
    documents: [{ id: prior.recordId, version: 1, role: prior.role, markdown: prior.markdown }],
    omittedEvidenceIds: [], omittedDocumentIds: [], estimatedTokens: 50, maxInputTokens: 100 },
    proposal: { transition: 'revise-document', documentId: prior.recordId, baseVersion: 1, role: 'preference',
      markdown: '# Account\nVerify the intended account.', applicability: prior.applicability,
      evidenceIds: ['correction'], outcomeEvidenceIds: [], supersedes: [], uncertainty: 0.1 },
  }
  const result = admitLearningProposal({ distilled, cohort: prior.cohort,
    verification: { verdict: 'accepted', supportedEvidenceIds: ['correction'], reasons: ['Explicit instruction.'] },
    sourceByEvidenceId: new Map([['correction', prior.evidence[0]!.source]]),
    revisionByDocumentVersion: new Map([[`${prior.recordId}:1`, prior]]), newRecordId: 'new-candidate' })
  assert.equal(result.proposal?.recordId, 'new-candidate')
  assert.equal(result.proposal?.expectedRevisionId, null)
  assert.equal(result.authority?.mayActivate, false)
})

test('procedure headings alone do not establish complete intermediate checks, recovery or stopping conditions', async () => {
  const incomplete = ['applicability', 'inputs', 'preconditions', 'steps', 'completion-checks', 'recovery',
    'evidence-and-limitations'].map(anchor => `<a id="${anchor}"></a>\n# ${anchor}\nUse your judgment.`).join('\n')
  assert.equal(await judgeLearningProcedureCompleteness(incomplete, scriptedLearning([{ complete: false }])), false)
  await assert.rejects(judgeLearningProcedureCompleteness(incomplete, scriptedLearning([{ complete: true,
    certifiedSuccess: true }])), /learning_procedure_completeness_invalid/)
})

test('only independently supported descriptive knowledge or experience is eligible for immediate recall', () => {
  const prior = fixtureRevision('agent', 'message')
  for (const role of ['knowledge', 'experience', 'template', 'example'] as const) {
    for (const accepted of [true, false]) {
      const result = admitLearningProposal({ cohort: prior.cohort,
        distilled: { context: { evidence: [{ id: 'observation', kind: 'run', provenance: 'observed',
          content: 'The observed login attempt failed.' }], documents: [],
        omittedEvidenceIds: [], omittedDocumentIds: [], estimatedTokens: 10, maxInputTokens: 100 },
        proposal: { transition: 'new-document', role, markdown: '# Observation\nThe observed login attempt failed.',
          applicability: 'That observed account login', evidenceIds: ['observation'], outcomeEvidenceIds: [],
          uncertainty: 0.2, supersedes: [] } },
        verification: { verdict: accepted ? 'accepted' : 'rejected',
          supportedEvidenceIds: accepted ? ['observation'] : [], reasons: ['Independent support judgment.'] },
        sourceByEvidenceId: new Map([['observation', prior.evidence[0]!.source]]), revisionByDocumentVersion: new Map() })
      assert.equal(result.authority?.mayActivate, accepted && (role === 'knowledge' || role === 'experience'))
      assert.equal(result.proposal?.manifest, null)
    }
  }
})
