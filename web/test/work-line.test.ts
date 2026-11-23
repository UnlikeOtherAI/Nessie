// The day's work lines on the homepage and every industry page play one tab
// after another until the reader takes over. These pin when a line moves on,
// where it goes next, and when it stays.
import assert from 'node:assert/strict'
import test from 'node:test'

import { holdMs, lineMs, moves, nextStep, stageMs, stepMs, type Play } from '../src/home/work-line'

const start: Play = { line: 0, stage: 0, chosen: false }

// Plays from `from` for `steps` steps; returns each step and how long it took.
const run = (from: Play, steps: number, count: number, lineCount: number) => {
  const seen: { play: Play; ms: number }[] = []
  let play = from
  for (let i = 0; i < steps; i += 1) {
    seen.push({ play, ms: stepMs(play.stage, count) })
    play = nextStep(play, count, lineCount)
  }
  return { seen, play }
}

test('a line lights a stage at a time, holds on its last, then the next tab plays from its start', () => {
  const { seen, play } = run(start, 5, 5, 3)
  assert.deepEqual(seen.map((s) => s.play.stage), [0, 1, 2, 3, 4])
  assert.deepEqual(seen.map((s) => s.ms), [stageMs, stageMs, stageMs, stageMs, holdMs])
  assert.deepEqual(play, { line: 1, stage: 0, chosen: false })
})

test('the last tab hands back to the first', () => {
  assert.deepEqual(nextStep({ line: 2, stage: 4, chosen: false }, 5, 3), start)
  assert.deepEqual(nextStep({ line: 5, stage: 4, chosen: false }, 5, 6), start)
})

test('the playing tab fills its bar in exactly the time its line takes to hand over', () => {
  for (const count of [1, 3, 5, 6]) {
    const { seen, play } = run(start, count, count, 3)
    assert.equal(play.line, 1, `${count} stages`)
    assert.equal(seen.reduce((sum, s) => sum + s.ms, 0), lineMs(count), `${count} stages`)
  }
})

test('a line the reader chose replays and never hands over, from whichever stage they pressed', () => {
  for (const from of [{ line: 1, stage: 0, chosen: true }, { line: 2, stage: 3, chosen: true }]) {
    const { seen } = run(from, 30, 5, 3)
    assert.ok(seen.every((s) => s.play.line === from.line && s.play.chosen), JSON.stringify(from))
  }
  assert.deepEqual(nextStep({ line: 1, stage: 4, chosen: true }, 5, 3), { line: 1, stage: 0, chosen: true })
})

test('a single line replays', () => {
  assert.deepEqual(nextStep({ line: 0, stage: 4, chosen: false }, 5, 1), start)
})

test('nothing moves off screen, in a hidden page or with reduced motion', () => {
  const playing = { still: false, onScreen: true, pageShown: true, rotating: true, held: false }
  assert.equal(moves(playing), true)
  assert.equal(moves({ ...playing, onScreen: false }), false)
  assert.equal(moves({ ...playing, pageShown: false }), false)
  assert.equal(moves({ ...playing, still: true }), false)
  assert.equal(moves({ ...playing, still: true, rotating: false }), false)
})

test("the reader's pointer or focus holds a rotating line, and never the line they chose", () => {
  const playing = { still: false, onScreen: true, pageShown: true, rotating: true, held: false }
  assert.equal(moves({ ...playing, held: true }), false)
  assert.equal(moves({ ...playing, rotating: false, held: true }), true)
  assert.equal(moves({ ...playing, rotating: false, held: true, onScreen: false }), false)
})
