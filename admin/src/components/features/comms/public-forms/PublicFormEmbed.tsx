import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { CopyField } from '../../../shared/CopyField'
import { Disclosure } from '../../../shared/Disclosure'
import { Section } from '../../../shared/PageBody'

/** What a public form's "Add to your site" tab says, in the caller's own words. */
export type PublicFormEmbedWords = {
  assistant: { copy: string; help: string; show: string; title: string }
  code: { copy: string; help: string; note: string; title: string }
  copied: string
  link: { help: string; label: string; open: string; title: string }
}

/** Copies a text and says so for two seconds, as `CopyField` does; a failed copy leaves the text on screen. */
const CopyButton = ({ copiedLabel, label, primary = false, text }: {
  copiedLabel: string; label: string; primary?: boolean; text: string
}) => {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2_000)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))
  }, [text])
  return (
    <Button compact onClick={copy} variant={primary ? 'primary' : 'secondary'}>
      {copied ? copiedLabel : label}
    </Button>
  )
}

const CodeBlock = ({ label, text }: { label: string; text: string }) => (
  <pre aria-label={label}
    className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3 font-mono text-xs leading-5 text-[color:var(--tx)]">
    {text}
  </pre>
)

/**
 * The three ways a public form reaches people, each one copy: the snippet for
 * a website, the link for everywhere else, and the brief for a coding
 * assistant. Signup forms and contact forms share it.
 */
export const PublicFormEmbed = ({ after, blocked, brief, code, flow, notice, pageUrl, words }: {
  after?: ReactNode
  blocked?: { linkLabel: string; message: string; to: string } | null
  brief: string
  code: string
  flow?: { help: string; steps: readonly string[]; title: string }
  notice?: ReactNode
  pageUrl: string
  words: PublicFormEmbedWords
}) => (
  <div className="grid gap-8">
    {notice ?? (blocked ? (
      <Notice role="alert" tone="warning">
        {blocked.message}{' '}
        <Link className="underline" to={blocked.to}>{blocked.linkLabel}</Link>
      </Notice>
    ) : null)}
    <Section
      actions={<CopyButton copiedLabel={words.copied} label={words.code.copy} primary text={code} />}
      description={words.code.help}
      title={words.code.title}
    >
      <CodeBlock label={words.code.title} text={code} />
      <p className="text-xs text-[color:var(--tx3)]">{words.code.note}</p>
    </Section>
    <Section description={words.link.help} title={words.link.title}>
      <div className="flex flex-wrap items-end gap-3">
        <CopyField className="min-w-0 flex-1" label={words.link.label} value={pageUrl} />
        <a className="admin-button admin-button-secondary admin-button-compact" href={pageUrl} rel="noreferrer" target="_blank">
          {words.link.open}
        </a>
      </div>
    </Section>
    <Section
      actions={<CopyButton copiedLabel={words.copied} label={words.assistant.copy} text={brief} />}
      description={words.assistant.help}
      title={words.assistant.title}
    >
      <Disclosure label={words.assistant.show}>
        <CodeBlock label={words.assistant.title} text={brief} />
      </Disclosure>
    </Section>
    {flow ? (
      <Section description={flow.help} title={flow.title}>
        <ol className="grid list-decimal gap-1 pl-5 text-sm text-[color:var(--tx2)]">
          {flow.steps.map((step, index) => <li key={index}>{step}</li>)}
        </ol>
      </Section>
    ) : after}
  </div>
)
