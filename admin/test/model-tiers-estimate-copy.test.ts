import assert from 'node:assert/strict'
import test from 'node:test'

import { estimateLine, estimateShape } from '../src/components/features/model-tiers/estimate-copy.js'
import i18n from '../src/i18n/i18n.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

/**
 * How a level's estimate reads, on the cards and on the setup page's preview
 * (docs/plans/2026-10-05-agent-setup-modes.md → "The level cards"): one
 * sentence per shape, each figure in the reader's grouping, each noun counted
 * in the reader's language — through the real catalogues, so a language that
 * lacks a plural form it needs fails here rather than on a screen.
 */

test.before(initializeTestLocalization)
const translate = (language: string) => i18n.getFixedT(language, 'agentSetup')
const line = (
  estimate: Parameters<typeof estimateLine>[0],
  referenceCredits: number | null,
  language = 'en-GB',
) => estimateLine(estimate, referenceCredits, translate(language), language)

test('an estimate reads as both figures, the one it has, or no line at all', () => {
  assert.equal(estimateShape({ replies: 400, tasks: 30 }), 'both')
  assert.equal(estimateShape({ replies: 400, tasks: null }), 'replies')
  assert.equal(estimateShape({ replies: null, tasks: 30 }), 'tasks')
  assert.equal(estimateShape({ replies: null, tasks: null }), null)
  assert.equal(estimateShape(null), null)
})

test('the line states the reference amount and both figures in the reader\'s grouping', () => {
  assert.equal(line({ replies: 2400, tasks: 100 }, 10_000), '10,000 credits ≈ 2,400 replies or 100 longer tasks')
  assert.equal(line({ replies: 12_000, tasks: 540 }, 10_000), '10,000 credits ≈ 12,000 replies or 540 longer tasks')
})

test('a figure that cannot be said leaves its half out', () => {
  assert.equal(line({ replies: 46, tasks: null }, 10_000), '10,000 credits ≈ 46 replies')
  assert.equal(line({ replies: null, tasks: 2 }, 10_000), '10,000 credits ≈ 2 longer tasks')
})

test('one of a thing is singular', () => {
  assert.equal(line({ replies: 1, tasks: 1 }, 1000), '1,000 credits ≈ 1 reply or 1 longer task')
})

test('nothing to say is no line: no estimate, no figures, or no reference amount', () => {
  assert.equal(line(null, 10_000), null)
  assert.equal(line({ replies: null, tasks: null }, 10_000), null)
  assert.equal(line({ replies: 2400, tasks: 100 }, null), null)
})

test('each language counts its own nouns and groups its own digits', () => {
  assert.equal(line({ replies: 2400, tasks: 100 }, 10_000, 'en-US'), '10,000 credits ≈ 2,400 replies or 100 longer tasks')
  assert.equal(line({ replies: 2400, tasks: 100 }, 10_000, 'de'), '10.000 Credits ≈ 2.400 Antworten oder 100 längere Aufgaben')
  // Czech has a form for two to four.
  assert.equal(line({ replies: 1, tasks: 3 }, 1000, 'cs'), '1 000 kreditů ≈ 1 odpověď nebo 3 delší úlohy')
  assert.equal(line({ replies: 230, tasks: 10 }, 10_000, 'cs'), '10 000 kreditů ≈ 230 odpovědí nebo 10 delších úloh')
})

test('a round million in French, Italian and Spanish is counted in that language, not English', () => {
  // These languages use a separate plural form for whole millions.
  for (const [language, word] of [['fr', 'réponses'], ['it', 'risposte'], ['es', 'respuestas']] as const) {
    const sentence = line({ replies: 2_000_000, tasks: null }, 10_000_000, language)
    assert.ok(sentence?.includes(word), `${language}: ${sentence}`)
    assert.ok(!sentence?.includes('replies'), `${language}: ${sentence}`)
  }
})
