import { useEffect } from 'react'

declare global {
  /** The queue the embed script reads: configs pushed before it loads, and its own `push` once it has. */
  interface Window { nessieSignup?: unknown[] }
}

/**
 * A public form on a Nessie page as a website would hold it: the renderer's
 * own markup, its config pushed to the embed script's queue, and the
 * scripts loaded the way any site loads them, each once. So a hosted page
 * and a pasted snippet are one thing, for signup forms and contact forms
 * alike.
 */
export const HostedFormMount = ({ config, markup, scripts }: {
  config: unknown
  /** The renderer's markup, every value escaped by it. */
  markup: string
  scripts: readonly string[]
}) => {
  useEffect(() => {
    const queue = window.nessieSignup ?? []
    window.nessieSignup = queue
    queue.push(config)
    for (const src of scripts) {
      if (document.querySelector(`script[src="${src}"]`)) continue
      const script = document.createElement('script')
      script.src = src
      script.async = true
      script.defer = true
      document.body.append(script)
    }
  }, [config, scripts])
  // The one place raw HTML is set on a hosted page: the renderer's own, escaped output.
  return <div dangerouslySetInnerHTML={{ __html: markup }} />
}

/** A hosted page's landing: one heading and one line. */
export const PublicFormLanding = ({ lead, title }: { lead: string; title: string }) => (
  <div className="grid gap-3">
    <h1 className="text-lg font-semibold">{title}</h1>
    <p className="text-sm text-[color:var(--tx2)]">{lead}</p>
  </div>
)
