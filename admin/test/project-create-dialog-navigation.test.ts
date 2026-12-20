import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('CreateProjectDialog navigates to the newly created project via useOpenRoute', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/components/shared/CreateProjectDialog.tsx', import.meta.url)),
    'utf8',
  )
  assert.match(source, /import \{ useOpenRoute \} from '\.\.\/\.\.\/navigation\/useOpenRoute'/)
  assert.match(source, /const openRoute = useOpenRoute\(\)/)
  assert.match(source, /created = await createProject\.mutateAsync\(/)
  assert.match(source, /openRoute\(`\/projects\/\$\{created\.id\}`\)/)
})
