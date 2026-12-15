import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergeConfig, type ConfigEnv, type Plugin } from 'vite'
import base from '../../vite.config'

// Run the real admin against explicit HTTP failure fixtures, driven only through Kelpie.
// This config is never part of an ordinary build or development server.
const states = {
  provider: ['provider_setup_required', 'CLOUD_BROWSER_NO_CONNECTION', 404],
  repair: ['provider_attention', 'CLOUD_BROWSER_AUTH_FAILED', 400],
  setup: ['billing_setup_required', 'CLOUD_BROWSER_BILLING_SETUP_REQUIRED', 503],
  access: ['billing_access_required', 'CLOUD_BROWSER_BILLING_ACCESS_REQUIRED', 403],
  outage: ['billing_unavailable', 'CLOUD_BROWSER_BILLING_UNAVAILABLE', 503],
  credits: ['ready', 'CLOUD_BROWSER_INSUFFICIENT_CREDITS', 402],
  budget: ['ready', 'CLOUD_BROWSER_BUDGET_EXCEEDED', 402],
  payment: ['ready', 'CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED', 402],
  paymentGate: ['ready', 'BILLING_ACCESS_REQUIRED', 402],
  outageGate: ['ready', 'BILLING_ACCESS_UNAVAILABLE', 503],
} as const

const fixture: Plugin = {
  name: 'browser-billing-manual-fixture',
  enforce: 'pre',
  configureServer(server) {
    if (process.env.NESSIE_BROWSER_BILLING_FIXTURE !== '1')
      throw new Error('The browser billing HTTP fixture requires explicit opt-in.')
    const path = process.env.NESSIE_BROWSER_BILLING_FIXTURE_STATE
    if (!path) throw new Error('Set the browser billing fixture state file.')
    let opens = 0
    server.middlewares.use((request, response, next) => {
      const url = new URL(request.url ?? '/', 'http://localhost')
      const availability = url.pathname === '/api/v1/executors/browser-cloud/availability'
      const resume = request.method === 'POST' && /^\/api\/v1\/executors\/threads\/[^/]+\/browser\/direct\/resume$/.test(url.pathname)
      const proof = url.pathname === '/_manual/browser-billing-proof'
      if (!availability && !resume && !proof) return next()
      response.setHeader('Content-Type', 'application/json')
      response.setHeader('Cache-Control', 'no-store')
      try {
        const mode = readFileSync(resolve(path), 'utf8').trim() as keyof typeof states
        const state = states[mode]
        if (!state) throw new Error('Unknown fixture state')
        if (proof) return response.end(JSON.stringify({ mode, opens }))
        if (resume) {
          opens++
          request.resume()
          response.statusCode = state[2]
          return response.end(JSON.stringify({ error: { code: state[1], message: 'Synthetic billing refusal' } }))
        }
        const tariff = state[0] === 'ready'
          ? { pricePerMinute: '0.0022', roundingSeconds: 60, minimumSeconds: 60 } : null
        response.end(JSON.stringify({ data: { available: state[0] === 'ready', reason: state[0], tariff } }))
      } catch {
        response.statusCode = 503
        response.end(JSON.stringify({ error: { code: 'MANUAL_FIXTURE_UNAVAILABLE' } }))
      }
    })
  },
}

export default (env: ConfigEnv) => mergeConfig(base(env), { plugins: [fixture] })
