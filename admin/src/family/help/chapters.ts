import type { FamilySurfaceSection } from '../../navigation/family-sections'

/**
 * The chapters of the family help page on the Nessie Family website
 * (`web/src/family/help.tsx`). The words of each chapter live there, once, in
 * the same two languages the family app speaks; the app lists the chapters and
 * opens the page at the one a person picks. `id` is that page's stable heading
 * id, held equal by `admin/test/family-help.test.ts`.
 */
export type HelpChapter = {
  id: string
  key: string
  /** Listed only to a person who has this section in reach. */
  section?: FamilySurfaceSection
  /** Written for the grown-ups of a family. */
  grownUps?: true
}

export const HELP_CHAPTERS: readonly HelpChapter[] = [
  { id: 'starting', key: 'starting', section: 'family-parents' },
  { id: 'who-is-in-a-family', key: 'who' },
  { id: 'what-parents-can-see', key: 'parents' },
  { id: 'about-helpers', key: 'helpers', section: 'family-helpers' },
  { id: 'home', key: 'home' },
  { id: 'chat', key: 'chat' },
  { id: 'lists', key: 'lists', section: 'family-lists' },
  { id: 'calendar', key: 'calendar', section: 'family-calendar' },
  { id: 'notes', key: 'notes', section: 'family-notes' },
  { id: 'the-safe', key: 'safe', section: 'family-safe' },
  { id: 'keeping-children-safe', key: 'safety', grownUps: true },
  { id: 'me', key: 'me' },
  { id: 'plans', key: 'plans', section: 'family-parents' },
]

/** The chapters about what this person can open, in the page's own order. */
export const helpChapters = (
  viewer: { supervised: boolean },
  sections: readonly string[],
): HelpChapter[] => HELP_CHAPTERS.filter((chapter) =>
  (!chapter.grownUps || !viewer.supervised) && (!chapter.section || sections.includes(chapter.section)))

export const FAMILY_SITE = 'https://family.nessie.works'

/** The site serves each language at its own address (`web/src/i18n/locales/cs/routes.json`). */
const HELP_PAGE = { cs: '/cs/napoveda', en: '/help' } as const

export const helpChapterUrl = (id: string, language: string): string =>
  `${FAMILY_SITE}${language.toLowerCase().startsWith('cs') ? HELP_PAGE.cs : HELP_PAGE.en}#${id}`
