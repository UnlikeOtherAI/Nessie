import assert from 'node:assert/strict'
import test from 'node:test'

import { projectBoardColumnName, projectBoardName } from '../src/components/features/projects/board-name-presentation.js'
import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'

await loadAllTestLanguages()
const previousLanguage = i18n.language

test('built-in board labels follow the viewer locale while authored labels remain verbatim', async () => {
  try {
    await i18n.changeLanguage('cs')
    const t = i18n.getFixedT('cs', 'projects')
    assert.equal(projectBoardName({ name: 'Main board', systemNameKey: 'main' }, t), 'Hlavní nástěnka')
    assert.equal(projectBoardColumnName({ name: 'To do', systemNameKey: 'todo' }, t), 'K udělání')
    assert.equal(projectBoardColumnName({ name: 'To do', systemNameKey: 'todo', iconEmoji: '👀' }, t), '👀 K udělání')
    assert.equal(projectBoardName({ name: 'Main board', systemNameKey: null }, t), 'Main board')
    assert.equal(projectBoardColumnName({ name: 'To do', systemNameKey: null }, t), 'To do')

    await i18n.changeLanguage('en-US')
    assert.equal(
      projectBoardColumnName({ name: 'Custom stage', systemNameKey: null }, i18n.getFixedT('en-US', 'projects')),
      'Custom stage',
    )
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
