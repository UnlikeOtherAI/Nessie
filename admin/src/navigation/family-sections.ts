import { isAdminRole, type MeResponse } from '@nessie/schemas'
import familySectionIds from './family-sections.json'

// The family shell's sections (docs/plans/2026-11-17-family-teams/build.md):
// one folder each under `admin/src/family/<id>/`, each owning its routes, its
// surface rows and its `family-<id>` translation namespace. This file is the
// one list the navigation framework, the gate and the shell read. The ids
// themselves are in `family-sections.json`, which the navigation and
// code-splitting lints also read to find each section's route and surface
// files, so a section is declared once.

export type FamilySectionId =
  | 'home' | 'chat' | 'lists' | 'calendar' | 'notes' | 'helpers' | 'safe' | 'parents' | 'me' | 'setup'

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

/** In display order: the rail, the phone tab bar and its More sheet, and the native tabs. */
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
  // The first-run steps: a page with no navigation entry of its own.
  section('setup', { entry: 'none' }),
]

/** The declared ids, in order (`family-sections.json`); a test holds the two equal. */
export const FAMILY_SECTION_IDS = familySectionIds as readonly string[]

export type FamilyViewer = { parent: boolean; supervised: boolean; keepsSafe?: boolean }

/**
 * The facts the gate reads about the person looking. `keepsSafe` is not in
 * `/api/auth/me`: the caller reads it from `GET /api/v1/tasks/projects` (the parents'
 * project is listed to a non-parent only when they are its member) and passes
 * it in; absent, it is false.
 */
export const familyViewer = (
  me: (Pick<MeResponse, 'user'> & { context?: Partial<Pick<MeResponse['context'], 'supervised'>> }) | null | undefined,
  facts: { keepsSafe?: boolean } = {},
): FamilyViewer => ({
  keepsSafe: facts.keepsSafe === true,
  parent: me?.user.roleIds.some(isAdminRole) ?? false,
  // `/api/auth/me` → `context.supervised` (docs/standards/member-supervision.md).
  supervised: me?.context?.supervised === true,
})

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
