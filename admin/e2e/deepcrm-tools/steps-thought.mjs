import assert from 'node:assert/strict'

import { openScenario, shoot } from './helpers.mjs'

/**
 * Case 47: the thought process of a DeepCRM run. Every step says what it does
 * — the catalog step names DeepCRM, each call names DeepCRM and the tool's own
 * title — in the worker's words, drawn as they are: no generic "connected app"
 * line, and no id or argument on any of them.
 */

const TOOL_LINES = ['Loading DeepCRM tools.', 'Using DeepCRM: Read workspace model.', 'Using DeepCRM: Create record.']

export const thoughtProcess = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=thought')
  const dialog = page.getByTestId('thought-process-dialog')
  await dialog.getByText('Using DeepCRM: Create record.', { exact: true }).waitFor()
  const lines = await dialog.getByTestId('thought-process-tool').allInnerTexts()
  assert.deepEqual(lines.map((line) => line.replace(/^⚙\s*/u, '').trim()), TOOL_LINES, 'each step in words')
  const log = await dialog.getByTestId('thought-process-log').innerText()
  assert.doesNotMatch(log, /Working with a connected app|mcp_crm_|tool_catalog|deep-crm|[{}]/u)
  const box = await dialog.boundingBox()
  assert.ok(box && box.width <= viewport.width, 'the dialog fits the window')
  await shoot(page, 'thought-process', viewport)
  await close('47 thought-process')
}
