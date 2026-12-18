import { z } from 'zod'

import { safeFetch } from '../url-safety.js'

/**
 * The published guide, read from the website. It is the one text people and
 * agents share: what nessie.works/docs says is what an agent answers with, in
 * every language the site has, with no second copy to keep in step.
 */
export const GUIDE_ORIGIN = 'https://nessie.works'
export const GUIDE_DEFAULT_LANGUAGE = 'en-us'

/** The editions nessie.works is published in (`web/src/i18n/locales.ts`, held equal by a test). */
export const GUIDE_LANGUAGES: ReadonlySet<string> = new Set([
  'en-gb', 'en-us', 'ar', 'bg', 'bs', 'ca', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'ga', 'hi', 'hr',
  'hu', 'id', 'is', 'it', 'ja', 'ko', 'lt', 'lv', 'mk', 'mt', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl',
  'sq', 'sr', 'sv', 'tr', 'uk', 'zh',
])

/** The edition for a person's language tag; English for a language the guide has no edition in. */
export const guideLanguageFor = (tag: string | undefined): string => {
  const wanted = tag?.trim().toLowerCase().replaceAll('_', '-') ?? ''
  if (GUIDE_LANGUAGES.has(wanted)) return wanted
  const language = wanted.split('-')[0]!
  if (language === 'nb' || language === 'nn') return 'no'
  return GUIDE_LANGUAGES.has(language) ? language : GUIDE_DEFAULT_LANGUAGE
}

const GuideIndexSchema = z.object({
  pages: z.array(z.object({
    kind: z.string(),
    /** The English address, the same in every edition. */
    path: z.string(),
    /** The address of this edition, whose words are translated too. */
    address: z.string().startsWith('/').optional(),
    title: z.string(),
    sections: z.array(z.object({ id: z.string().nullable(), heading: z.string(), text: z.string() })),
  })),
})

export type GuideSection = {
  /** `people#invite-someone`; a page's opening text is the page alone: `people`. */
  id: string
  /** The page it is on, by id and by title. */
  pageId: string
  page: string
  heading: string
  text: string
  url: string
}
export type Guide = { language: string; sections: GuideSection[] }

const DOCS = '/docs/'
const FRESH_MS = 60 * 60_000
const RETRY_MS = 5 * 60_000
const TIMEOUT_MS = 8_000

const guideFrom = (language: string, body: unknown): Guide => {
  const index = GuideIndexSchema.parse(body)
  const sections = index.pages.filter((page) => page.kind === 'docs' && page.path.startsWith(DOCS)).flatMap((page) => {
    const pageId = page.path.slice(DOCS.length)
    const address = `${GUIDE_ORIGIN}${page.address ?? page.path}`
    return page.sections.map((section) => ({
      pageId, page: page.title, heading: section.heading, text: section.text,
      id: section.id ? `${pageId}#${section.id}` : pageId,
      url: section.id ? `${address}#${section.id}` : address,
    }))
  })
  if (sections.length === 0) throw new Error('The published guide has no pages.')
  return { language, sections }
}

type Held = { guide: Guide | null; readAgainAt: number; reading?: Promise<Guide | null> }

export type GuideSource = { read: (language: string) => Promise<Guide | null> }

/**
 * One process's copy of the guide. An edition is read again after an hour; when
 * the website cannot be reached the last copy keeps answering, and null says
 * there has never been one. At most one read per edition is under way.
 */
export const createGuideSource = (
  options: { fetchGuide?: (url: string, init: RequestInit) => Promise<Response>; now?: () => number } = {},
): GuideSource => {
  const fetchGuide = options.fetchGuide ?? ((url, init) => safeFetch(url, init))
  const now = options.now ?? Date.now
  const held = new Map<string, Held>()

  const fetchEdition = async (language: string, last: Guide | null): Promise<Guide | null> => {
    try {
      const response = await fetchGuide(`${GUIDE_ORIGIN}/docs-search/${language}.json`, {
        headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`The guide answered ${response.status}.`)
      const guide = guideFrom(language, await response.json())
      held.set(language, { guide, readAgainAt: now() + FRESH_MS })
      return guide
    } catch (error) {
      console.warn('[nessie-help] The published guide could not be read', {
        language, keptLastCopy: last !== null, error: error instanceof Error ? error.message : String(error),
      })
      held.set(language, { guide: last, readAgainAt: now() + RETRY_MS })
      return last
    }
  }

  return {
    read: async (language) => {
      const current = held.get(language)
      if (current?.reading) return current.reading
      if (current && now() < current.readAgainAt) return current.guide
      const reading = fetchEdition(language, current?.guide ?? null)
      held.set(language, { guide: current?.guide ?? null, readAgainAt: 0, reading })
      return reading
    },
  }
}
