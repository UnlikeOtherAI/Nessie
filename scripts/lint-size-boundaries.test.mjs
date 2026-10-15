import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

const lint = new ESLint()
test('the actual root lint policy follows its own size boundary', async () => {
  const [result] = await lint.lintFiles(['eslint.config.js'])
  assert.equal(result.errorCount, 0, JSON.stringify(result.messages))
})

const boundaryFiles = [
  'api/src/routes/agents.ts',
  'api/src/routes/dashboards.ts',
  'api/src/routes/knowledge-base.ts',
  'eslint.config.js',
]

for (const filePath of boundaryFiles) {
  test(`${filePath} rejects a 501-code-line module`, async () => {
    const source = `const sentinel = 1\n${'void sentinel\n'.repeat(500)}`
    const [result] = await lint.lintText(source, { filePath })
    assert.ok(result.messages.some((message) => message.ruleId === 'max-lines'),
      'the source boundary must enforce the cap rather than exempt the entire file')
  })
}
