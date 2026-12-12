// Every page on family.nessie.works. The family site is a second site built
// from this package: its own root page, its own addresses, the same languages.
// `routes.tsx` draws its routes from this list and the prerender its files.

import type { ComponentType } from 'react'

import { useCopy, type CopyGetter, type Namespace } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { FamilyShell } from './chrome'
import { FinalCall, HowItWorks, Parents, Price, Questions } from './closing'
import { helpPath, startPath } from './content'
import { Features, Helpers } from './features'
import { FamilyHelp } from './help'
import { FamilyHero } from './hero'
import { FamilyStart } from './start'

export type FamilyPage = {
  /** The English path; each language serves it at its own address. */
  path: string
  /** Catalogs the page reads beyond `common`. */
  namespaces: Namespace[]
  head: (get: CopyGetter) => { title: string; description: string }
  Component: ComponentType
}

function FamilyHome() {
  return (
    <FamilyShell>
      <main>
        <FamilyHero />
        <Helpers />
        <Features />
        <Parents />
        <HowItWorks />
        <Price />
        <Questions />
        <FinalCall />
      </main>
    </FamilyShell>
  )
}

/** Catalogs the family site's not-found page reads. */
export const familyNotFoundNamespaces: Namespace[] = ['common', 'family']

export function FamilyNotFound() {
  const copy = useCopy('common').notFound
  return (
    <FamilyShell>
      <main className="f-section">
        <div className="f-container">
          <h1 className="f-h2">{copy.title}</h1>
          <p className="f-lede">{copy.lede}</p>
          <p className="f-actions"><LocalLink className="f-btn" to="/">{copy.home}</LocalLink></p>
        </div>
      </main>
    </FamilyShell>
  )
}

export const familyPages: FamilyPage[] = [
  {
    Component: FamilyHome,
    head: (get) => get('family').meta,
    namespaces: ['family'],
    path: '/',
  },
  {
    Component: FamilyStart,
    head: (get) => get('familyStart').meta,
    namespaces: ['family', 'familyStart'],
    path: startPath,
  },
  {
    Component: FamilyHelp,
    head: (get) => get('familyHelp').meta,
    namespaces: ['family', 'familyHelp'],
    path: helpPath,
  },
]
