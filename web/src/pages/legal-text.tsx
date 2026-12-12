// A paragraph of a legal page. The two legal pages write the same mailto link
// and the same link to each other, so the tags live here once; the address
// itself stays in code and reaches the catalog text as `{{email}}`.
import type { ReactNode } from 'react'

import { contactEmail } from '../home/content'
import { fill } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'

type Render = (children: ReactNode) => ReactNode

const sharedTags: Record<string, Render> = {
  contact: (children) => <a href={`mailto:${contactEmail}`}>{children}</a>,
  privacy: (children) => <LocalLink to="/privacy">{children}</LocalLink>,
}

export const LegalText = ({ tags, text }: { tags?: Record<string, Render>; text: string }) => (
  <Rich tags={{ ...sharedTags, ...tags }} text={fill(text, { email: contactEmail })} />
)

/** A list whose every item is one catalog string. */
export const BulletList = ({ items }: { items: string[] }) => (
  <ul>
    {items.map((item) => (
      <li key={item}>
        <LegalText text={item} />
      </li>
    ))}
  </ul>
)
