// The prose of /contact. The title, the lede, the route and every link to this
// page come from `registry.ts`; this file starts below the lede.
//
// The form is Nessie's own contact form, embedded with the code the product
// hands out (`contact-snippet.ts`), so the page is also the proof that the
// code works where a customer would put it. An empty `code` means no form
// yet, and the address is the way to write.
import type { ReactNode } from 'react'

import { contactFormEmbed } from '../home/contact-snippet'
import { contactEmail } from '../home/content'
import { EmbeddedSnippet } from '../home/newsletter-signup'
import { fill, useCopy } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { Rich } from '../i18n/rich'

export const ContactPage = ({ code }: { code?: string }) => {
  const copy = useCopy('contact')
  const { tag } = useLocale()
  const embed = code ?? contactFormEmbed(copy.form, tag)
  const mail = { mail: (children: ReactNode) => <a href={`mailto:${contactEmail}`}>{children}</a> }
  return (
    <>
      {embed.trim() ? (
        <EmbeddedSnippet code={embed} label={copy.formLabel} />
      ) : (
        <p><Rich tags={mail} text={fill(copy.writeTo, { email: contactEmail })} /></p>
      )}
      <h2>{copy.next.title}</h2>
      <p>{copy.next.text}</p>
      <p><Rich tags={mail} text={fill(copy.next.direct, { email: contactEmail })} /></p>
    </>
  )
}
