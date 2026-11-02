import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'

const scriptPath = (): string => resolve(dirname(createRequire(import.meta.url)
  .resolve('@nessie/site-agent-browser')), '../dist/site-agent.js')

export const readSiteAgentScript = (path = scriptPath()): Buffer => {
  const body = readFileSync(path)
  if (!body.length) throw new Error('Build @nessie/site-agent-browser before starting the API.')
  return body
}

/** Registration fails before listen when the built standalone loader is missing or empty. */
export const registerSiteAgentScriptRoute = (app: FastifyInstance, body = readSiteAgentScript()): void => {
  if (!body.length) throw new Error('Build @nessie/site-agent-browser before starting the API.')
  const etag = '"' + createHash('sha256').update(body).digest('hex') + '"'
  app.get('/api/site-agent/script.js', { config: { public: true, cors: false } }, async (request, reply) => {
    reply.header('Content-Type', 'text/javascript; charset=utf-8')
      .header('Cache-Control', 'public, no-cache')
      .header('ETag', etag)
      .header('Cross-Origin-Resource-Policy', 'cross-origin')
      .header('X-Content-Type-Options', 'nosniff')
    return request.headers['if-none-match'] === etag ? reply.code(304).send() : reply.send(body)
  })
}
