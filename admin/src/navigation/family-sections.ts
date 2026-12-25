import type { MeResponse, SupervisionAgeBand } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas/membership-roles'
import familySectionIds from './family-sections.json'

// The family shell's sections (docs/plans/2026-11-17-family-teams/build.md):
// one folder each under `admin/src/family/<id>/`, each owning its routes, its
// surface rows and its `family-<id>` translation namespace. This file is the
// one list the navigation framework, the gate and the shell read. The ids
// themselves are in `family-sections.json`, which the navigation and
// code-splitting lints also read to find each section's route and surface
// files, so a section is declared once.

export type FamilySectionId =
  | 'home' | 'chat' | 'lists' | 'calendar' | 'notes' | 'helpers' | 'safe' | 'parents' | 'me' | 'help' | 'setup'

/** The navigation section a family screen belongs to: `family-home`, `family-chat`, … */
export type FamilySurfaceSection = `family-${FamilySectionId}`

export const FAMILY_HOME_PATH = '/family'

/**
 * Who may open a section. `parents` are the team's admins. `safe` is the
 * parents and any other grown-up a parent has let into the Safe (a member of
 * the parents' project, `FamilyViewer.keepsSafe`). `supervised` says whether
 * a supervised member (a child) sees it.
 */
export type FamilySection = {
  id: FamilySectionId
  path: string
  audience: 'everyone' | 'parents' | 'safe'
  supervised: 'shown' | 'hidden'
  /** Rail and tab bar (`nav`), the person's picture (`picture`), or no entry at all. */
  entry: 'nav' | 'picture' | 'none'
}

const section = (
  id: FamilySectionId,
  options: Partial<Omit<FamilySection, 'id' | 'path'>> = {},
): FamilySection => ({
  id,
  path: id === 'home' ? FAMILY_HOME_PATH : `${FAMILY_HOME_PATH}/${id}`,
  audience: 'everyone',
  supervised: 'shown',
  entry: 'nav',
  ...options,
})

/**
 * Every section, in the order their folders and tests list them. The order a
 * person meets them in is their presentation's (`familyNavigation`).
 */
export const FAMILY_SECTIONS: readonly FamilySection[] = [
  section('home'),
  section('chat'),
  section('lists'),
  section('calendar'),
  section('notes'),
  section('helpers'),
  section('safe', { audience: 'safe', supervised: 'hidden' }),
  section('parents', { audience: 'parents', supervised: 'hidden' }),
  section('me', { entry: 'picture' }),
  section('help'),
  // The first-run steps: a page with no navigation entry of its own.
  section('setup', { entry: 'none' }),
]

/** The declared ids, in order (`family-sections.json`); a test holds the two equal. */
export const FAMILY_SECTION_IDS = familySectionIds as readonly string[]

/**
 * How the family is drawn for a person (docs/plans/2026-12-22-family-redesign/people.md):
 * the grown-ups' layout, a child's (8 to 12, or no age recorded) and a young
 * child's (under 8). It changes order, number and size, never what the person
 * may do: the server's rules for a supervised member decide that.
 */
export type FamilyPresentation = 'grown-up' | 'child' | 'young'

const YOUNG_BANDS: readonly SupervisionAgeBand[] = ['under-6', '6-7']
const GROWN_UP_BANDS: readonly SupervisionAgeBand[] = ['13-15', '16-17']

/** From the two facts the session carries: whether the member is supervised, and their age band. */
export const familyPresentation = (
  facts: { supervised: boolean; ageBand?: SupervisionAgeBand | null },
): FamilyPresentation => {
  if (!facts.supervised) return 'grown-up'
  if (facts.ageBand && GROWN_UP_BANDS.includes(facts.ageBand)) return 'grown-up'
  return facts.ageBand && YOUNG_BANDS.includes(facts.ageBand) ? 'young' : 'child'
}

export type FamilyViewer = {
  parent: boolean
  supervised: boolean
  keepsSafe?: boolean
  /** Absent where only the gate's facts are known: then a supervised member is drawn as a child. */
  presentation?: FamilyPresentation
}

export const presentationOf = (viewer: FamilyViewer): FamilyPresentation =>
  viewer.presentation ?? familyPresentation(viewer)

/**
 * The sections a presentation puts in reach, in its order: the phone's tabs,
 * then what its More holds. A wider screen lists both in one rail. A young
 * child has three places and no More; their picture on Home opens Me.
 */
export const FAMILY_NAVIGATION: Record<FamilyPresentation, {
  tabs: readonly FamilySectionId[]
  more: readonly FamilySectionId[]
}> = {
  'grown-up': {
    tabs: ['home', 'chat', 'lists', 'calendar'],
    more: ['helpers', 'notes', 'safe', 'parents', 'me', 'help'],
  },
  child: { tabs: ['home', 'helpers', 'chat', 'lists'], more: ['calendar', 'notes', 'me', 'help'] },
  young: { tabs: ['home', 'helpers', 'chat'], more: [] },
}

/**
 * The facts the gate reads about the person looking. `keepsSafe` is not in
 * `/api/auth/me`: the caller reads it from `GET /api/v1/tasks/projects` (the parents'
 * project is listed to a non-parent only when they are its member) and passes
 * it in; absent, it is false.
 */
export const familyViewer = (
  me: (Pick<MeResponse, 'user'> & {
    context?: Partial<Pick<MeResponse['context'], 'supervised' | 'ageBand'>>
  }) | null | undefined,
  facts: { keepsSafe?: boolean } = {},
): FamilyViewer => {
  // `/api/auth/me` → `context.supervised` and `context.ageBand` (docs/standards/member-supervision.md).
  const supervised = me?.context?.supervised === true
  return {
    keepsSafe: facts.keepsSafe === true,
    parent: me?.user.roleIds.some(isAdminRole) ?? false,
    presentation: familyPresentation({ ageBand: me?.context?.ageBand ?? null, supervised }),
    supervised,
  }
}

const audienceAdmits = (audience: FamilySection['audience'], viewer: FamilyViewer): boolean =>
  audience === 'everyone' || viewer.parent || (audience === 'safe' && viewer.keepsSafe === true)

export const familySectionVisible = (entry: FamilySection, viewer: FamilyViewer): boolean =>
  audienceAdmits(entry.audience, viewer)
  && (entry.supervised === 'shown' || !viewer.supervised)

export const isFamilySurfaceSection = (value: string | null | undefined): value is FamilySurfaceSection =>
  typeof value === 'string' && value.startsWith('family-')
  && FAMILY_SECTIONS.some((entry) => `family-${entry.id}` === value)

export const familySectionOf = (value: string | null | undefined): FamilySection | null =>
  FAMILY_SECTIONS.find((entry) => `family-${entry.id}` === value) ?? null
