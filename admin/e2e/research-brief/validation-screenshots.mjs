import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(homedir(), '.nessie', 'testing', 'form-validation-product-secondary', mode, 'research-brief')
const ORG = '10000000-0000-4000-8000-000000000001'
const TEAM = '10000000-0000-4000-8000-000000000002'
const ME = '20000000-0000-4000-8000-000000000001'
const session = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: ORG,
    projectId: '10000000-0000-4000-8000-0000000000b1', teamId: TEAM },
  session: { issuedAt: '2026-09-23T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
  user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: ME, roleIds: ['member'] },
}
const routeSession = async (context) => {
  await context.route('**/api/auth/me', async (route) => route.fulfill({ json: { data: session } }))
  await context.route('**/api/shell/boot*', async (route) =>
    route.fulfill({ json: { data: shellBootFixture(session) } }))
}
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { height: 900, width } })
    await routeSession(page.context())
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/research-brief/index.html`)
    await page.locator('[data-ready="true"]').waitFor()
    await page.getByTestId('composer-research-button').click()
    const form = page.getByTestId('research-brief-new')
    const topic = form.getByRole('textbox').first()
    await topic.fill('x')
    const submit = form.getByRole('button', { name: 'Plan with DeepWater' })
    if (mode === 'before') {
      assert.equal(await submit.isDisabled(), true)
    } else {
      await submit.click()
      await form.getByText('Enter a research question between 3 and 20,000 characters.', { exact: true }).waitFor()
      assert.equal(await page.getByTestId('research-brief-replying').count(), 0)
      assert.equal(await page.evaluate(() => window.__research.calls.filter((call) => call.method === 'POST').length), 0)
    }
    await page.screenshot({ path: resolve(output, `invalid-topic-${width}.png`), fullPage: false })
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(`Research Brief ${mode} screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
