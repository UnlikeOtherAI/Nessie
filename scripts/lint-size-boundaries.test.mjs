import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

const lint = new ESLint()
test('the actual root lint policy follows its own size boundary', async () => {
  const [result] = await lint.lintFiles(['eslint.config.js'])
  assert.equal(result.errorCount, 0, JSON.stringify(result.messages))
})

for (const filePath of ['api/src/routes/agents.ts', 'api/src/routes/dashboards.ts',
  'api/src/routes/knowledge-base.ts', 'eslint.config.js']) {
  test(filePath + ' rejects 501 code lines', async () => {
    const [result] = await lint.lintText('const sentinel = 1\n' + 'void sentinel\n'.repeat(500), { filePath })
    assert.ok(result.messages.some((message) => message.ruleId === 'max-lines'),
      'Every named responsibility boundary must enforce the existing 500-code-line cap')
  })
}
