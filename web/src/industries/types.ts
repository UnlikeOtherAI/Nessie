import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import type { DemoSpec } from '../demos'
import type { Catalogs } from '../i18n/catalog'
import type { Stage, Team } from '../home/teams-content'

// One industry page: its structure lives in the `hospitality`, `services` and
// `trades` modules, its words in the `industryIndex` and `industries` catalogs.
// `copy.ts` joins the two into an `Industry`, and `UseCasePage` renders every
// industry from that shape, so a page is a set of words and replays, never a
// layout of its own.

/** The catalog key of an industry: its slug in camel case. */
export type IndustryKey = keyof Catalogs['industryIndex']['items']

/** What a replay needs besides its words: the mechanism, and the data that is not prose. */
export type DemoStructure =
  | { kind: 'mail'; to: string }
  | { kind: 'stock'; levels: [number, number, number] }
  | { kind: Exclude<DemoSpec['kind'], 'mail' | 'stock'> }

export type LineStructure = {
  /** Names the line in the `industries` catalog. */
  id: string
  icon: IconDefinition
  /** Five stages; their labels are the catalog's, in order. */
  stages: { icon: IconDefinition; kind?: Stage['kind'] }[]
}

/** Everything about an industry page that is not a word. */
export type IndustryStructure = {
  /** URL slug under /industries and the icon's file name. */
  id: string
  key: IndustryKey
  lines: LineStructure[]
  next: { demo: DemoStructure }[]
  /** The parts of the suite the page relies on, shown as links. */
  suite: SuiteKey[]
}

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
