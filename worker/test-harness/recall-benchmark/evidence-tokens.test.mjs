import assert from 'node:assert/strict'
import test from 'node:test'

import { scoreEvidenceTokens } from './evidence-tokens.ts'

const tokenizer = 'synthetic-tokenizer@sha256:fixture'
const revision = 'oracle-fixture'
const query = (id, placements = {}) => ({ id, placements })
const oracle = (...histories) => ({ revision, tokenizer,
  histories: histories.map(([id, ...queries]) => ({ id, answerable: true, queries })) })
const capture = (...turns) => ({ oracleRevision: revision, tokenizer, turns })
const turn = (history, queryId, packed = [], reads = []) =>
  ({ history, query: queryId, status: 'complete', packed, reads })
const label = (classification, span = 'shared') => ({ span, classification })
const range = (placement, start, end, span = 'shared') => ({ placement, span, start, end })
const payload = (id, tokenCount, ...ranges) => ({ id, tokenCount, ranges })

test('labels actual payload occurrences, counts overhead once, and allows useful repeat reads', () => {
  const fixture = oracle(['history', query('question', {
    initial: label('required'), usefulRead: label('usefulOptional'), repeatRead: label('redundant'),
    unrelated: label('irrelevant', 'other'), stale: label('harmful', 'stale'),
  })])
  const packed = payload('main', 10, { overhead: true, start: 0, end: 3 }, range('initial', 3, 7),
    range('unrelated', 7, 10, 'other'))
  const firstRead = payload('read-one', 4, range('usefulRead', 0, 4))
  const secondRead = payload('read-two', 4, range('repeatRead', 0, 4))
  const thirdRead = payload('read-three', 2, range('stale', 0, 2, 'stale'))
  const report = scoreEvidenceTokens(fixture, capture(turn('history', 'question', [packed],
    [firstRead, secondRead, thirdRead])))
  assert.deepEqual(report.observed, {
    required: 4, usefulOptional: 4, irrelevant: 3, redundant: 4, harmful: 2, overhead: 3,
    totalTokens: 20, evidenceTokens: 17, avoidableTokens: 9, avoidableRatio: 9 / 17,
  })
  const scored = report.histories[0].queries[0]
  assert.equal(scored.packed.avoidableTokens, 3)
  assert.equal(scored.reads.avoidableTokens, 6)
  assert.equal(report.equalHistoryAvoidableRatio, 9 / 17)
})

test('a long history and a short history get equal weight, with empty histories reported separately', () => {
  const short = query('q', { a: label('harmful') })
  const long = query('q', { a: label('required') })
  const fixture = oracle(['short', short], ['long', long], ['empty', query('q')])
  const report = scoreEvidenceTokens(fixture, capture(
    turn('short', 'q', [payload('a', 1, range('a', 0, 1))]),
    turn('long', 'q', [payload('a', 99, range('a', 0, 99))]),
    turn('empty', 'q')))
  assert.equal(report.observed.avoidableRatio, 0.01)
  assert.equal(report.equalHistoryAvoidableRatio, 0.5)
  assert.equal(report.historiesWithDefinedRatio, 2)
  assert.equal(report.histories[2].queries[0].total.avoidableRatio, null)
})

test('an absent turn and a declared gap remain unknown even beside an explicit zero', () => {
  const fixture = oracle(['history', query('absent'), query('gap'), query('empty')])
  const report = scoreEvidenceTokens(fixture, capture(turn('history', 'empty'),
    { history: 'history', query: 'gap', status: 'missing', reason: 'offsets unavailable' }))
  assert.equal(report.missingQueries, 2)
  assert.equal(report.equalHistoryAvoidableRatio, null)
  assert.deepEqual(report.histories[0].queries.map(row => [row.status, row.reason]), [
    ['missing', 'No observation supplied'], ['missing', 'offsets unavailable'], ['complete', undefined],
  ])
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('other', 'empty'))), /outside the frozen oracle/)
})

