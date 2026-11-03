import assert from 'node:assert/strict'
import test from 'node:test'

import { formatDueDate, formatTaskDate } from '../src/components/features/projects/kanban/task-meta.js'
import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'

test('project task dates follow the selected language while staying on their UTC calendar day', async () => {
  await loadAllTestLanguages()
  const previousLanguage = i18n.language
  try {
    await i18n.changeLanguage('en-GB')
    assert.equal(formatDueDate('2026-01-02T00:00:00.000Z'), '2 Jan')
    assert.equal(formatTaskDate('2026-01-02T00:00:00.000Z', { day: 'numeric', month: 'short' }), '2 Jan')

    await i18n.changeLanguage('en-US')
    assert.equal(formatDueDate('2026-01-02T00:00:00.000Z'), 'Jan 2')
    assert.equal(formatTaskDate('2026-01-02T00:00:00.000Z', { day: 'numeric', month: 'short' }), 'Jan 2')
    assert.equal(formatTaskDate('not a date', { day: 'numeric', month: 'short' }), null)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
