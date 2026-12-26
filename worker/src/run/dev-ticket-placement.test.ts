import assert from 'node:assert/strict'
import { test } from 'node:test'
import { betterPlaces } from './dev-ticket-placement.js'

type Place = Parameters<typeof betterPlaces>[2][number]

const place = (environmentId: string, cpu: number) => ({
  active: 1, other: { environmentId },
  machine: { sessions: { running: 1, limit: 4 }, load: { cpu, memoryUsedBytes: 1, memoryTotalBytes: 4 } },
}) as unknown as Place
const names = (places: Place[]) => places.map(p => p.other.environmentId)

test('a run is sent to a less loaded Computer once and never back', () => {
  const run = {}
  const [busy, idle] = [place('first', 95), place('second', 20)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', [busy, idle], busy)), ['second'])

  // Both loads moved before the run followed the suggestion.
  const [calm, loaded] = [place('first', 20), place('second', 95)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', [calm, loaded], loaded)), [])
  assert.deepEqual(names(betterPlaces(run, 'ticket', [busy, idle], busy)), [], 'nor to one it came from')

  assert.deepEqual(names(betterPlaces(run, 'other ticket', [calm, loaded], loaded)), ['first'])
  assert.deepEqual(names(betterPlaces({}, 'ticket', [calm, loaded], loaded)), ['first'])
  assert.deepEqual(names(betterPlaces(undefined, 'ticket', [calm, loaded], loaded)), ['first'])
})

test('a run may still be sent to a third Computer, the best one first', () => {
  const run = {}
  const places = [place('first', 95), place('second', 40), place('third', 20)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', places, places[0]!)), ['third', 'second'])
  const moved = [place('first', 10), place('second', 40), place('third', 95)]
  assert.deepEqual(names(betterPlaces(run, 'ticket', moved, moved[2]!)), ['second'])
})
