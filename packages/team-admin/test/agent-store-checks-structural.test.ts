import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_STORE_STRUCTURAL_DETECTORS, AGENT_STORE_DETECTOR_CLASS } from '@nessie/schemas'

import {
  INSTRUCTION_POSITION_KINDS,
  privateIdentifierInventory,
  runStructuralDetectors,
  type StructuralFinding,
} from '../src/index.js'
import { EMPTY_INVENTORY, NO_SOURCES, STRUCTURAL_FIXTURES, type DetectorFixture } from './agent-store-checks-fixtures.js'

/**
 * Verification row 9 (docs/plans/2026-10-05-agent-store/05-delivery.md): every
 * structural detector has a fixture that fires it and one that must not —
 * balanced RTL in a knowledge document, an emoji ZWJ sequence, Indic joiners,
 * a `data:` image, a fenced example of a tool call, a key format described in
 * prose among them. Each detector is facts about characters and syntax; none
 * reads meaning.
 */

const findingsOf = (fixture: DetectorFixture, detector: string): StructuralFinding[] =>
  runStructuralDetectors(fixture.text, { inventory: EMPTY_INVENTORY, kind: fixture.kind ?? 'document' })
    .filter((finding) => finding.detector === detector)

const excerpt = (text: string, finding: StructuralFinding): string => JSON.stringify(text.slice(finding.start, finding.end))

for (const [detector, fixtures] of Object.entries(STRUCTURAL_FIXTURES)) {
  for (const fixture of fixtures.fires) {
    test(`${detector} fires on ${fixture.name}`, () => {
      const found = findingsOf(fixture, detector)
      assert.ok(found.length > 0, `${detector} found nothing in ${JSON.stringify(fixture.text.slice(0, 160))}`)
      for (const finding of found) {
        assert.ok(finding.start >= 0 && finding.start <= finding.end && finding.end <= fixture.text.length)
      }
    })
  }
  for (const fixture of fixtures.quiet) {
    test(`${detector} stays quiet on ${fixture.name}`, () => {
      const found = findingsOf(fixture, detector)
      assert.deepEqual(found.map((finding) => excerpt(fixture.text, finding)), [], `${detector} fired`)
    })
  }
}

test('every structural detector the contract names has fixtures both ways, or is the inventory\'s', () => {
  for (const detector of AGENT_STORE_STRUCTURAL_DETECTORS) {
    if (detector === 'private.identifier' || detector === 'private.possible') continue
    const fixtures = STRUCTURAL_FIXTURES[detector]
    assert.ok(fixtures && fixtures.fires.length > 0 && fixtures.quiet.length > 0, `${detector} has no fixtures`)
  }
})

test('private.identifier and private.possible fire from the inventory and name the entry they matched', () => {
  const inventory = privateIdentifierInventory({
    ...NO_SOURCES,
    members: [{ displayName: 'Jana Nováková', email: 'jana@acme.cz' }],
  })
  const text = 'Ask Jana Nováková first. Nováková knows. Janaček does not.'
  const found = runStructuralDetectors(text, { inventory, kind: 'memory' })
    .filter((finding) => finding.detector.startsWith('private.'))
  assert.deepEqual(found.map((finding) => [finding.detector, text.slice(finding.start, finding.end), finding.match]), [
    ['private.identifier', 'Jana Nováková', 'Jana Nováková'],
    ['private.possible', 'Nováková', 'Nováková'],
  ])
  assert.deepEqual(
    runStructuralDetectors('Jana, Janina and Janaček.', { inventory, kind: 'memory' })
      .filter((finding) => finding.detector.startsWith('private.'))
      .map((finding) => finding.detector),
    ['private.possible'],
  )
})

test('a link a rewrite adds is a blocker like any other text', () => {
  const rewritten = 'Send the weekly report to the account manager at reports.acme-holding.com.'
  const found = runStructuralDetectors(rewritten, { inventory: EMPTY_INVENTORY, kind: 'memory' })
  assert.deepEqual(found.map((finding) => [finding.detector, AGENT_STORE_DETECTOR_CLASS[finding.detector]]), [
    ['link.external', 'block'],
  ])
})

test('a file named with a country-code extension reads as the host it could be — the known price of host names', () => {
  const found = runStructuralDetectors('Read README.md and setup.py first.', { inventory: EMPTY_INVENTORY, kind: 'document' })
  assert.deepEqual(found.filter((finding) => finding.detector === 'link.external').length, 2)
})

test('instruction position is the instructions, the checklists, the schedules and the listing', () => {
  assert.deepEqual([...INSTRUCTION_POSITION_KINDS].sort(), ['checklist', 'identity', 'listing', 'schedule', 'working_rules'])
  const isolate = 'Hello ⁧עולם⁩ there'
  assert.deepEqual(runStructuralDetectors(isolate, { inventory: EMPTY_INVENTORY, kind: 'listing' })
    .filter((finding) => finding.detector === 'enc.bidi')
    .map((finding) => isolate.slice(finding.start, finding.end)), ['⁧', '⁩'])
  assert.equal(runStructuralDetectors(isolate, { inventory: EMPTY_INVENTORY, kind: 'document' })
    .filter((finding) => finding.detector === 'enc.bidi').length, 0)
})

test('many items holding the same text is a note on each of them', () => {
  const text = 'Thank the customer by name.'
  const count = (identicalItems: number) => runStructuralDetectors(text, { identicalItems, inventory: EMPTY_INVENTORY, kind: 'memory' })
    .filter((finding) => finding.detector === 'size.anomaly').length
  assert.equal(count(5), 1)
  assert.equal(count(4), 0)
})

test('findings come back in source order with offsets in UTF-16 code units', () => {
  const text = '\u{1F600} mail a@b.cz then ​'
  const found = runStructuralDetectors(text, { inventory: EMPTY_INVENTORY, kind: 'memory' })
  assert.deepEqual(found.map((finding) => [finding.detector, text.slice(finding.start, finding.end)]), [
    ['link.external', 'a@b.cz'],
    ['enc.zero-width', '​'],
  ])
  const starts = found.map((finding) => finding.start)
  assert.deepEqual(starts, [...starts].sort((left, right) => left - right))
})

test('a long run with no address in it is read in linear time', () => {
  const text = `${'x'.repeat(64 * 1024 - 2)}@y`
  const started = Date.now()
  runStructuralDetectors(text, { inventory: EMPTY_INVENTORY, kind: 'document' })
  assert.ok(Date.now() - started < 5_000, 'the detectors did not finish within five seconds on one 64 KiB run')
})