test('rejects duplicate evidence placements, mixed tokenizer versions, and incomplete offsets', () => {
  const fixture = oracle(['history', query('q', { a: label('required') })])
  const original = payload('a', 1, range('a', 0, 1))
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('history', 'q', [original],
    [payload('b', 1, range('a', 0, 1))]))), /duplicate evidence placement/)
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('history', 'q',
    [payload('a', 2, range('a', 0, 1))]))), /Incomplete token ranges/)
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('history', 'q', [payload('a', 2,
    range('a', 0, 2), { overhead: true, start: 1, end: 2 })]))), /overlapping token ranges/)
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('history', 'q',
    [payload('a', 1, range('unknown', 0, 1))]))), /Unknown, mismatched or duplicate evidence placement/)
  assert.throws(() => scoreEvidenceTokens(fixture, { ...capture(), tokenizer: 'different' }), /tokenizer must match/)
  assert.throws(() => scoreEvidenceTokens(fixture, capture(turn('history', 'q'), turn('history', 'q'))),
    /Duplicate observation/)
})

test('primary includes observed empty answerable histories and excludes declared no-answer controls', () => {
  const fixture = oracle(['answerable', query('q', { initial: label('required'), read: label('harmful') })],
    ['empty', query('q')], ['no-answer', query('q', { noise: label('irrelevant') })])
  fixture.histories[2].answerable = false
  const input = capture(turn('answerable', 'q', [payload('packed', 2, range('initial', 0, 2))],
    [payload('read', 2, range('read', 0, 2))]), turn('empty', 'q'),
    turn('no-answer', 'q', [payload('noise', 5, range('noise', 0, 5))]))
  const report = scoreEvidenceTokens(fixture, input)
  assert.deepEqual(report.primary, {
    answerableHistories: 2,
    packed: { equalHistoryAvoidableRatio: 0, worstDecileAvoidableRatio: 0, worstDecileCount: 1 },
    wholeTurn: { equalHistoryAvoidableRatio: 0.25, worstDecileAvoidableRatio: 0.5, worstDecileCount: 1 },
  })
  assert.deepEqual(report.conditional, {
    packed: { histories: 2, equalHistoryAvoidableRatio: 0.5 },
    wholeTurn: { histories: 2, equalHistoryAvoidableRatio: 0.75 },
  })
  assert.equal(report.histories[0].packed.avoidableTokens, 0)
  assert.equal(report.histories[0].observed.avoidableTokens, 2)
  assert.equal(report.histories[1].queries[0].total.avoidableTokens, 0)
  assert.equal(report.histories[1].avoidableRatio, null)
  const incomplete = scoreEvidenceTokens(fixture, capture(input.turns[0], input.turns[2]))
  assert.equal(incomplete.primary.packed.equalHistoryAvoidableRatio, null)
  assert.equal(incomplete.primary.wholeTurn.worstDecileAvoidableRatio, null)
  delete fixture.histories[2].answerable
  assert.throws(() => scoreEvidenceTokens(fixture, input), /Missing answerable cohort/)
})

test('worst-decile history count rounds up before averaging the largest history ratios', () => {
  const fixture = oracle(...Array.from({ length: 11 }, (_, n) => [`h${n}`,
    query('q', { bad: label('irrelevant'), good: label('required') })]))
  const input = capture(turn('h0', 'q', [payload('p', 1, range('bad', 0, 1))]),
    turn('h1', 'q', [payload('p', 2, range('bad', 0, 1), range('good', 1, 2))]),
    ...Array.from({ length: 9 }, (_, n) => turn(`h${n + 2}`, 'q')))
  const report = scoreEvidenceTokens(fixture, input)
  assert.equal(report.primary.wholeTurn.worstDecileCount, 2)
  assert.equal(report.primary.wholeTurn.worstDecileAvoidableRatio, 0.75)
})
