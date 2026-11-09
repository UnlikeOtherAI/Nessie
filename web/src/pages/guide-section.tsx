import type { ReactNode } from 'react'

import { Rich } from '../i18n/rich'
import { DocFigure } from './doc-media'

// One section of a guide page (skills/product-docs/SKILL.md → "A guide page"):
// a heading with a stable English id, its paragraphs, numbered steps, a list,
// and closing paragraphs, in that order. The words come from the page's
// catalog; the id, the links' addresses and the pictures stay in code.

type Render = (children: ReactNode) => ReactNode

export type GuideSectionCopy = {
  title: string
  text?: string[]
  steps?: string[]
  items?: string[]
  after?: string[]
}

export type GuideFigureCopy = { alt: string; caption: string }

type Picture = { height: number; src: string; width: number }

/** A screenshot from `web/public/media/<page>/`; `phone` keeps a phone-sized one phone-sized. */
export const GuideFigure = ({ copy, phone = false, picture }: {
  copy: GuideFigureCopy
  phone?: boolean
  picture: Picture
}) => {
  const figure = <DocFigure alt={copy.alt} caption={copy.caption} {...picture} />
  return phone ? <div style={{ marginInline: 'auto', maxWidth: 320 }}>{figure}</div> : figure
}

const Paragraphs = ({ tags, texts }: { tags: Record<string, Render>; texts?: string[] }) => (
  <>{texts?.map((text) => <p key={text}><Rich tags={tags} text={text} /></p>)}</>
)

export const GuideSection = ({ children, copy, id, level = 2, tags = {} }: {
  /** Shown after the steps and the list, before the closing paragraphs: a picture, usually. */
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
      {children}
      <Paragraphs tags={tags} texts={copy.after} />
    </>
  )
}
