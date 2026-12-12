import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

import type { FastifyInstance } from 'fastify'

import { WEBSITE_CHAT_SCRIPT_PATH } from '../services/comms/website-chat/widget-record.js'

/*
 * The one script a team's website loads for its chat bubble
 * (docs/plans/2026-10-16-website-chat/api.md → Public routes): the built
 * `@nessie/website-chat` loader, read once when the routes are registered and
 * served unchanged by every replica. A build without it fails to start rather
 * than answering 404 to every website. The path is static, so it wins over the
 * keyed public routes under the same `/api/widget/v1/` family.
 */

export type WebsiteChatScript = { body: Buffer; etag: string }

/** `packages/website-chat/dist/chat.js`, found through the package the API depends on. */
const websiteChatScriptPath = (): string =>
  resolve(dirname(createRequire(import.meta.url).resolve('@nessie/website-chat')), '../dist/chat.js')

export const readWebsiteChatScript = (path = websiteChatScriptPath()): WebsiteChatScript => {
  const body = readFileSync(path)
  if (body.length === 0) throw new Error(`The website chat script at ${path} is empty; build @nessie/website-chat`)
  return { body, etag: `"${createHash('sha256').update(body).digest('base64url')}"` }
}

/** Whether an `If-None-Match` header names this entity tag (weak comparison, as RFC 9110 asks for a GET). */
const matchesEtag = (header: string | string[] | undefined, etag: string): boolean => {
  const values = (Array.isArray(header) ? header.join(',') : header ?? '').split(',').map((value) => value.trim())
  return values.some((value) => value === '*' || value.replace(/^W\//, '') === etag)
}

export const registerWebsiteChatScriptRoute = (
  app: FastifyInstance,
  script: WebsiteChatScript = readWebsiteChatScript(),
): void => {
  app.get(WEBSITE_CHAT_SCRIPT_PATH, { config: { public: true } }, async (request, reply) => {
    reply
      .header('cache-control', 'public, max-age=3600')
      .header('etag', script.etag)
      // Loaded by other sites' pages: the response must be usable cross-site.
      .header('cross-origin-resource-policy', 'cross-origin')
    if (matchesEtag(request.headers['if-none-match'], script.etag)) return reply.code(304).send()
    return reply.header('content-type', 'text/javascript; charset=utf-8').send(script.body)
  })
}
