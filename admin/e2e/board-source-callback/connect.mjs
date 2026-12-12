import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { callbackPage } from '../../../api/src/routes/board-sources/callback-page.ts'
import { createBoardSettingsFixtures, ids } from '../board-columns/fixtures.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const fixtures = createBoardSettingsFixtures()
const boardPath = '/projects/' + ids.project + '/boards/' + ids.localBoard + '/settings?tab=sources'
const startState = 'synthetic-state'
const fixtureToken = 'fixture-provider-grant'
const root = '/api/v1/tasks/board-sources/connections/trello'
let confirmed, redeemed = false
const provider = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  if (path === root + '/launch' && req.method === 'POST') {
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const form = new URLSearchParams(Buffer.concat(parts).toString())
    const state = form.get('state'), proof = form.get('proof')
    if (state !== startState || createHash('sha256').update(proof).digest('hex') !== confirmed) {
      return res.writeHead(403).end()
    }
    res.setHeader('content-type', 'text/html')
    return res.end(`<script>sessionStorage.setItem('nessie.board.trello.return',
      ${JSON.stringify(JSON.stringify({ state, proof }))});location.replace('/authorize')</script>`)
  }
  if (path === '/authorize') {
    res.setHeader('content-type', 'text/html')
    return res.end(`<a href="${root}/callback?state=${startState}#token=${fixtureToken}">Grant access</a>`)
  }
  if (path === root + '/callback') {
    res.setHeader('content-type', 'text/html')
    return res.end(callbackPage(false, '', ADMIN_URL, true, boardPath + '&connect=trello', true))
  }
  if (path === root + '/redeem' && req.method === 'POST') {
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const body = JSON.parse(Buffer.concat(parts).toString())
    redeemed = !req.headers.authorization && body.token === fixtureToken && body.state === startState
      && createHash('sha256').update(body.proof).digest('hex') === confirmed
    res.writeHead(redeemed ? 200 : 403)
    return res.end()
  }
  res.writeHead(404).end()
})
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve))
const callbackOrigin = 'http://127.0.0.1:' + provider.address().port
let admin, browser
try {
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const context = await browser.newContext()
  await context.addInitScript(origin => {
    if (location.origin === origin) localStorage.setItem('nessie.admin.token', 'fixture-signed-in')
  }, ADMIN_URL)
  await context.route('**/*', route => {
    const { origin } = new URL(route.request().url())
    return [ADMIN_URL, callbackOrigin].includes(origin) ? route.fallback() : route.abort()
  })
  await context.route(ADMIN_URL + '/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === '/api/v1/tasks/board-sources/providers') return json([{ provider: 'trello', methods: ['oauth'] }])
    if (path === root + '/start') {
      assert.equal(req.postDataJSON().returnPath, boardPath + '&connect=trello')
      return json({ authorizeUrl: callbackOrigin + '/authorize', callbackOrigin, confirmationState: startState })
    }
    if (path === root + '/confirm') {
      const body = req.postDataJSON()
      if (!req.headers().authorization || body.state !== startState || Object.keys(body).sort().join() !== 'challenge,state') {
        return route.fulfill({ status: 403 })
      }
      confirmed = body.challenge
      return json({ confirmed: true, callbackOrigin })
    }
    if (path === '/api/v1/tasks/board-sources/connections') return json(redeemed ? [{
      id: ids.connection, provider: 'trello', status: 'active', isOwnedByViewer: true, externalAccountId: 'qa-trello',
    }] : [])
    if (path.endsWith('/containers')) return json([{ key: 'board', container: { boardId: 'board' }, label: 'QA Trello board' }])
    return fixtures.respond(route, req)
  })
  const page = await context.newPage()
  await page.goto(ADMIN_URL + boardPath)
  await page.getByRole('button', { name: 'Connect a source', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Sign in to Trello/ }).click()
  await page.getByText('Grant access', { exact: true }).click()
  await page.getByRole('dialog').getByLabel('What to bring in').selectOption('board')
  assert.ok(redeemed && confirmed, 'the refreshed picker lists the newly authorized account')
  assert.equal(context.pages().length, 1)
  console.log('Passed board settings → Trello grant → authenticated confirmation → refreshed board picker.')
} finally {
  await browser?.close()
  await stopProcess(admin)
  await new Promise(resolve => provider.close(resolve))
}
