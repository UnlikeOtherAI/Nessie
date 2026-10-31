import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const server = await createServer({ configFile: false, root, appType: 'custom', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false } })
server.middlewares.use((request, response, next) => {
  if (request.url === '/') {
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>Learning dispatch checks</title><main></main><script type="module" src="/e2e/learning/fixture.ts"></script>')
  } else next()
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`)
    await page.waitForFunction(() => window.learningFixture)
    const inspect = () => page.evaluate(() => window.learningFixture.inspect())
    let snapshot = await inspect()
    assert.equal(snapshot.targets.length, 1, 'unknown, logout and external controls cannot be learning targets')
    assert.equal(snapshot.unreviewedLinks, 2)
    assert.equal(JSON.stringify(snapshot).includes('Private record content'), false)
    for (const change of ['stop', 'change', 'changeHref', 'human']) {
      await page.evaluate(() => window.learningFixture.reset())
      snapshot = await inspect()
      await page.evaluate((ref) => { window.learningFixture.block(); window.learningFixture.begin(ref) }, snapshot.targets[0].ref)
      await page.waitForFunction(() => window.learningFixture.prepared())
      if (change === 'human') await page.getByLabel('Human field').fill('human took control')
      else await page.evaluate((method) => window.learningFixture[method](), change)
      const result = await page.evaluate(() => window.learningFixture.settle())
      assert.equal(result.status, 'failed', `${change}: ${JSON.stringify(result)}`)
      assert.deepEqual(await page.evaluate(() => window.learningFixture.calls()), [])
    }
    await page.evaluate(() => window.learningFixture.reset())
    snapshot = await inspect()
    assert.equal((await page.evaluate((ref) => window.learningFixture.click(ref), snapshot.targets[0].ref)).status, 'dispatched')
    assert.deepEqual(await page.evaluate(() => window.learningFixture.calls()), ['products'])
    assert.equal(new URL(page.url()).pathname, '/products')
    await page.close()
  }
  console.log('Learning dispatch passed at 1280px and 390px: exact target, Stop, changed policy/destination, human input, safe navigation and private-content exclusion.')
} finally { await browser?.close(); await server.close() }
