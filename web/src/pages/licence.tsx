import { SelfHostingTerms } from '../home/self-hosting'

// Render the distribution's LICENSE verbatim in its original language. The
// only Markdown it uses is headings, numbered paragraphs and a standalone URL.
export function LicencePage({ source = import.meta.env.NESSIE_LICENCE }: { source?: string }) {
  return (
    <>
      <SelfHostingTerms fullPage />
      <section lang="en" dir="ltr" id="licence-text">
        {source.trim().split(/\r?\n\r?\n/).map((block) => {
          const text = block.replace(/\r?\n/g, ' ')
          if (text.startsWith('### ')) return <h3 key={text}>{text.slice(4)}</h3>
          if (text.startsWith('## ')) return <h2 key={text}>{text.slice(3)}</h2>
          if (text.startsWith('# ')) return <h2 key={text}>{text.slice(2)}</h2>
          if (text.startsWith('https://')) return <p key={text}><a href={text}>{text}</a></p>
          return <p key={text}>{text}</p>
        })}
      </section>
    </>
  )
}
