import type { NavSectionId } from './nav-items'

/** Rollout flags; organisation roles never enable these previews. */
export const SECTION_FEATURE_FLAGS: Partial<Record<NavSectionId, 'superuser'>> = {
  finance: 'superuser',
  dev: 'superuser',
}

/** What decides whether a section is open to the person signed in. */
export type SectionAdmission = {
  isSuperAdmin: boolean
}

/** How a section answers: open, or a preview this person may not see (sent home). */
export type SectionAnswer = 'open' | 'redirect'

export const sectionAnswer = (section: string | null | undefined, admission: SectionAdmission): SectionAnswer =>
  SECTION_FEATURE_FLAGS[section as NavSectionId] === 'superuser' && !admission.isSuperAdmin ? 'redirect' : 'open'

export const sectionFeatureEnabled = (section: string | null | undefined, admission: SectionAdmission): boolean =>
  sectionAnswer(section, admission) === 'open'
