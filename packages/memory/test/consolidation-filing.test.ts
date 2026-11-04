import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderProcedureMarkdown } from '@remember-ninja/learning'

import {
  filingForKind,
  isWidenableKind,
  kindForCategory,
  mentionsPrivateSource,
  privateSourceIdentifiers,
  teamShareableText,
} from '../src/consolidation-filing.js'

// The plain, non-model check every widening passes
// (docs/plans/2026-10-02-memory-gating-and-learning.md → "Kinds of memory").

const FINANCE = privateSourceIdentifiers({
  people: ['Jana Novak'],
  places: ['finance', 'Q3 Close'],
  texts: [
    'To close Q3 for Acme we export the ledger, reconcile invoice INV-2041 against the 1.2M budget, then Jana signs off.',
    'Send the summary to cfo@acme.test and file it under https://drive.example.test/q3.',
  ],
})

test('a generalised procedure naming nothing from its source passes', () => {
  assert.equal(mentionsPrivateSource(
    'To close a quarter: export the ledger, reconcile each invoice against the budget, then get sign-off.',
    FINANCE,
  ), false)
  // Step numbers are not amounts.
  assert.equal(mentionsPrivateSource('Step 1: export the ledger. Step 2: reconcile.', FINANCE), false)
})

test('any name, number, address or identifier taken from the source refuses the widening', () => {
  for (const leaked of [
    'Reconcile Acme invoices against the ledger.',
    'Check the budget stays under 1.2M.',
    'Match invoice INV-2041 first.',
    'Ask Jana to sign off.',
    'Mail the summary to cfo@acme.test.',
    'Store it at https://drive.example.test/q3.',
    'Run the finance export.',
    'Close Q3 before the board meeting.',
  ]) assert.equal(mentionsPrivateSource(leaked, FINANCE), true, leaked)
})

test('only a procedure, template or example is ever offered to the team', () => {
  const body = (steps: string) => renderProcedureMarkdown({ applicability: 'Closing a quarter.', inputs: 'The ledger.',
    preconditions: 'Access is granted.', steps, 'completion-checks': 'Reconciliation checked.',
    recovery: 'Stop on mismatch.', 'evidence-and-limitations': 'Observed once.' })
  const procedure = { content: body('Export, reconcile, sign off.'), kind: 'procedure' as const }
  const generalised = body('Export then reconcile.')
  assert.equal(teamShareableText({ ...procedure, namesPrivate: false, usableInFrontOfOthers: true }), procedure.content)
  assert.equal(
    teamShareableText({ ...procedure, generalised, namesPrivate: true, usableInFrontOfOthers: false }),
    generalised,
    'the generalised text, never the original',
  )
  assert.equal(teamShareableText({ ...procedure, namesPrivate: true, usableInFrontOfOthers: false }), null)
  // Any doubt — a missing answer included — stays with the source.
  assert.equal(teamShareableText(procedure), null)
  assert.equal(teamShareableText({ ...procedure, content: 'Missing sections.', namesPrivate: false,
    usableInFrontOfOthers: true }), null)
  assert.equal(teamShareableText({ content: 'Q3 was 1.2M.', kind: 'knowledge', namesPrivate: false, usableInFrontOfOthers: true }), null)
  assert.deepEqual(['procedure', 'template', 'example'].map((kind) => isWidenableKind(kind as never)), [true, true, true])
  assert.equal(isWidenableKind('preference'), false)
})

test('kinds file into the existing columns, and the older vocabulary still reads', () => {
  assert.deepEqual(filingForKind('procedure'), { memoryCategory: 'fact', memoryType: 'procedural' })
  assert.deepEqual(filingForKind('experience'), { memoryCategory: 'fact', memoryType: 'episodic' })
  assert.deepEqual(filingForKind('preference'), { memoryCategory: 'preference', memoryType: 'semantic' })
  assert.equal(kindForCategory('constraint'), 'knowledge')
  assert.equal(kindForCategory('reason'), 'decision')
})
