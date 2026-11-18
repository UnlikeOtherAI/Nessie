import assert from 'node:assert/strict'
import test from 'node:test'

import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import { EFFECTFUL_BUILTIN_TOOL_IDS } from '../src/builtin-effect-scope.js'
import {
  BUILTIN_TOOL_DEFINITIONS,
  GOOGLE_FILE_TOOL_DEFINITIONS,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '../src/index.js'

const WRITES = ['google_docs_create', 'google_docs_append', 'google_sheets_append', 'google_sheets_update']

test('every write to a person’s Google Docs or Sheets waits for their approval, and no read does', () => {
  for (const tool of GOOGLE_FILE_TOOL_DEFINITIONS) {
    const write = WRITES.includes(tool.id)
    assert.equal(tool.requiresApproval === true, write, tool.id)
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(tool.id), write, tool.id)
    // A write is claimed in the effect ledger before dispatch, so a retry never writes twice.
    if (write) assert.ok(EFFECTFUL_BUILTIN_TOOL_IDS.has(tool.id), tool.id)
    if (write) assert.equal(getGoogleCapability(tool.googleCapability!).risk, 'write', tool.id)
  }
  // Saving stores a Nessie file, so it is not `safe`; it reads Drive, so it asks nobody.
  const save = GOOGLE_FILE_TOOL_DEFINITIONS.find((tool) => tool.id === 'google_drive_file_save')
  assert.equal(save?.safe, false)
  assert.equal(save?.requiresApproval, undefined)
})

test('each tool names its own product’s capability, is granted explicitly and sits beside Microsoft’s', () => {
  const product = { docs: 'docs', drive: 'drive', sheets: 'sheets', slides: 'slides' } as const
  for (const tool of GOOGLE_FILE_TOOL_DEFINITIONS) {
    const [, name] = /^google_(drive|docs|sheets|slides)_/.exec(tool.id) ?? []
    assert.ok(name, tool.id)
    assert.equal(tool.googleCapability?.split('.')[0], product[name as keyof typeof product], tool.id)
    assert.equal(tool.requiresExplicitGrant, true, tool.id)
    // Beside Microsoft's: Drive, Docs and Slides with the files, Sheets with the spreadsheets.
    assert.equal(tool.category, name === 'sheets' ? 'spreadsheets' : 'files', tool.id)
    assert.ok(BUILTIN_TOOL_DEFINITIONS.some((builtin) => builtin.id === tool.id), `${tool.id} is registered`)
  }
  assert.equal(GOOGLE_FILE_TOOL_DEFINITIONS.length, 11)
})
