import type { FastifyReply } from 'fastify'
import type { NativeCommsReturn } from '@nessie/schemas'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { createHash } from 'node:crypto'

const labels: Record<string, readonly [string, string]> = {
  en: ['Open Nessie', 'Continue in browser'],
  cs: ['Otevřít Nessie', 'Pokračovat v prohlížeči'],
  de: ['Nessie öffnen', 'Im Browser fortfahren'],
  es: ['Abrir Nessie', 'Continuar en el navegador'],
  fr: ['Ouvrir Nessie', 'Continuer dans le navigateur'],
  it: ['Apri Nessie', 'Continua nel browser'],
}
const escapeAttribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Some desktop browsers require a click before handing a URL to an installed app.
const launchScript = "window.location.href = document.getElementById('open-app').href;"
const launchHash = createHash('sha256').update(launchScript).digest('base64')

export const sendNativeConsentReturn = (
  reply: FastifyReply,
  target: NativeCommsReturn,
  params: Record<string, string>,
  webUrl: string,
  acceptLanguage?: string,
): FastifyReply => {
  const location = `${nativeConsentCallbackUrl(target.app)}?${new URLSearchParams({ ...params, state: target.state })}`
  reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
  if (target.transport === 'session') return reply.redirect(location)

  const requestedLanguage = acceptLanguage?.split(/[-,;]/, 1)[0]?.trim().toLowerCase() ?? ''
  const lang = Object.hasOwn(labels, requestedLanguage) ? requestedLanguage : 'en'
  const [open, fallback] = labels[lang]!
  return reply
    .header('Content-Security-Policy', `default-src 'none'; script-src 'sha256-${launchHash}'; base-uri 'none'; frame-ancestors 'none'`)
    .type('text/html; charset=utf-8')
    .send(`<!doctype html>
<html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${open}</title>
<p><a id="open-app" href="${escapeAttribute(location)}">${open}</a></p>
<p><a href="${escapeAttribute(webUrl)}">${fallback}</a></p>
<script>${launchScript}</script></html>`)
}
