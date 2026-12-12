import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { render, texts } from './deep-water-render-fixture.js'
import { BriefSettingsEditor } from '../src/components/features/deep-water/BriefSettingsEditor.js'
import { researchBrief } from './deep-water-research-fixtures.js'

for (const key of ['chapterDepth', 'reportLength'] as const) {
  test(`combined detail attributes an isolated ${key} lock/edit and offers release`, () => {
    const doc = render(createElement(BriefSettingsEditor, {
      editable: true, editedKeys: new Set([key]), locked: new Set([key]),
      onChange: () => undefined, onReportDetailChange: () => undefined,
      settings: { ...researchBrief().settings!, reportLength: 'dissertation', chapterDepth: 'exhaustive' },
    }))
    const row = doc.querySelector('[data-setting="chapterDepth"]')!
    assert.match(row.textContent!, /Your choice.*Not sent yet/)
    assert.equal(row.querySelector('select')?.getAttribute('aria-label'), 'Report detail')
    assert.equal(row.querySelector('option[selected]')?.getAttribute('value'), 'dissertation')
    assert.ok(row.querySelector('button[aria-label="Let DeepWater choose: Report detail"]'))
    assert.match(row.textContent!, /extended composition and evidence review/)
    assert.equal(doc.querySelectorAll('[data-setting="depth"] [role="radio"]').length, 4)
    assert.ok(row.querySelector('select')?.classList.contains('min-h-11!'))
  })
}

test('read-only Dissertation is named while controls and release are absent', () => {
  const doc = render(createElement(BriefSettingsEditor, {
    editable: false, editedKeys: new Set(), locked: new Set(['reportLength']),
    onChange: () => undefined, onReportDetailChange: () => undefined,
    settings: { ...researchBrief().settings!, reportLength: 'dissertation' },
  }))
  const row = doc.querySelector('[data-setting="chapterDepth"]')!
  assert.ok(texts(doc, '[data-setting="chapterDepth"] span').some((text) => text === 'Dissertation'))
  assert.equal(row.querySelectorAll('select,button').length, 0)
})
