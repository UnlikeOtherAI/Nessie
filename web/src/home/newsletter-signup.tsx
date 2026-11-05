import { useEffect, useMemo } from 'react'

import { useCopy } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { newsletterSignupEmbed } from './newsletter-snippet'

export type EmbedScript = { src: string | null; text: string }

/**
 * Split Nessie's generated snippet into markup and script descriptors.
 * `innerHTML` cannot run scripts; the external script is loaded as an element,
 * while its inline companion is parsed as JSON configuration. The snippet
 * stays pasted unchanged and the site's CSP need not permit inline JavaScript.
 */
export const splitEmbed = (code: string): { html: string; scripts: EmbedScript[] } => {
  const scripts: EmbedScript[] = []
  const html = code.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_match, attributes: string, text: string) => {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1] ?? null
    scripts.push({ src, text })
    return ''
  })
  return { html, scripts }
}

/** Nessie's generated inline tag is a JSON config push; read its data without executing inline JavaScript. */
const queueEmbedConfig = (text: string): void => {
  const prefix = '(window.nessieSignup=window.nessieSignup||[]).push('
  const suffix = ');'
  const source = text.trim()
  if (!source.startsWith(prefix) || !source.endsWith(suffix)) {
    throw new Error('The Nessie form snippet has an unknown inline script.')
  }
  const config: unknown = JSON.parse(source.slice(prefix.length, -suffix.length))
  const global = window as Window & { nessieSignup?: unknown[] }
  global.nessieSignup ??= []
  global.nessieSignup.push(config)
}

/** The pasted snippet on the page: its markup drawn, and its config queued without an inline script. */
export const EmbeddedSnippet = ({ code, label }: { code: string; label: string }) => {
  const { html, scripts } = useMemo(() => splitEmbed(code), [code])
  useEffect(() => {
    const elements = scripts.flatMap((script) => {
      if (!script.src) {
        queueEmbedConfig(script.text)
        return []
      }
      const element = document.createElement('script')
      element.src = script.src
      element.async = true
      document.body.append(element)
      return [element]
    })
    return () => { for (const element of elements) element.remove() }
  }, [scripts])
  // The markup is Nessie's own embed code, pasted by hand: the one place this site sets raw HTML.
  return <div aria-label={label} className="n-embed" dangerouslySetInnerHTML={{ __html: html }} />
}

/**
 * The newsletter signup near the foot of the page — Nessie's own signup form,
 * embedded on Nessie's own site with the code the product hands out, so the
 * page is also the proof that the code works where a customer would put it.
 * Its words come from the newsletter catalog (newsletter-snippet.ts); an empty
 * `code` draws nothing.
 */
export function NewsletterSignup({ code }: { code?: string }) {
  const copy = useCopy('newsletter')
  const { tag } = useLocale()
  const embed = code ?? newsletterSignupEmbed(copy, tag)
  if (!embed.trim()) return null
  return (
    <section className="n-section n-newsletter" id="newsletter">
      <div className="n-container n-newsletter-inner">
        <EmbeddedSnippet code={embed} label={copy.label} />
      </div>
    </section>
  )
}
