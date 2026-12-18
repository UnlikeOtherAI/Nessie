import {
  APP_PAGES, type AppPage, type NessieHelpInput, type NessieHelpResult, type NessieHelpSection,
} from '@nessie/schemas'

import {
  createGuideSource, GUIDE_DEFAULT_LANGUAGE, guideLanguageFor, type Guide, type GuideSection, type GuideSource,
} from './guide-source.js'
import { buildSearchIndex, search, type SearchIndex } from './search.js'

const SECTIONS_ANSWERED = 3
const HEADINGS_OFFERED = 5
const PAGES_OFFERED = 4
/** Enough of a section to give its steps; the rest is one more read away. */
const ANSWER_CHARS = 1_800
const READ_CHARS = 6_000
/** A page or section well below the best one is noise beside it. */
const WORTH_OFFERING = 0.35

const pageIndex = buildSearchIndex<AppPage>(APP_PAGES.map((page) => ({
  item: page, fields: [[page.name, 3], [page.does, 1.5], [page.menu, 1]],
})))

const sectionIndexes = new WeakMap<Guide, SearchIndex<GuideSection>>()
const sectionIndexOf = (guide: Guide): SearchIndex<GuideSection> => {
  const known = sectionIndexes.get(guide)
  if (known) return known
  const index = buildSearchIndex<GuideSection>(guide.sections.map((section) => ({
    item: section,
    fields: [[section.heading, 3], [section.page, 1.5], [section.id.replace(/[#/-]/g, ' '), 1], [section.text, 1]],
  })))
  sectionIndexes.set(guide, index)
  return index
}

type Ranked<T> = Array<{ item: T; score: number }>

/** Best first, with the best at 1, so a section and a page can speak for each other. */
const ranked = <T>(index: SearchIndex<T>, query: string): Ranked<T> => {
  const hits = search(index, query)
  const top = hits[0]?.score ?? 1
  return hits.map((hit) => ({ item: hit.item, score: hit.score / top }))
}

/**
 * The guide and the page map answer together: a section gains from the page it
 * is written about, and a page from the section that explains it. Either alone
 * misses questions the other knows the words of.
 */
export const rankHelp = (guide: Guide | null, query: string): { sections: GuideSection[]; pages: AppPage[] } => {
  const sections = guide ? ranked(sectionIndexOf(guide), query) : []
  const pages = ranked(pageIndex, query)
  const sectionScore = new Map(sections.map(({ item, score }) => [item.id, score]))
  const pageScore = new Map<string, number>()
  for (const { item, score } of pages) {
    if (item.guide) pageScore.set(item.guide, Math.max(pageScore.get(item.guide) ?? 0, score))
  }
  const best = <T>(hits: Ranked<T>): T[] => {
    const sorted = hits.toSorted((left, right) => right.score - left.score)
    return sorted.filter(({ score }) => score >= (sorted[0]?.score ?? 0) * WORTH_OFFERING).map(({ item }) => item)
  }
  return {
    sections: best((guide?.sections ?? []).map((item) => ({
      item, score: (sectionScore.get(item.id) ?? 0) + 1.0 * (pageScore.get(item.id) ?? 0),
    }))),
    pages: best(APP_PAGES.map((item) => ({
      item, score: (pages.find((hit) => hit.item === item)?.score ?? 0)
        + 0.5 * (item.guide ? sectionScore.get(item.guide) ?? 0 : 0),
    }))),
  }
}

const told = (section: GuideSection, limit: number): NessieHelpSection => ({
  id: section.id, page: section.page, heading: section.heading, url: section.url,
  text: section.text.length > limit ? `${section.text.slice(0, limit).trimEnd()}…` : section.text,
  ...(section.text.length > limit ? { truncated: true as const } : {}),
})

const headingOf = ({ id, page, heading }: GuideSection) => ({ id, page, heading })

export type NessieHelp = (input: NessieHelpInput) => Promise<NessieHelpResult>

export const createNessieHelp = (source: GuideSource = createGuideSource()): NessieHelp => async (input) => {
  const wanted = guideLanguageFor(input.language)
  const [english, edition] = await Promise.all([
    source.read(GUIDE_DEFAULT_LANGUAGE), wanted === GUIDE_DEFAULT_LANGUAGE ? null : source.read(wanted),
  ])
  // Found in English, read in the person's language: every edition has the same
  // sections under the same ids, and its words are the ones on their screen.
  const shown = edition ?? english
  const inLanguage = new Map(shown?.sections.map((section) => [section.id, section]))
  const answer = (parts: Pick<NessieHelpResult, 'guide' | 'more' | 'pages'>): NessieHelpResult => ({
    language: shown?.language ?? GUIDE_DEFAULT_LANGUAGE, guideAvailable: shown !== null, ...parts,
  })

  if (input.section) {
    const section = inLanguage.get(input.section)
    const pageId = input.section.split('#')[0]!
    return answer({
      guide: section ? [told(section, READ_CHARS)] : [],
      more: (shown?.sections ?? []).filter((other) => other.pageId === pageId && other !== section).map(headingOf),
      pages: APP_PAGES.filter((page) => page.guide === input.section
        || (page.guide?.split('#')[0] === pageId && !input.section!.includes('#'))),
    })
  }
  if (!input.query) {
    return answer({
      guide: [], pages: [...APP_PAGES],
      more: (shown?.sections ?? []).filter((section) => section.id === section.pageId).map(headingOf),
    })
  }
  const found = rankHelp(english ?? shown, input.query)
  const sections = found.sections.map((section) => inLanguage.get(section.id) ?? section)
  return answer({
    guide: sections.slice(0, SECTIONS_ANSWERED).map((section) => told(section, ANSWER_CHARS)),
    more: sections.slice(SECTIONS_ANSWERED, SECTIONS_ANSWERED + HEADINGS_OFFERED).map(headingOf),
    pages: found.pages.slice(0, PAGES_OFFERED),
  })
}

/** This process's help, sharing one copy of the guide. */
export const nessieHelp: NessieHelp = createNessieHelp()
