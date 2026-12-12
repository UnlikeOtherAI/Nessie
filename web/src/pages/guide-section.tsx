import type { ReactNode } from 'react'

import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'

// The sections of a guide page (skills/product-docs/SKILL.md → "A guide
// page"): a heading with a stable English id, then its paragraphs, numbered
// steps, a list, the meaning of the words on that screen, a picture, and
// closing paragraphs — always in that order, so every guide reads the same
// way. The words come from the page's catalog; the ids, the links' addresses
// and the pictures stay in code. A page either places each section itself
// (`GuideSection`) or lists them (`GuideSections`).

type Render = (children: ReactNode) => ReactNode

export type GuideSectionCopy = {
  title: string
  text?: string[]
  steps?: string[]
  items?: string[]
  terms?: { term: string; meaning: string }[]
  after?: string[]
}

export type GuideFigureCopy = { alt: string; caption: string }

/** A screenshot in `web/public/media/<page>/`, at its pixel size; `narrow` is the phone capture shown on phones. */
export type GuidePicture = { height: number; narrow?: GuidePicture; src: string; width: number }

/** A screenshot; `phone` keeps a phone-sized capture phone-sized on a wide screen. */
export const GuideFigure = ({ copy, phone = false, picture }: {
  copy: GuideFigureCopy
  phone?: boolean
  picture: GuidePicture
}) => {
  const { height, narrow, src, width } = picture
  const figure = (
    <DocFigure alt={copy.alt} caption={copy.caption} height={height} narrow={narrow} src={src} width={width} />
  )
  return phone ? <div className="n-doc-figure-phone">{figure}</div> : figure
}

const Paragraphs = ({ tags, texts }: { tags: Record<string, Render>; texts?: string[] | undefined }) => (
  <>{texts?.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}</>
)

export const GuideSection = ({ children, copy, id, level = 2, tags = {} }: {
  /** Shown after the steps, the list and the words, before the closing paragraphs: a picture, usually. */
  children?: ReactNode
  copy: GuideSectionCopy
  id: string
  level?: 2 | 3
  tags?: Record<string, Render>
}) => {
  const Heading = level === 2 ? 'h2' : 'h3'
  return (
    <>
      <Heading id={id}>{copy.title}</Heading>
      <Paragraphs tags={tags} texts={copy.text} />
      {copy.steps ? <ol>{copy.steps.map((step) => <li key={step}><Rich tags={tags} text={step} /></li>)}</ol> : null}
      {copy.items ? <ul>{copy.items.map((item) => <li key={item}><Rich tags={tags} text={item} /></li>)}</ul> : null}
      {copy.terms ? (
        <dl className="n-doc-terms">
          {copy.terms.map(({ meaning, term }) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd><Rich tags={tags} text={meaning} /></dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children}
      <Paragraphs tags={tags} texts={copy.after} />
    </>
  )
}

/**
 * One entry of a listed guide: the heading's id, the catalog key of its words,
 * its picture, and `level: 3` for a subsection of the entry before it.
 */
export type GuideSectionSpec<K extends string> = { figure?: GuidePicture; id: string; key: K; level?: 2 | 3 }

/** Every section of a guide, in the order listed; a section's picture takes its words from the section's `figure`. */
export const GuideSections = <K extends string>({ copy, sections, tags }: {
  copy: Record<K, GuideSectionCopy & { figure?: GuideFigureCopy }>
  sections: readonly GuideSectionSpec<K>[]
  tags: Record<string, Render>
}) => (
  <>
    {sections.map(({ figure, id, key, level }) => {
      const words = copy[key]
      return (
        <GuideSection copy={words} id={id} key={id} level={level} tags={tags}>
          {figure && words.figure ? <GuideFigure copy={words.figure} picture={figure} /> : null}
        </GuideSection>
      )
    })}
  </>
)
