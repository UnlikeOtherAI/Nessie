import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { executeBuiltinTool } from '../../src/run/tools.js'
import { answerOf, seedSpreadsheetRun } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('a refused bare GBP format cannot clear saved formatting or advance the durable workbook', async (t) => {
  const fixture = await seedSpreadsheetRun('sheet-gbp-format')
  t.after(fixture.cleanup)
  const call = async (tool: string, args: Record<string, unknown>, refusal = false) => {
    const result = await executeBuiltinTool(tool, args, { ...fixture.context, toolCallId: randomUUID() })
    assert.equal(result.success, true, result.output)
    const answer = answerOf(result)
    if (!refusal) assert.equal(answer.error, undefined, JSON.stringify(answer))
    return answer
  }
  const { pageId } = await call('sheet_create', { spaceId: fixture.spaceId, title: 'Quotes' })
  await call('sheet_write_range', { pageId, range: 'A1', rows: [[90, '=A1*1.36', 'Not stated']] })
  await call('sheet_format_range', { pageId, range: 'A1:C1', style: { bold: true, numberFormat: '"£"#,##0.00' } })
  const before = await fixture.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: String(pageId) } })
  const versions = await fixture.prisma.knowledgePageVersion.count({ where: { pageId: String(pageId) } })
  const refused = await call('sheet_format_range', {
    pageId, range: 'A1:C1', clear: true, style: { bold: false, numberFormat: '£#,##0.00' },
  }, true)
  assert.equal(refused.code, 'SPREADSHEET_BATCH_REJECTED')
  assert.equal(refused.error,
    'Unsupported unquoted £ in number format. Quote the currency symbol, for example "£"#,##0.00.')
  const after = await fixture.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: String(pageId) } })
  assert.equal(after.headSeq, before.headSeq)
  assert.equal(await fixture.prisma.knowledgePageVersion.count({ where: { pageId: String(pageId) } }), versions)
  const display = await call('sheet_read_range', { pageId, range: 'A1:C1', includeStyles: true })
  assert.deepEqual(display.rows, [['£90.00', '£122.40', 'Not stated']])
  const styles = display.styles as Array<Array<{ bold: boolean; numberFormat: string }>>
  assert.equal(styles[0]?.[0]?.bold, true)
  assert.equal(styles[0]?.[0]?.numberFormat, '"£"#,##0.00')
  const contents = await call('sheet_read_range', { pageId, range: 'A1:B1', values: 'raw' })
  assert.deepEqual(contents.rows, [['90', '=A1*1.36']])
  const correctedContext = { ...fixture.context, toolCallId: randomUUID() }
  const correct = () => executeBuiltinTool('sheet_format_range', {
    pageId, range: 'A1:C1', clear: true, style: { numberFormat: '"£"#,##0.00' },
  }, correctedContext)
  const corrected = await correct()
  assert.equal(corrected.success, true, corrected.output)
  assert.equal(answerOf(corrected).error, undefined, corrected.output)
  assert.deepEqual((await call('sheet_read_range', { pageId, range: 'A1:C1' })).rows,
    [['£90.00', '£122.40', 'Not stated']])
  const correctedHead = await fixture.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: String(pageId) } })
  assert.equal(correctedHead.headSeq, before.headSeq + 2n, 'clear and style each land once')
  const replay = await correct()
  assert.equal(replay.success, true, replay.output)
  assert.equal((answerOf(replay).outcome as { replayed: boolean }).replayed, true)
  assert.equal((await fixture.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: String(pageId) } })).headSeq,
    correctedHead.headSeq, 'replaying the tool cannot clear the corrected style or add a batch')
  assert.deepEqual((await call('sheet_read_range', { pageId, range: 'A1:C1' })).rows,
    [['£90.00', '£122.40', 'Not stated']])
})
