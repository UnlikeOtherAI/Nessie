import assert from 'node:assert/strict'
import test from 'node:test'

import i18n from '../src/i18n/i18n'
import { catalogs } from '../src/i18n/catalogs'
import type { CollabAnchor, CollabLocation, CollabMode } from '../src/lib/collaboration-presence/contract'
import { COLLAB_MODES } from '../src/lib/collaboration-presence/contract'
import { cellsLabel, locationText } from '../src/lib/collaboration-presence/location-text'
import { initializeTestLocalization } from './support/localization-assertions'

await initializeTestLocalization()

// Every `(mode, anchor kind)` cell renders in every locale with no key or
// interpolation token left showing, and the spreadsheet forms name the cell
// or the range the way the formula bar does.

const PAGE = '11111111-1111-4111-8111-111111111111'

const location = (mode: CollabMode, anchor: CollabAnchor | null): CollabLocation => ({
  surface: anchor?.kind === 'cells' ? 'spreadsheet' : 'document',
  resourceId: PAGE,
  mode,
  anchor,
})

const ANCHORS: (CollabAnchor | null)[] = [
  null,
  { kind: 'section', headingText: 'Pricing', ordinal: 0 },
  { kind: 'cells', sheet: 0, sheetName: 'Sheet1', selection: { r0: 2, c0: 2, r1: 2, c1: 2 }, cursor: { r: 2, c: 2 } },
  { kind: 'cells', sheet: 1, sheetName: 'Costs', selection: { r0: 2, c0: 2, r1: 40, c1: 4 }, cursor: { r: 2, c: 2 } },
]

const LEFTOVER = /\{\{|location\.|undefined|null/

test('every mode and anchor renders in every locale without a bare key or token', async () => {
  for (const locale of Object.keys(catalogs)) {
    await i18n.changeLanguage(locale)
    const t = i18n.getFixedT(locale, 'presence')
    for (const mode of COLLAB_MODES) {
      for (const anchor of ANCHORS) {
        const text = locationText(location(mode, anchor), t)
        assert.ok(text.length > 0, `${locale} ${mode} ${anchor?.kind ?? 'whole'} is empty`)
        assert.doesNotMatch(text, LEFTOVER, `${locale} ${mode} ${anchor?.kind ?? 'whole'}: ${text}`)
        if (anchor?.kind === 'section' && mode !== 'idle') assert.match(text, /Pricing/, `${locale} ${mode}: ${text}`)
        if (anchor?.kind === 'cells' && mode !== 'idle') {
          assert.match(text, new RegExp(anchor.sheetName ?? ''), `${locale} ${mode}: ${text}`)
          assert.match(text, anchor.selection.r1 === 2 ? /B2(?!:)/ : /B2:D40/, `${locale} ${mode}: ${text}`)
        }
      }
    }
  }
  await i18n.changeLanguage('en-GB')
})

test('the English cells say viewing or editing B2, reading or writing a range', () => {
  const t = i18n.getFixedT('en-GB', 'presence')
  assert.equal(locationText(location('viewing', ANCHORS[2] ?? null), t), 'viewing Sheet1, B2')
  assert.equal(locationText(location('editing', ANCHORS[1] ?? null), t), 'editing “Pricing”')
  assert.equal(locationText(location('reading', null), t), 'reading')
  assert.equal(locationText(location('writing', ANCHORS[1] ?? null), t), 'writing in “Pricing”')
  assert.equal(locationText(location('writing', ANCHORS[3] ?? null), t), 'writing Costs, B2:D40')
  assert.equal(locationText(location('idle', ANCHORS[1] ?? null), t), 'idle')
})

test('a cursor names its cell, a wider selection names its range, and a sheet with no stamped name falls back to its number', () => {
  const t = i18n.getFixedT('en-GB', 'presence')
  assert.equal(cellsLabel({ kind: 'cells', sheet: 0, selection: { r0: 5, c0: 3, r1: 5, c1: 3 }, cursor: { r: 5, c: 3 } }), 'C5')
  assert.equal(cellsLabel({ kind: 'cells', sheet: 0, selection: { r0: 1, c0: 1, r1: 3, c1: 2 }, cursor: { r: 1, c: 1 } }), 'A1:B3')
  assert.equal(cellsLabel({ kind: 'cells', sheet: 0, selection: { r0: 7, c0: 1, r1: 7, c1: 1 }, cursor: null }), 'A7')
  assert.equal(
    locationText(location('viewing', { kind: 'cells', sheet: 2, selection: { r0: 1, c0: 1, r1: 1, c1: 1 }, cursor: null }), t),
    'viewing 3, A1',
  )
})
