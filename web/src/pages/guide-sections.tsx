import type { ReactNode } from 'react'

import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'

// A docs guide page drawn from its catalog (skills/product-docs/SKILL.md §3):
// each section's words live in the catalog, and its stable English id, its
// screenshot and the pages its links open stay here, in code. A section may
// carry prose, numbered steps, a list, a glossary and one screenshot, in that
// reading order, so every guide reads the same way.

type Render = (children: ReactNode) => ReactNode

/** One section's words, as a catalog holds them. */
export type GuideCopy = {
  title: string
  text?: string[]
  steps?: string[]
  items?: string[]
  after?: string
  terms?: { term: string; meaning: string }[]
  figure?: { alt: string; caption: string }
}

/** A published screenshot: `web/public/media/<page>/<name>.webp`, at its pixel size. */
export type GuideFigure = { height: number; narrow?: GuideFigure; src: string; width: number }

export type GuideSectionSpec<K extends string> = {
  /** The heading's id: English, stable, what docs search and deep links land on. */
  id: string
  key: K
  figure?: GuideFigure
}

const GuideSection = ({ copy, figure, id, tags }: {
  copy: GuideCopy
  figure?: GuideFigure | undefined
  id: string
  tags: Record<string, Render>
}) => (
  <>
    <h2 id={id}>{copy.title}</h2>
    {copy.text?.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}
    {copy.steps ? (
      <ol>
        {copy.steps.map((step) => <li key={step}><Rich tags={tags} text={step} /></li>)}
      </ol>
    ) : null}
    {copy.items ? (
      <ul>
        {copy.items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}
      </ul>
    ) : null}
    {copy.terms ? (
      <ul>
        {copy.terms.map(({ meaning, term }) => (
          <li key={term}><strong>{term}</strong> — <Rich tags={tags} text={meaning} /></li>
        ))}
      </ul>
    ) : null}
    {copy.after ? <p><Rich tags={tags} text={copy.after} /></p> : null}
    {figure && copy.figure ? (
      <DocFigure
        alt={copy.figure.alt}
        caption={copy.figure.caption}
        height={figure.height}
        narrow={figure.narrow}
        src={figure.src}
        width={figure.width}
      />
    ) : null}
  </>
)

/** Every section of a guide, in the order the page lists them. */
export const GuideSections = <K extends string>({ copy, sections, tags }: {
  copy: Record<K, GuideCopy>
  sections: readonly GuideSectionSpec<K>[]
  tags: Record<string, Render>
}) => (
  <>
    {sections.map((section) => (
      <GuideSection copy={copy[section.key]} figure={section.figure} id={section.id} key={section.id} tags={tags} />
    ))}
  </>
)
