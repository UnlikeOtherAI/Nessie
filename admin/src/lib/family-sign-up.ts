/**
 * Where a new family is opened, and what the family website asked before the
 * person signed in (docs/plans/2026-11-17-family-teams/overview.md,
 * "Sign-up and the family site").
 *
 * The website sends a visitor to
 * `/app/login?launch=sso&intent=family&family=<name>&adults=<n>&children=<n>&help=<list>`.
 * Those answers are kept in this origin's `sessionStorage` across the
 * provider round trip — never in a cookie, which the API on the same site
 * would receive — and handed to the setup screen once the family exists.
 */

/**
 * The family's setup route. The family shell owns the screen and registers
 * the route; this is the one place the address-and-creation work names it.
 */
export const FAMILY_SETUP_PATH = '/family/setup'

/** `/login?intent=family`: the visitor came from the family website to make a family. */
export const FAMILY_SIGN_UP_INTENT = 'family'

/** Where a family sign-up returns after the provider: the sign-in screen, which finishes it. */
export const FAMILY_SIGN_UP_PATH = `/login?intent=${FAMILY_SIGN_UP_INTENT}`

/** `/login?intent=choose-use`: a new person is asked whether Nessie is for their family or their work. */
export const CHOOSE_USE_INTENT = 'choose-use'
export const CHOOSE_USE_PATH = `/login?intent=${CHOOSE_USE_INTENT}`

export const FAMILY_HELP_TOPICS = ['homework', 'shopping', 'calendar', 'paperwork', 'chat'] as const
export type FamilyHelpTopic = typeof FAMILY_HELP_TOPICS[number]

export type FamilySignUpAnswers = {
  /** The family's name as the visitor typed it; empty when they gave none. */
  name: string
  adults: number | null
  children: number | null
  help: FamilyHelpTopic[]
  /**
   * Set when this tab launched the sign-in the answers came with. Only then is
   * the family created without asking: opening a sign-up link while already
   * signed in must not create anything by itself.
   */
  launched?: boolean
}

const STORAGE_KEY = 'nessie.admin.family-sign-up'
const MAX_NAME_LENGTH = 100

/** A count the website could have sent: a whole number from 0 to 8, else unknown. */
const parseCount = (value: string | null, minimum: number): number | null => {
  if (value === null || !/^\d{1,2}$/.test(value)) return null
  const count = Number(value)
  return count >= minimum && count <= 8 ? count : null
}

/**
 * The answers a sign-in address carries, or null when it is not a family
 * sign-up. Everything is untrusted text from a link: the name is trimmed and
 * bounded, counts outside the website's ranges are dropped, unknown topics
 * are ignored.
 */
export const readFamilySignUpAnswers = (search: string): FamilySignUpAnswers | null => {
  const params = new URLSearchParams(search)
  if (params.get('intent') !== FAMILY_SIGN_UP_INTENT) return null
  // The return from the provider carries the intent alone; it must not erase what was kept.
  if (!['family', 'adults', 'children', 'help'].some((key) => params.has(key))) return null
  const help = (params.get('help') ?? '').split(',')
    .filter((topic): topic is FamilyHelpTopic => (FAMILY_HELP_TOPICS as readonly string[]).includes(topic))
  return {
    name: (params.get('family') ?? '').trim().slice(0, MAX_NAME_LENGTH),
    adults: parseCount(params.get('adults'), 1),
    children: parseCount(params.get('children'), 0),
    help: [...new Set(help)],
  }
}

const isAnswers = (value: unknown): value is FamilySignUpAnswers => {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const count = (entry: unknown) => entry === null || (typeof entry === 'number' && Number.isInteger(entry))
  return typeof record.name === 'string' && count(record.adults) && count(record.children)
    && (record.launched === undefined || typeof record.launched === 'boolean')
    && Array.isArray(record.help) && record.help.every((topic) =>
      (FAMILY_HELP_TOPICS as readonly unknown[]).includes(topic))
}

/** Keep the answers for this tab until the family exists. Storage may be unavailable; then nothing is kept. */
export const keepFamilySignUpAnswers = (answers: FamilySignUpAnswers): void => {
  try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(answers)) } catch { /* private mode */ }
}

/** The answers kept for this tab, for the sign-in that follows and for the setup screen. */
export const readKeptFamilySignUpAnswers = (): FamilySignUpAnswers | null => {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return isAnswers(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Mark the kept answers as carried by a sign-in this tab is launching now. */
export const markFamilySignUpLaunched = (): void => {
  const answers = readKeptFamilySignUpAnswers()
  if (answers) keepFamilySignUpAnswers({ ...answers, launched: true })
}

/** Forget them: the setup screen calls this once it has used them. */
export const forgetFamilySignUpAnswers = (): void => {
  try { window.sessionStorage.removeItem(STORAGE_KEY) } catch { /* private mode */ }
}
