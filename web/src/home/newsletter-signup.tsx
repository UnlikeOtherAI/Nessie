import { useEffect, useMemo, useRef } from 'react'

import { newsletterSignupEmbed } from './newsletter-snippet'

export type EmbedScript = { src: string | null; text: string }

/**
 * A pasted snippet, taken apart the one way a React page can run it: the
 * markup, and the scripts in document order. `innerHTML` never runs a script,
 * so each is re-created as a real element after the markup is in place — the
 * external one by its `src`, the inline one by its text. This is what any
 * site built on React does with a Mailchimp-style snippet; the snippet itself
 * is pasted unchanged.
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

/** The pasted snippet on the page: its markup drawn, its scripts run once, in order. */
export const EmbeddedSnippet = ({ code, label }: { code: string; label: string }) => {
  const { html, scripts } = useMemo(() => splitEmbed(code), [code])
  // Strict mode mounts twice; the scripts must run once, or the form is wired twice.
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return undefined
    ran.current = true
    const elements = scripts.map((script) => {
      const element = document.createElement('script')
      if (script.src) {
        element.src = script.src
        element.async = true
      } else {
        element.text = script.text
      }
      document.body.append(element)
      return element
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
 * Nothing is drawn until a snippet is pasted (newsletter-snippet.ts).
 */
export function NewsletterSignup({ code = newsletterSignupEmbed }: { code?: string }) {
  if (!code.trim()) return null
  return (
    <section className="n-section n-newsletter" id="newsletter">
      <div className="n-container n-newsletter-inner">
        <EmbeddedSnippet code={code} label="Newsletter signup" />
      </div>
    </section>
  )
}
