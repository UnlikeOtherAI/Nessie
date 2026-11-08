import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readNginxDocumentPolicy } from '../../../packages/spreadsheet/test/support/nginx-document-policy.mjs'

// Exercise the actual hosted policy while retaining Vite's development runtime.
// Its refresh preamble is served as an external same-origin module, never allowed
// with unsafe-inline or unsafe-eval. Production already serves external scripts.
export const enforceHostedBillingPolicy = async (context, adminUrl) => {
  const source = await readFile(new URL('../../../infrastructure/docker/admin-nginx.conf',
    import.meta.url), 'utf8')
  const policy = readNginxDocumentPolicy(source, ['/']).headers.get('content-security-policy')?.value
  assert.ok(policy, 'the hosted admin policy must exist')
  assert.ok(!policy.includes("'unsafe-eval'"))
  let preamble = ''
  await context.route(`${adminUrl}/__billing-dev-preamble.mjs`, (route) => route.fulfill({
    contentType: 'text/javascript', body: preamble,
  }))
  await context.route(`${adminUrl}/**`, async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const body = (await response.text()).replace(/<script type="module">([\s\S]*?)<\/script>/,
      (_tag, script) => {
        preamble = script
        return '<script type="module" src="/__billing-dev-preamble.mjs"></script>'
      })
    const headers = { ...response.headers(), 'content-security-policy': policy }
    delete headers['content-length']
    delete headers['content-encoding']
    await route.fulfill({ response, body, headers })
  })
}
