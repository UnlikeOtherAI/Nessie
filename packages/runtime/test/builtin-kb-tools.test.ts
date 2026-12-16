import assert from 'node:assert/strict'
import test from 'node:test'

import { SYSTEM_TOOL_DEFINITIONS } from '../src/index.js'

test('Markdown edits require the version the caller read', () => {
  const edit = SYSTEM_TOOL_DEFINITIONS.find(tool => tool.id === 'kb_document_edit')
  assert.ok((edit?.parameters as { required: string[] }).required.includes('baseVersionId'))
})
