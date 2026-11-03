import type { DemoSpec } from '../demos'
import type { Team } from '../home/teams-content'

// One industry page, written as data. `UseCasePage` renders every industry
// from this shape, so a page is a set of words and replays, never a layout
// of its own.

/** A part of the business suite a page points at; each key is one product page or a section of one. */
export type SuiteKey =
  | 'browser'
  | 'sales'
  | 'crm'
  | 'phone'
  | 'mailboxes'
  | 'newsletter'
  | 'social'
  | 'support'
  | 'translation'
  | 'research'
  | 'employees'
  | 'documents'

export type NextStep = {
  title: string
  text: string
  /** The replay beside the words: the same mechanism the homepage shows, in this trade's terms. */
  demo: DemoSpec
}

export type Industry = {
  /** URL slug under /industries and the icon's file name. */
  id: string
  /** Title on the homepage grid and in the "Other industries" row. */
  label: string
  /** One line under the label on the grid. */
  subtitle: string
  /** The page's `<h1>`. */
  title: string
  /** The sentence under the title, and the page's meta description. */
  summary: string
  /** The situation, then what changes — two or three paragraphs. */
  intro: string[]
  /** The day's lines of work, each a stage line with one sentence under it. */
  lines: Team[]
  /** What it does next without being asked: three cards, each with its replay. */
  next: NextStep[]
  /** Who decides what: the people-in-the-loop section, in this trade's terms. */
  together: { title: string; text: string; points: string[] }
  /** The parts of the suite the page relies on, shown as links. */
  suite: SuiteKey[]
}

export const industryIcon = (industry: Pick<Industry, 'id'>) => `/industries/${industry.id}.svg`
export const industryPath = (industry: Pick<Industry, 'id'>) => `/industries/${industry.id}`
