// The tags of a translated sentence that are links to pages of this site.
//
// `See the <privacy>privacy policy</privacy>.` is rendered with
// `<Rich tags={linkTags({ privacy: '/privacy' })} …/>`: the catalog names the
// tag, the page names the English path, and `LocalLink` writes the address in
// the reader's language.

import type { ReactNode } from 'react'

import { LocalLink } from './paths'

type Render = (children: ReactNode) => ReactNode

export const linkTags = (targets: Record<string, string>): Record<string, Render> =>
  Object.fromEntries(
    Object.entries(targets).map(([tag, to]): [string, Render] => [
      tag,
      (children) => <LocalLink to={to}>{children}</LocalLink>,
    ]),
  )
