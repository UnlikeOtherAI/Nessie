// The prose of /contact. The title, the lede, the route and every link to this
// page come from `registry.ts`; this file starts below the lede.
//
// The form is Nessie's own contact form, embedded with the code the product
// hands out (`contact-snippet.ts`), so the page is also the proof that the
// code works where a customer would put it. Until it is pasted, the address
// is the way to write.
import { contactFormEmbed } from '../home/contact-snippet'
import { contactEmail } from '../home/content'
import { EmbeddedSnippet } from '../home/newsletter-signup'

export const ContactPage = ({ code = contactFormEmbed }: { code?: string }) => (
  <>
    {code.trim() ? (
      <EmbeddedSnippet code={code} label="Contact form" />
    ) : (
      <p>
        Write to <a href={`mailto:${contactEmail}`}>{contactEmail}</a> and we will answer within one working day.
      </p>
    )}
    <h2>What happens next</h2>
    <p>
      A person on the Nessie team reads every message and answers by email. If you ask for news, you get one email
      to confirm the address first, and nothing more until you do.
    </p>
    <p>
      You can also write to <a href={`mailto:${contactEmail}`}>{contactEmail}</a> directly.
    </p>
  </>
)
