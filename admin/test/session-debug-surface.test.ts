import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
test('debug export contains only app URL and issued code', () => {
  const source = read('lib/session-debug-export.ts')
  assert.match(source, /JSON.stringify\(\{ url: payload.data.url, token:/)
  assert.doesNotMatch(source, /document.cookie|localStorage|decodeJwt/)
})
test('account menu and Advanced reuse the debug dialog without a floating shell issuer', () => {
  assert.doesNotMatch(read('layouts/AdminShellLayout.tsx'), /SessionDebugCode/)
  assert.match(read('layouts/admin-shell/UserMenuTrigger.tsx'), /<SessionDebugCode open=\{debugOpen\}/)
  assert.match(read('pages/admin/SessionDebugPage.tsx'), /<SessionDebugCode open=\{open\}/)
  assert.match(read('components/shared/LoginSessionImportButton.tsx'), /parseSessionDebugImport/)
})
