import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'

const scriptPath = (): string => resolve(dirname(createRequire(import.meta.url)
  .resolve('@nessie/site-agent-browser')), '../dist/site-agent.js')

/** The public standalone loader has no credentials; Turbo builds it before the API. */
export const registerSiteAgentScriptRoute = (app: FastifyInstance, body = readFileSync(scriptPath())): void => {
  if (!body.length) throw new Error('Build @nessie/site-agent-browser before starting the API.')
  app.get('/api/site-agent/script.js', { config: { public: true, cors: false } }, async (_request, reply) => reply
    .header('Content-Type', 'text/javascript; charset=utf-8')
    .header('Cache-Control', 'public, max-age=3600')
    .header('Cross-Origin-Resource-Policy', 'cross-origin')
    .header('X-Content-Type-Options', 'nosniff').send(body))
}
