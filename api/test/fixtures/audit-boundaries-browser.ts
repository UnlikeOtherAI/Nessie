import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import Fastify from 'fastify'
import { chromium } from 'playwright-core'
import { PrismaClient } from '@prisma/client'
import { registerBoardSourceAdapter } from '@nessie/board-sources'
import { registerBoardSourceConnectionRoutes } from '../../src/routes/board-sources/connections.js'
import { createOAuthState } from '../../src/routes/board-sources/oauth-state.js'
import { sendApiError } from '../../src/lib/api.js'
import { getAuthorizationToken } from '../../src/services/request-admission.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { cleanupWaitingCard, seedWaitingCard } from '../agent-card-waiting-fixture.js'

// Local, synthetic-provider browser proof; never part of an ordinary/CI test.
if (!process.env.DATABASE_URL?.includes('audit_boundaries')) throw new Error('Use the exclusive audit_boundaries database')
const prisma = new PrismaClient()
const seed = await seedWaitingCard(prisma)
const api = Fastify(), admin = Fastify()
const oldAdminOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
const artifacts = resolve('node_modules/.cache/audit-boundaries-browser')
await mkdir(artifacts, { recursive: true })
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
try {
  let exchanges = 0
  registerBoardSourceAdapter('trello', () => ({ auth: { oauth: {
    exchange: async () => {
      exchanges += 1
      return { externalAccountId: 'synthetic-browser-account', externalTenantId: 'synthetic-tenant',
        grantedScopes: ['read'], credential: { accessToken: 'synthetic-provider-token', scopes: ['read'] } }
    },
  } } }) as never)
  registerBoardSourceConnectionRoutes(api, { prisma, config: { mode: 'local', api: {} },
    encryptionKeyRing: { activeVersion: 'ci-test', keys: { 'ci-test': 'ci-test-dedicated-encryption-root-material' } },
    requireUserActor: () => true, requireActorContext: (request, reply) => {
      if (getAuthorizationToken(request) !== 'synthetic-owner') {
        sendApiError(reply, 401, 'AUTH_REQUIRED', 'Missing bearer'); return null
      }
      return seed.actorContext
    },
  } as unknown as RouteDeps)
  api.get('/health', () => ({ ok: true }))
  const apiOrigin = await api.listen({ host: '127.0.0.1', port: 0 })
  const state = await createOAuthState(prisma, { organizationId: seed.organization.id,
    userId: seed.user.id, provider: 'trello', payload: {} })
  // The simulated opener exercises the server's real phase protocol and sends
  // a bearer request; the actual ConnectSourceDialog is verified by its owner.
  admin.get('/', (_request, reply) => reply.type('text/html').send(`<!doctype html><html><body>
    <button id="connect">Connect Trello</button><p id="status">Ready</p><script>
      let popup; const expected = ${JSON.stringify(state)};
      document.querySelector('#connect').onclick = () => {
        popup = window.open(${JSON.stringify(apiOrigin + '/api/board-sources/connections/trello/callback')}
          + '#state=' + encodeURIComponent(expected) + '&token=synthetic-provider-token');
      };
      window.addEventListener('message', async (event) => {
        const data = event.data;
        if (event.source !== popup || event.origin !== ${JSON.stringify(apiOrigin)}
          || data.source !== 'nessie-board-source' || data.phase !== 'trello-token' || data.state !== expected) return;
        // Same-origin opener endpoint forwards the exact authenticated request
        // so the fixture does not need to weaken production CORS.
        const response = await fetch('/complete', {method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({state:data.state,token:data.token})});
        popup.postMessage({source:'nessie-board-source',phase:'trello-result',state:expected,ok:response.ok},
          ${JSON.stringify(apiOrigin)});
        document.querySelector('#status').textContent = response.ok ? 'Connected' : 'Failed';
      });
    </script></body></html>`))
  admin.post('/complete', async (request, reply) => {
    const response = await api.inject({ method: 'POST', url: '/api/board-sources/connections/trello/complete',
      headers: { authorization: 'Bearer synthetic-owner' }, payload: request.body as Record<string, string> })
    return reply.code(response.statusCode).send(response.json())
  })
  admin.get('/health', () => ({ ok: true }))
  admin.get('/settings/accounts', (request) => ({ route: '/settings/accounts', tab: request.query }))
  const adminOrigin = await admin.listen({ host: '127.0.0.1', port: 0 })
  process.env.NESSIE_ADMIN_PUBLIC_URL = adminOrigin
  assert.equal((await fetch(apiOrigin + '/health')).status, 200)
  assert.equal((await fetch(adminOrigin + '/health')).status, 200)
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH
    ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
  const context = await browser.newContext({ viewport: { width: 900, height: 650 } })
  await context.addInitScript(() => {
    // Keep the popup visible long enough to capture the completed state.
    window.close = () => { document.body.dataset.closeRequested = 'true' }
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(adminOrigin)
  const popupPromise = page.waitForEvent('popup')
  await page.locator('#connect').click()
  const popup = await popupPromise
  popup.on('pageerror', (error) => errors.push(error.message))
  await popup.waitForFunction(() => document.body.dataset.closeRequested === 'true')
  assert.equal(await page.locator('#status').textContent(), 'Connected')
  assert.equal(await popup.locator('#m').textContent(), 'Connected. You can close this window.')
  assert.equal(new URL(popup.url()).hash, '')
  assert.equal(exchanges, 1)
  assert.deepEqual(errors, [])
  await popup.screenshot({ path: resolve(artifacts, 'trello-completed.png') })
  // Ordinary full-page callback fallback goes to the trusted admin, with the
  // existing Accounts/tickets destination preserved.
  const fallback = await context.newPage()
  await fallback.goto(apiOrigin + '/api/board-sources/connections/linear/callback?error=declined&state=unknown')
  await fallback.waitForURL(adminOrigin + '/settings/accounts?tab=tickets')
  console.log(JSON.stringify({ host: 'Maxis', headless: true, exchanges, errors: 0,
    callbackScreenshot: resolve(artifacts, 'trello-completed.png'), fallback: '/settings/accounts?tab=tickets' }))
} finally {
  await browser?.close()
  await api.close(); await admin.close()
  if (oldAdminOrigin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
  else process.env.NESSIE_ADMIN_PUBLIC_URL = oldAdminOrigin
  await cleanupWaitingCard(prisma, seed)
  await prisma.$disconnect()
}
