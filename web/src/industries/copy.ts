import type { DemoSpec } from '../demos'
import type { Team } from '../home/teams-content'
import { useCopy, type Catalogs, type CopyGetter } from '../i18n/catalog'
import { industryStructures } from './index'
import type { DemoStructure, Industry, IndustryStructure } from './types'

// Joins an industry's structure (icons, replay mechanisms, suite links) with
// its words from the `industryIndex` and `industries` catalogs, giving the
// components the shape the pages were first written in.

/** What the homepage grid and the registry need: no page body, so no `industries` catalog. */
export type IndustrySummary = Pick<Industry, 'id' | 'label' | 'subtitle' | 'summary' | 'title'>

type LineWords = { label: string; title: string; summary: string; stages: string[] }
type IndustryWords = {
  intro: string[]
  lines: Record<string, LineWords>
  next: { title: string; text: string; demo: Record<string, unknown> }[]
  together: Industry['together']
}

const summarise = (structure: IndustryStructure, index: Catalogs['industryIndex']): IndustrySummary => ({
  id: structure.id,
  ...index.items[structure.key],
})

const joinDemo = (structure: DemoStructure, words: Record<string, unknown>): DemoSpec => {
  if (structure.kind === 'stock') {
    const labels = words.items as string[]
    const items = structure.levels.map((level, i) => ({ label: labels[i]!, level }))
    return { ...words, items, kind: 'stock' } as DemoSpec
  }
  return { ...words, ...structure } as DemoSpec
}

const join = (structure: IndustryStructure, index: Catalogs['industryIndex'], body: Catalogs['industries']): Industry => {
  const words = body.items[structure.key] as IndustryWords
  return {
    ...summarise(structure, index),
    intro: words.intro,
    lines: structure.lines.map((line): Team => {
      const lineWords = words.lines[line.id]!
      return {
        icon: line.icon,
        id: line.id,
        label: lineWords.label,
        stages: line.stages.map((stage, i) => ({ ...stage, label: lineWords.stages[i]! })),
        summary: lineWords.summary,
        title: lineWords.title,
      }
    }),
    next: structure.next.map((step, i) => {
      const stepWords = words.next[i]!
      return { demo: joinDemo(step.demo, stepWords.demo), text: stepWords.text, title: stepWords.title }
    }),
    suite: structure.suite,
    together: words.together,
  }
}

/** Every industry, in grid order, from catalogs already loaded — for the registry and for tests. */
export const industriesFrom = (get: CopyGetter): Industry[] =>
  industryStructures.map((structure) => join(structure, get('industryIndex'), get('industries')))

/** The grid's entries in the current language. */
export const useIndustrySummaries = (): IndustrySummary[] => {
  const index = useCopy('industryIndex')
  return industryStructures.map((structure) => summarise(structure, index))
}

/** One industry's whole page in the current language. */
export const useIndustry = (structure: IndustryStructure): Industry =>
  join(structure, useCopy('industryIndex'), useCopy('industries'))
