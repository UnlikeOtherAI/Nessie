import { readFileSync } from 'node:fs'

import { NEWSLETTER_SIGNUP_PUBLIC_PATHS } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

/**
 * The script every signup form's snippet loads, and the hosted page with it
 * (docs/standards/newsletter.md → "Signup forms"). It is the same file for
 * every form on every site and holds nothing of any team's, so it is public
 * and cached; an hour lets a change reach every site within the hour. A
 * `<script src>` is not a CORS request, so it carries no CORS headers.
 *
 * The source is plain ES5; the API's build writes it minified beside the
 * compiled routes (`scripts/copy-static.mjs`), and the dev server, running the
 * sources, serves it as written. It is read once, when the route is
 * registered: a build that left it behind fails the API's start instead of
 * serving an empty script to every site.
 */
export const NEWSLETTER_EMBED_SCRIPT_FILE = new URL('../newsletter-embed/embed.js', import.meta.url)

export const registerNewsletterEmbedRoute = (app: FastifyInstance): void => {
  const script = readFileSync(NEWSLETTER_EMBED_SCRIPT_FILE)
  app.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.script, { config: { public: true } }, async (_request, reply) =>
    reply
      .header('content-type', 'application/javascript; charset=utf-8')
      .header('cache-control', 'public, max-age=3600')
      .header('x-content-type-options', 'nosniff')
      .send(script))
}
