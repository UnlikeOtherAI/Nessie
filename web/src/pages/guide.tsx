// A "Using Nessie" guide page drawn from its catalog (skills/product-docs/SKILL.md §3).
//
// The page module names the sections in reading order, with their stable
// English ids and their screenshots; the catalog holds the words for each
// section by the same key. Every heading carries its id, so docs search and
// deep links land on it, and the words never decide the structure. Each
// section is drawn by the one `GuideSection` (`guide-section.tsx`); this module
// adds the catalog layout with subsections and groups of pictures.

import type { ReactNode } from 'react'

import { DocFigure } from './doc-media'
import { GuideSection as SectionBody } from './guide-section'

type Render = (children: ReactNode) => ReactNode

/** A screenshot under `web/public/media/…`; its alt text and caption are `figures[key]`. */
export type GuideFigure = {
  height: number
  key: string
  /** A tall dialog or menu cut out of a screen: drawn at most half the column wide. */
  narrow?: boolean
  /** A phone screenshot: drawn narrow, side by side with its neighbours. */
  phone?: boolean
  src: string
  width: number
}

export type GuideSection = {
  /** Stable English heading id; never translated. */
  id: string
  /** The section's words in the catalog's `sections`. */
  key: string
  figures?: GuideFigure[]
  subsections?: GuideSection[]
}

/** One section's words. Paragraphs, then numbered steps, then a list, then the pictures, then closing paragraphs. */
export type SectionCopy = {
  after?: string[]
  items?: string[]
  steps?: string[]
  text?: string[]
  title: string
}

export type FigureCopy = { alt: string; caption?: string }

export type GuideCopy = {
  figures?: Record<string, FigureCopy>
  sections: Record<string, SectionCopy>
}

const sectionCopy = (copy: GuideCopy, key: string): SectionCopy => {
  const words = copy.sections[key]
  if (!words) throw new Error(`The guide has no words for section ${key}`)
  return words
}

const Figures = ({ copy, figures }: { copy: GuideCopy; figures: GuideFigure[] }) => {
  const drawn = figures.map((figure) => {
    const words = copy.figures?.[figure.key]
    if (!words) throw new Error(`The guide has no words for figure ${figure.key}`)
    const picture = (
      <DocFigure
        alt={words.alt}
        caption={words.caption}
        height={figure.height}
        key={figure.key}
        src={figure.src}
        width={figure.width}
      />
    )
    return figure.narrow ? <div className="n-guide-narrow" key={figure.key}>{picture}</div> : picture
  })
  return figures.every((figure) => figure.phone) ? <div className="n-guide-phones">{drawn}</div> : <>{drawn}</>
}

const Section = ({ copy, level, section, tags }: {
  copy: GuideCopy
  level: 2 | 3
  section: GuideSection
  tags: Record<string, Render>
}) => {
  const words = sectionCopy(copy, section.key)
  return (
    <>
      <SectionBody copy={words} id={section.id} level={level} tags={tags}>
        {section.figures ? <Figures copy={copy} figures={section.figures} /> : null}
      </SectionBody>
      {section.subsections?.map((sub) => (
        <Section copy={copy} key={sub.id} level={3} section={sub} tags={tags} />
      ))}
    </>
  )
}

/** Every section of a guide, in the order the page module lists them. */
export const GuideSections = ({ copy, sections, tags = {} }: {
  copy: GuideCopy
  sections: GuideSection[]
  tags?: Record<string, Render>
}) => (
  <>
    {sections.map((section) => <Section copy={copy} key={section.id} level={2} section={section} tags={tags} />)}
  </>
)
