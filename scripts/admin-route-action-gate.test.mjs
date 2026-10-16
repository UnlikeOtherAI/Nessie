import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

test('the route-action gate rejects raw router imports, including aliases, in a page', async () => {
  const eslint = new ESLint()
  for (const specifier of ['useNavigate', 'useNavigate as raw']) {
    const [result] = await eslint.lintText(`import { ${specifier} } from 'react-router-dom'`, {
      filePath: 'admin/src/pages/RouteBoundaryExample.tsx',
    })
    assert.ok(result.messages.some((message) => message.ruleId === 'no-restricted-imports'))
  }
  const [allowed] = await eslint.lintText("import { Link } from 'react-router-dom'", {
    filePath: 'admin/src/pages/RouteBoundaryExample.tsx',
  })
  assert.ok(!allowed.messages.some((message) => message.ruleId === 'no-restricted-imports'))
})
